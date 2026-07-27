"""One-shot migration: legacy JSON files -> SQLite documents.

Runs at startup after ``db.init``. Idempotent via ``schema_meta`` flags and
``*.bak`` renames of source files.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

import db

logger = logging.getLogger(__name__)

MIGRATE_FLAG = "json_migrated_v1"


def _read_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _migrate_file(
    path: Path,
    scope: str,
    kind: str,
    *,
    doc_key: str = "",
    transform=None,
) -> bool:
    if not path.is_file():
        return False
    if db.has_kind(scope, kind) and not doc_key:
        # Singleton already present — still retire the file.
        db.rename_json_to_bak(path)
        return True
    if doc_key and db.get_document(scope, kind, doc_key=doc_key, default=None) is not None:
        db.rename_json_to_bak(path)
        return True

    data = _read_json(path, None)
    if data is None:
        return False
    if transform is not None:
        data = transform(data)
    db.put_document(scope, kind, data, doc_key=doc_key)
    db.rename_json_to_bak(path)
    logger.info("Migrated %s -> documents(%s, %s, %s)", path, scope, kind, doc_key)
    return True


def migrate_global(data_dir: Path) -> None:
    users_root = data_dir / "users"
    registry = users_root / "registry.json"
    sessions = users_root / "sessions.json"

    if registry.is_file() and not db.has_kind(db.GLOBAL_SCOPE, "registry"):
        payload = _read_json(registry, {"users": []})
        if not isinstance(payload, dict):
            payload = {"users": []}
        users = payload.get("users")
        if not isinstance(users, list):
            users = []
        db.put_document(db.GLOBAL_SCOPE, "registry", {"users": users})
        db.rename_json_to_bak(registry)

    if sessions.is_file() and not db.has_kind(db.GLOBAL_SCOPE, "session"):
        payload = _read_json(sessions, {"sessions": {}})
        sessions_map = payload.get("sessions") if isinstance(payload, dict) else {}
        if isinstance(sessions_map, dict):
            for token, row in sessions_map.items():
                if isinstance(row, dict):
                    db.put_document(db.GLOBAL_SCOPE, "session", row, doc_key=str(token))
        db.rename_json_to_bak(sessions)


def migrate_user_dir(user_id: str, user_dir: Path) -> None:
    scope = user_id

    _migrate_file(user_dir / "account.json", scope, "account")
    legacy_settings = user_dir / "settings.json"
    if legacy_settings.is_file() and not db.has_kind(scope, "account"):
        _migrate_file(legacy_settings, scope, "account")
    elif legacy_settings.is_file():
        db.rename_json_to_bak(legacy_settings)

    _migrate_file(user_dir / "projects.json", scope, "projects")
    _migrate_file(user_dir / "ui_state.json", scope, "ui_state")
    _migrate_file(user_dir / "chatgpt.json", scope, "chatgpt")
    _migrate_file(user_dir / "cursor.json", scope, "cursor")
    _migrate_file(user_dir / "knowledge.json", scope, "knowledge")
    _migrate_file(user_dir / "db_connections.json", scope, "db_connections")
    _migrate_file(user_dir / "db_query_history.json", scope, "db_query_history")

    projects_root = user_dir / "projects"
    if not projects_root.is_dir():
        return
    for project_dir in projects_root.iterdir():
        if not project_dir.is_dir():
            continue
        pid = project_dir.name
        _migrate_file(
            project_dir / "notes.json",
            scope,
            "notes",
            doc_key=pid,
        )
        _migrate_file(
            project_dir / "boards.json",
            scope,
            "boards",
            doc_key=pid,
        )
        _migrate_file(
            project_dir / "apps.json",
            scope,
            "apps",
            doc_key=pid,
        )
        _migrate_file(
            project_dir / "cursor_sessions.json",
            scope,
            "cursor_sessions",
            doc_key=pid,
        )


def run_migration(data_dir: Path) -> dict[str, Any]:
    """Migrate all discoverable JSON under ``data_dir``. Idempotent."""
    data_dir = Path(data_dir)
    db.init(data_dir)

    if db.get_meta(MIGRATE_FLAG) == "1":
        # Still pick up newly appearing legacy files without re-flagging.
        migrate_global(data_dir)
        users_root = data_dir / "users"
        if users_root.is_dir():
            for child in users_root.iterdir():
                if child.is_dir() and child.name not in (".", ".."):
                    migrate_user_dir(child.name, child)
        return {"ok": True, "already": True}

    migrate_global(data_dir)
    users_root = data_dir / "users"
    if users_root.is_dir():
        for child in users_root.iterdir():
            if child.is_dir():
                migrate_user_dir(child.name, child)

    db.set_meta(MIGRATE_FLAG, "1")
    from datetime import datetime, timezone

    db.set_meta(
        "json_migrated_at",
        datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    )
    return {"ok": True, "already": False}


def ensure_migrated(data_dir: Optional[Path] = None) -> None:
    from data_paths import resolve_data_dir

    root = Path(data_dir) if data_dir is not None else resolve_data_dir()
    run_migration(root)

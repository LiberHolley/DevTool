"""User data directory layout, paths, and legacy migration."""

from __future__ import annotations

import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from request_scope import get_user_data_dir, get_user_id

import db

LAYOUT_VERSION = 2

ACCOUNT_FILE = "account.json"
PROJECTS_DIR = "projects"


def _scope() -> str:
    return get_user_id()


def user_dir() -> Path:
    return get_user_data_dir()


def account_path() -> Path:
    return user_dir() / ACCOUNT_FILE


def projects_root() -> Path:
    return user_dir() / PROJECTS_DIR


def project_dir(project_id: str, root: Optional[Path] = None) -> Path:
    base = root or user_dir()
    return base / PROJECTS_DIR / project_id


def project_notes_path(project_id: str, root: Optional[Path] = None) -> Path:
    return project_dir(project_id, root) / "notes.json"


def project_boards_path(project_id: str, root: Optional[Path] = None) -> Path:
    return project_dir(project_id, root) / "boards.json"


def project_apps_path(project_id: str, root: Optional[Path] = None) -> Path:
    return project_dir(project_id, root) / "apps.json"


def project_cursor_sessions_path(project_id: str, root: Optional[Path] = None) -> Path:
    return project_dir(project_id, root) / "cursor_sessions.json"


def ensure_project_dir(project_id: str, root: Optional[Path] = None) -> Path:
    path = project_dir(project_id, root)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _read_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return default


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def load_account() -> dict[str, Any]:
    data = db.get_document(_scope(), "account", default=None)
    if not isinstance(data, dict):
        legacy_settings = user_dir() / "settings.json"
        data = _read_json(account_path(), {})
        if not isinstance(data, dict):
            data = {}
        if not data.get("active_project_id") and legacy_settings.is_file():
            legacy = _read_json(legacy_settings, {})
            if isinstance(legacy, dict) and legacy.get("active_project_id"):
                data["active_project_id"] = legacy["active_project_id"]
        if data:
            db.put_document(_scope(), "account", data)
    data = dict(data or {})
    data.setdefault("data_layout_version", 0)
    return data


def save_account(data: dict[str, Any]) -> None:
    data = dict(data)
    data["data_layout_version"] = LAYOUT_VERSION
    db.put_document(_scope(), "account", data)


def get_active_project_id() -> Optional[str]:
    return load_account().get("active_project_id")


def set_active_project_id(project_id: Optional[str]) -> None:
    data = load_account()
    data["active_project_id"] = project_id
    save_account(data)


def load_project_notes(project_id: str) -> list[dict]:
    notes = db.get_document(_scope(), "notes", doc_key=project_id, default=None)
    if notes is None:
        notes = _read_json(project_notes_path(project_id), [])
        if isinstance(notes, list) and notes:
            db.put_document(_scope(), "notes", notes, doc_key=project_id)
    return notes if isinstance(notes, list) else []


def save_project_notes(project_id: str, notes: list[dict]) -> None:
    ensure_project_dir(project_id)
    db.put_document(_scope(), "notes", notes, doc_key=project_id)


def load_project_boards(project_id: str) -> dict[str, Any]:
    data = db.get_document(_scope(), "boards", doc_key=project_id, default=None)
    if data is None:
        data = _read_json(project_boards_path(project_id), {"boards": []})
        if isinstance(data, dict) and data.get("boards"):
            db.put_document(_scope(), "boards", data, doc_key=project_id)
    if not isinstance(data, dict):
        return {"boards": []}
    boards = data.get("boards")
    if not isinstance(boards, list):
        data["boards"] = []
    return data


def save_project_boards(project_id: str, data: dict[str, Any]) -> None:
    ensure_project_dir(project_id)
    db.put_document(_scope(), "boards", data, doc_key=project_id)


def load_project_apps(project_id: str) -> list[dict]:
    apps = db.get_document(_scope(), "apps", doc_key=project_id, default=None)
    if apps is None:
        apps = _read_json(project_apps_path(project_id), [])
        if isinstance(apps, list) and apps:
            db.put_document(_scope(), "apps", apps, doc_key=project_id)
    return apps if isinstance(apps, list) else []


def save_project_apps(project_id: str, apps: list[dict]) -> None:
    ensure_project_dir(project_id)
    db.put_document(_scope(), "apps", apps, doc_key=project_id)


def load_cursor_sessions(project_id: str) -> dict[str, Any]:
    data = db.get_document(_scope(), "cursor_sessions", doc_key=project_id, default=None)
    if data is None:
        data = _read_json(project_cursor_sessions_path(project_id), {"sessions": {}})
        if isinstance(data, dict) and data.get("sessions"):
            db.put_document(_scope(), "cursor_sessions", data, doc_key=project_id)
    if not isinstance(data, dict):
        return {"sessions": {}}
    data.setdefault("sessions", {})
    return data


def save_cursor_sessions(project_id: str, data: dict[str, Any]) -> None:
    ensure_project_dir(project_id)
    db.put_document(_scope(), "cursor_sessions", data, doc_key=project_id)


def list_project_ids_from_disk() -> list[str]:
    ids: set[str] = set()
    root = projects_root()
    if root.is_dir():
        ids.update(p.name for p in root.iterdir() if p.is_dir())
    for key, _ in db.list_documents(_scope(), "notes"):
        if key:
            ids.add(key)
    for key, _ in db.list_documents(_scope(), "boards"):
        if key:
            ids.add(key)
    for key, _ in db.list_documents(_scope(), "apps"):
        if key:
            ids.add(key)
    projects = db.get_document(_scope(), "projects", default=None)
    if isinstance(projects, list):
        for p in projects:
            if isinstance(p, dict) and p.get("id"):
                ids.add(str(p["id"]))
    return sorted(ids)


def delete_project_data(project_id: str) -> None:
    scope = _scope()
    for kind in ("notes", "boards", "apps", "cursor_sessions"):
        db.delete_document(scope, kind, doc_key=project_id)
    path = project_dir(project_id)
    if path.is_dir():
        shutil.rmtree(path, ignore_errors=True)


def iter_all_project_notes() -> list[dict]:
    items: list[dict] = []
    for project_id in list_project_ids_from_disk():
        for note in load_project_notes(project_id):
            enriched = dict(note)
            enriched.setdefault("project_id", project_id)
            items.append(enriched)
    return items


def find_note(note_id: str) -> tuple[Optional[str], Optional[dict]]:
    for project_id in list_project_ids_from_disk():
        for note in load_project_notes(project_id):
            if note.get("id") == note_id:
                return project_id, note
    return None, None


def ensure_user_layout(projects: list[dict]) -> None:
    """Run one-time migration from flat user dir to account + projects/{id}/ layout."""
    root = user_dir()
    account = load_account()
    if account.get("data_layout_version", 0) >= LAYOUT_VERSION:
        return

    project_ids = [p["id"] for p in projects if p.get("id")]
    active_id = account.get("active_project_id") or (project_ids[0] if project_ids else None)

    for pid in project_ids:
        ensure_project_dir(pid)

    # notes.json -> projects/{id}/notes.json
    legacy_notes_path = root / "notes.json"
    if legacy_notes_path.is_file():
        legacy_notes = _read_json(legacy_notes_path, [])
        if isinstance(legacy_notes, list):
            buckets: dict[str, list[dict]] = {pid: [] for pid in project_ids}
            orphan: list[dict] = []
            for note in legacy_notes:
                if not isinstance(note, dict):
                    continue
                pid = note.get("project_id") or active_id
                if pid and pid in buckets:
                    clean = dict(note)
                    clean.pop("project_id", None)
                    buckets[pid].append(clean)
                else:
                    orphan.append(note)
            for pid, notes in buckets.items():
                if not notes:
                    continue
                existing = load_project_notes(pid)
                existing_ids = {n.get("id") for n in existing}
                for note in notes:
                    if note.get("id") not in existing_ids:
                        existing.append(note)
                save_project_notes(pid, existing)
            if orphan and active_id:
                existing = load_project_notes(active_id)
                existing_ids = {n.get("id") for n in existing}
                for note in orphan:
                    if note.get("id") not in existing_ids:
                        existing.append(note)
                save_project_notes(active_id, existing)
        legacy_notes_path.rename(root / "notes.json.bak")

    # apps.json -> active project's apps.json
    legacy_apps_path = root / "apps.json"
    if legacy_apps_path.is_file() and active_id:
        legacy_apps = _read_json(legacy_apps_path, [])
        if isinstance(legacy_apps, list) and legacy_apps:
            existing = load_project_apps(active_id)
            if not existing:
                save_project_apps(active_id, legacy_apps)
        legacy_apps_path.rename(root / "apps.json.bak")

    # settings.json -> account.json
    legacy_settings = root / "settings.json"
    if legacy_settings.is_file():
        legacy = _read_json(legacy_settings, {})
        if isinstance(legacy, dict) and legacy.get("active_project_id"):
            account["active_project_id"] = legacy["active_project_id"]
        legacy_settings.rename(root / "settings.json.bak")

    # cursor.json sessions -> projects/{id}/cursor_sessions.json
    legacy_cursor = root / "cursor.json"
    if legacy_cursor.is_file():
        cursor_data = _read_json(legacy_cursor, {})
        if isinstance(cursor_data, dict):
            sessions = cursor_data.pop("sessions", {})
            if isinstance(sessions, dict):
                for key, value in sessions.items():
                    if not isinstance(value, dict):
                        continue
                    if ":" in key:
                        pid, sess_key = key.split(":", 1)
                    else:
                        pid, sess_key = active_id or "global", key
                    if not pid or pid == "global":
                        pid = active_id
                    if not pid or pid not in project_ids:
                        continue
                    store = load_cursor_sessions(pid)
                    store["sessions"][sess_key] = value
                    save_cursor_sessions(pid, store)
            _write_json(legacy_cursor, cursor_data)

    # chatgpt history from ui_state -> chatgpt.json
    ui_state_path = root / "ui_state.json"
    if ui_state_path.is_file():
        ui_state = _read_json(ui_state_path, {})
        if isinstance(ui_state, dict):
            global_state = ui_state.get("global") or {}
            history = global_state.get("chatgpt.history")
            if history:
                chatgpt_path = root / "chatgpt.json"
                chatgpt_data = _read_json(chatgpt_path, {})
                if isinstance(chatgpt_data, dict) and not chatgpt_data.get("history"):
                    chatgpt_data["history"] = history
                    _write_json(chatgpt_path, chatgpt_data)
                global_state.pop("chatgpt.history", None)
                global_state.pop("chatgpt.model", None)
                if "chatgpt" in global_state and isinstance(global_state["chatgpt"], dict):
                    pass
                _write_json(ui_state_path, ui_state)

    account["data_layout_version"] = LAYOUT_VERSION
    account["migrated_at"] = datetime.now().isoformat()
    save_account(account)


def pack_user_files_for_export(
    root: Optional[Path] = None,
    *,
    project_ids: Optional[list[str]] = None,
    include_global: bool = True,
) -> dict[str, Any]:
    """Collect JSON payloads for user export bundle."""
    root = root or user_dir()
    files: dict[str, Any] = {}
    selected = set(project_ids) if project_ids is not None else None

    global_files = (
        ACCOUNT_FILE,
        "ui_state.json",
        "chatgpt.json",
        "cursor.json",
        "knowledge.json",
    )
    if include_global:
        for name in global_files:
            path = root / name
            if path.is_file():
                files[name] = _read_json(path, None)

    projects_path = root / "projects.json"
    if projects_path.is_file():
        projects_list = _read_json(projects_path, [])
        if isinstance(projects_list, list):
            if selected is not None:
                projects_list = [p for p in projects_list if isinstance(p, dict) and p.get("id") in selected]
            if projects_list:
                files["projects.json"] = projects_list

    if include_global and ACCOUNT_FILE in files and isinstance(files[ACCOUNT_FILE], dict) and selected is not None:
        account = dict(files[ACCOUNT_FILE])
        active_id = account.get("active_project_id")
        if active_id and active_id not in selected:
            account["active_project_id"] = next(iter(selected), None)
        files[ACCOUNT_FILE] = account

    projects_data: dict[str, Any] = {}
    proj_root = root / PROJECTS_DIR
    if proj_root.is_dir():
        for proj_dir in proj_root.iterdir():
            if not proj_dir.is_dir():
                continue
            pid = proj_dir.name
            if selected is not None and pid not in selected:
                continue
            proj_files: dict[str, Any] = {}
            for json_file in proj_dir.glob("*.json"):
                proj_files[json_file.name] = _read_json(json_file, None)
            if proj_files:
                projects_data[pid] = proj_files
    if projects_data:
        files["projects_data"] = projects_data

    return files


def restore_user_files_from_export(files: dict[str, Any], root: Optional[Path] = None) -> None:
    root = root or user_dir()
    root.mkdir(parents=True, exist_ok=True)

    for name, content in files.items():
        if name == "projects_data":
            continue
        if name.endswith(".json") and content is not None:
            _write_json(root / name, content)

    projects_data = files.get("projects_data") or {}
    if isinstance(projects_data, dict):
        for project_id, proj_files in projects_data.items():
            if not isinstance(proj_files, dict):
                continue
            proj_path = root / PROJECTS_DIR / project_id
            proj_path.mkdir(parents=True, exist_ok=True)
            for fname, content in proj_files.items():
                if fname.endswith(".json") and content is not None:
                    _write_json(proj_path / fname, content)

    # Legacy flat export: notes/apps at top level
    if "notes.json" in files and isinstance(files["notes.json"], list):
        active_id = _read_json(root / ACCOUNT_FILE, {}).get("active_project_id")
        if not active_id:
            active_id = _read_json(root / "settings.json", {}).get("active_project_id")
        projects_list = _read_json(root / "projects.json", [])
        if not active_id and isinstance(projects_list, list) and projects_list:
            active_id = projects_list[0].get("id")
        if active_id:
            proj_path = root / PROJECTS_DIR / active_id
            proj_path.mkdir(parents=True, exist_ok=True)
            _write_json(proj_path / "notes.json", files["notes.json"])

    if "apps.json" in files and isinstance(files["apps.json"], list):
        active_id = _read_json(root / ACCOUNT_FILE, {}).get("active_project_id")
        if not active_id:
            active_id = _read_json(root / "settings.json", {}).get("active_project_id")
        projects_list = _read_json(root / "projects.json", [])
        if not active_id and isinstance(projects_list, list) and projects_list:
            active_id = projects_list[0].get("id")
        if active_id:
            proj_path = root / PROJECTS_DIR / active_id
            proj_path.mkdir(parents=True, exist_ok=True)
            _write_json(proj_path / "apps.json", files["apps.json"])


def merge_user_files_from_export(files: dict[str, Any], root: Optional[Path] = None) -> None:
    """Merge exported JSON into an existing user directory."""
    root = root or user_dir()
    root.mkdir(parents=True, exist_ok=True)

    if "projects.json" in files and isinstance(files["projects.json"], list):
        existing = _read_json(root / "projects.json", [])
        if not isinstance(existing, list):
            existing = []
        by_id: dict[str, dict[str, Any]] = {}
        for item in existing:
            if isinstance(item, dict) and item.get("id"):
                by_id[str(item["id"])] = item
        for item in files["projects.json"]:
            if isinstance(item, dict) and item.get("id"):
                by_id[str(item["id"])] = item
        _write_json(root / "projects.json", list(by_id.values()))

    projects_data = files.get("projects_data") or {}
    if isinstance(projects_data, dict):
        for project_id, proj_files in projects_data.items():
            if not isinstance(proj_files, dict):
                continue
            proj_path = root / PROJECTS_DIR / project_id
            proj_path.mkdir(parents=True, exist_ok=True)
            for fname, content in proj_files.items():
                if fname.endswith(".json") and content is not None:
                    _write_json(proj_path / fname, content)

    for name, content in files.items():
        if name in ("projects_data", "projects.json"):
            continue
        if name == ACCOUNT_FILE and isinstance(content, dict):
            existing = _read_json(root / ACCOUNT_FILE, {})
            if not isinstance(existing, dict):
                existing = {}
            merged = {**existing, **content}
            project_ids = {
                str(p.get("id"))
                for p in _read_json(root / "projects.json", [])
                if isinstance(p, dict) and p.get("id")
            }
            active_id = merged.get("active_project_id")
            if active_id and project_ids and str(active_id) not in project_ids:
                merged["active_project_id"] = next(iter(project_ids), None)
            _write_json(root / ACCOUNT_FILE, merged)
            continue
        if name.endswith(".json") and content is not None:
            _write_json(root / name, content)

    if "notes.json" in files and isinstance(files["notes.json"], list):
        active_id = _read_json(root / ACCOUNT_FILE, {}).get("active_project_id")
        projects_list = _read_json(root / "projects.json", [])
        if not active_id and isinstance(projects_list, list) and projects_list:
            active_id = projects_list[0].get("id")
        if active_id:
            proj_path = root / PROJECTS_DIR / active_id
            proj_path.mkdir(parents=True, exist_ok=True)
            _write_json(proj_path / "notes.json", files["notes.json"])

    if "apps.json" in files and isinstance(files["apps.json"], list):
        active_id = _read_json(root / ACCOUNT_FILE, {}).get("active_project_id")
        projects_list = _read_json(root / "projects.json", [])
        if not active_id and isinstance(projects_list, list) and projects_list:
            active_id = projects_list[0].get("id")
        if active_id:
            proj_path = root / PROJECTS_DIR / active_id
            proj_path.mkdir(parents=True, exist_ok=True)
            _write_json(proj_path / "apps.json", files["apps.json"])

"""SQLite persistence for DevTool client data (WAL).

Database file: ``{DATA_DIR}/devtool.db``

Structured JSON formerly kept as per-user / per-project files is stored as
JSON documents:

    documents(scope, kind, doc_key, payload, updated_at)

- ``scope``: ``_global`` for registry/sessions, else user id
- ``kind``: logical document type (``registry``, ``session``, ``projects``, …)
- ``doc_key``: row id within kind, or empty string for singleton docs
"""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Optional

SCHEMA_VERSION = 1
DB_FILENAME = "devtool.db"
GLOBAL_SCOPE = "_global"

_lock = threading.RLock()
_db_path: Optional[Path] = None
_conn: Optional[sqlite3.Connection] = None

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    scope TEXT NOT NULL,
    kind TEXT NOT NULL,
    doc_key TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (scope, kind, doc_key)
);

CREATE INDEX IF NOT EXISTS idx_documents_scope_kind
    ON documents(scope, kind);
"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def db_path_for(data_dir: Path) -> Path:
    return Path(data_dir) / DB_FILENAME


def init(data_dir: Path) -> Path:
    """Open (or create) the DB under ``data_dir``. Safe to call repeatedly."""
    global _db_path, _conn
    path = db_path_for(data_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        if _conn is not None and _db_path == path:
            return path
        if _conn is not None:
            try:
                _conn.close()
            except sqlite3.Error:
                pass
            _conn = None
        conn = sqlite3.connect(str(path), check_same_thread=False, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.executescript(_SCHEMA_SQL)
        _ensure_schema_version(conn)
        _conn = conn
        _db_path = path
    return path


def close() -> None:
    global _conn, _db_path
    with _lock:
        if _conn is not None:
            try:
                _conn.close()
            except sqlite3.Error:
                pass
        _conn = None
        _db_path = None


def is_ready() -> bool:
    return _conn is not None


def get_meta(key: str, default: Optional[str] = None) -> Optional[str]:
    with _locked_conn() as conn:
        row = conn.execute(
            "SELECT value FROM schema_meta WHERE key = ?",
            (key,),
        ).fetchone()
        return row["value"] if row else default


def set_meta(key: str, value: str) -> None:
    with _locked_conn() as conn:
        conn.execute(
            "INSERT INTO schema_meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        conn.commit()


def _ensure_schema_version(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        "SELECT value FROM schema_meta WHERE key = 'schema_version'"
    ).fetchone()
    if row is None:
        conn.execute(
            "INSERT INTO schema_meta(key, value) VALUES('schema_version', ?)",
            (str(SCHEMA_VERSION),),
        )
        conn.commit()
        return
    # Future migrations can bump SCHEMA_VERSION and alter tables here.


@contextmanager
def _locked_conn() -> Iterator[sqlite3.Connection]:
    with _lock:
        if _conn is None:
            raise RuntimeError("db.init(data_dir) must be called before use")
        yield _conn


def put_document(
    scope: str,
    kind: str,
    payload: Any,
    *,
    doc_key: str = "",
) -> None:
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    with _locked_conn() as conn:
        conn.execute(
            "INSERT INTO documents(scope, kind, doc_key, payload, updated_at) "
            "VALUES(?, ?, ?, ?, ?) "
            "ON CONFLICT(scope, kind, doc_key) DO UPDATE SET "
            "payload = excluded.payload, updated_at = excluded.updated_at",
            (scope, kind, doc_key, text, _utc_now()),
        )
        conn.commit()


def get_document(
    scope: str,
    kind: str,
    *,
    doc_key: str = "",
    default: Any = None,
) -> Any:
    with _locked_conn() as conn:
        row = conn.execute(
            "SELECT payload FROM documents WHERE scope = ? AND kind = ? AND doc_key = ?",
            (scope, kind, doc_key),
        ).fetchone()
        if row is None:
            return default
        try:
            return json.loads(row["payload"])
        except json.JSONDecodeError:
            return default


def delete_document(scope: str, kind: str, *, doc_key: str = "") -> bool:
    with _locked_conn() as conn:
        cur = conn.execute(
            "DELETE FROM documents WHERE scope = ? AND kind = ? AND doc_key = ?",
            (scope, kind, doc_key),
        )
        conn.commit()
        return cur.rowcount > 0


def list_documents(scope: str, kind: str) -> list[tuple[str, Any]]:
    with _locked_conn() as conn:
        rows = conn.execute(
            "SELECT doc_key, payload FROM documents WHERE scope = ? AND kind = ? "
            "ORDER BY doc_key",
            (scope, kind),
        ).fetchall()
    out: list[tuple[str, Any]] = []
    for row in rows:
        try:
            payload = json.loads(row["payload"])
        except json.JSONDecodeError:
            continue
        out.append((row["doc_key"], payload))
    return out


def delete_scope(scope: str) -> int:
    with _locked_conn() as conn:
        cur = conn.execute("DELETE FROM documents WHERE scope = ?", (scope,))
        conn.commit()
        return cur.rowcount


def has_kind(scope: str, kind: str) -> bool:
    with _locked_conn() as conn:
        row = conn.execute(
            "SELECT 1 FROM documents WHERE scope = ? AND kind = ? LIMIT 1",
            (scope, kind),
        ).fetchone()
        return row is not None


def rename_json_to_bak(path: Path) -> Optional[Path]:
    """Rename ``path`` to ``path.bak`` (or ``.bak.N``). Returns bak path if renamed."""
    if not path.is_file():
        return None
    bak = path.with_name(path.name + ".bak")
    n = 1
    while bak.exists():
        bak = path.with_name(f"{path.name}.bak.{n}")
        n += 1
    path.rename(bak)
    return bak

"""Database manager — saved connections, browse, query, backup/restore."""

from __future__ import annotations

import json
import re
import shutil
import sqlite3
import subprocess

import win_process
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException, UploadFile

from request_scope import get_user_data_dir

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError:
    pymysql = None
    DictCursor = None

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    psycopg2 = None

try:
    import redis as redis_lib
except ImportError:
    redis_lib = None

try:
    import pymongo
except ImportError:
    pymongo = None


DRIVER_IDS = ("mysql", "postgresql", "sqlite", "redis", "mongodb")

DRIVER_META: dict[str, dict[str, Any]] = {
    "mysql": {"name": "MySQL", "default_port": 3306, "package": "pymysql"},
    "postgresql": {"name": "PostgreSQL", "default_port": 5432, "package": "psycopg2-binary"},
    "sqlite": {"name": "SQLite", "default_port": None, "package": None},
    "redis": {"name": "Redis", "default_port": 6379, "package": "redis"},
    "mongodb": {"name": "MongoDB", "default_port": 27017, "package": "pymongo"},
}

_HISTORY_LIMIT = 80
_QUERY_ROW_LIMIT = 500


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connections_path() -> Path:
    return get_user_data_dir() / "db_connections.json"


def _history_path() -> Path:
    return get_user_data_dir() / "db_query_history.json"


def _backups_root() -> Path:
    path = get_user_data_dir() / "db_backups"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _load_json(path: Path, default: Any) -> Any:
    # Prefer SQLite document store for known config paths.
    try:
        import db
        from request_scope import get_user_id

        kind_map = {
            "db_connections.json": "db_connections",
            "db_query_history.json": "db_query_history",
        }
        kind = kind_map.get(path.name)
        if kind:
            data = db.get_document(get_user_id(), kind, default=None)
            if data is not None:
                return data
    except Exception:
        pass
    if not path.is_file():
        return default
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        try:
            import db
            from request_scope import get_user_id

            kind_map = {
                "db_connections.json": "db_connections",
                "db_query_history.json": "db_query_history",
            }
            kind = kind_map.get(path.name)
            if kind is not None:
                db.put_document(get_user_id(), kind, data)
        except Exception:
            pass
        return data
    except (json.JSONDecodeError, OSError):
        return default


def _save_json(path: Path, data: Any) -> None:
    try:
        import db
        from request_scope import get_user_id

        kind_map = {
            "db_connections.json": "db_connections",
            "db_query_history.json": "db_query_history",
        }
        kind = kind_map.get(path.name)
        if kind:
            db.put_document(get_user_id(), kind, data)
            return
    except Exception:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _driver_available(driver: str) -> bool:
    if driver == "sqlite":
        return True
    if driver == "mysql":
        return pymysql is not None
    if driver == "postgresql":
        return psycopg2 is not None
    if driver == "redis":
        return redis_lib is not None
    if driver == "mongodb":
        return pymongo is not None
    return False


def list_drivers() -> list[dict[str, Any]]:
    rows = []
    for driver_id in DRIVER_IDS:
        meta = DRIVER_META[driver_id]
        rows.append(
            {
                "id": driver_id,
                "name": meta["name"],
                "default_port": meta["default_port"],
                "available": _driver_available(driver_id),
                "package": meta.get("package"),
            }
        )
    return rows


def _normalize_connection(raw: dict[str, Any]) -> dict[str, Any]:
    driver = (raw.get("driver") or raw.get("type") or "").strip().lower()
    if driver not in DRIVER_META:
        raise HTTPException(400, f"不支持的数据库类型: {driver}")
    if not _driver_available(driver):
        pkg = DRIVER_META[driver].get("package") or driver
        raise HTTPException(503, f"未安装 {pkg}，请在后端执行 pip install {pkg}")

    port_raw = raw.get("port")
    default_port = DRIVER_META[driver]["default_port"]
    port: Optional[int] = None
    if default_port is not None:
        try:
            port = int(port_raw) if port_raw not in (None, "") else default_port
        except (TypeError, ValueError):
            port = default_port

    sqlite_path = (raw.get("sqlite_path") or raw.get("path") or "").strip()
    if driver == "sqlite" and not sqlite_path:
        raise HTTPException(400, "SQLite 需要文件路径")

    return {
        "id": raw.get("id") or str(uuid.uuid4()),
        "name": (raw.get("name") or DRIVER_META[driver]["name"]).strip(),
        "driver": driver,
        "host": (raw.get("host") or "127.0.0.1").strip(),
        "port": port,
        "username": (raw.get("username") or raw.get("user") or "").strip(),
        "password": raw.get("password") or "",
        "database": (raw.get("database") or raw.get("db") or "").strip(),
        "sqlite_path": sqlite_path,
        "created_at": raw.get("created_at") or _now_iso(),
        "updated_at": _now_iso(),
    }


def _public_connection(conn: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in conn.items() if k != "password"}
    out["has_password"] = bool(conn.get("password"))
    return out


def _load_connections() -> list[dict[str, Any]]:
    data = _load_json(_connections_path(), {"connections": []})
    return data.get("connections") or []


def _save_connections(connections: list[dict[str, Any]]) -> None:
    _save_json(_connections_path(), {"connections": connections})


def _get_connection(conn_id: str) -> dict[str, Any]:
    for conn in _load_connections():
        if conn.get("id") == conn_id:
            return conn
    raise HTTPException(404, "连接不存在")


def list_connections() -> list[dict[str, Any]]:
    return [_public_connection(c) for c in _load_connections()]


def create_connection(body: dict[str, Any]) -> dict[str, Any]:
    conn = _normalize_connection(body)
    connections = _load_connections()
    connections.append(conn)
    _save_connections(connections)
    return _public_connection(conn)


def update_connection(conn_id: str, body: dict[str, Any]) -> dict[str, Any]:
    connections = _load_connections()
    idx = next((i for i, c in enumerate(connections) if c.get("id") == conn_id), None)
    if idx is None:
        raise HTTPException(404, "连接不存在")
    merged = {**connections[idx], **body, "id": conn_id}
    if not body.get("password"):
        merged["password"] = connections[idx].get("password") or ""
    conn = _normalize_connection(merged)
    conn["created_at"] = connections[idx].get("created_at") or conn["created_at"]
    connections[idx] = conn
    _save_connections(connections)
    return _public_connection(conn)


def delete_connection(conn_id: str) -> dict[str, Any]:
    connections = _load_connections()
    new_list = [c for c in connections if c.get("id") != conn_id]
    if len(new_list) == len(connections):
        raise HTTPException(404, "连接不存在")
    _save_connections(new_list)
    return {"ok": True}


def _connect_mysql(conn: dict[str, Any], database: Optional[str] = None):
    assert pymysql is not None
    return pymysql.connect(
        host=conn["host"],
        port=int(conn["port"] or 3306),
        user=conn["username"] or None,
        password=conn.get("password") or None,
        database=database or (conn.get("database") or None) or None,
        charset="utf8mb4",
        cursorclass=DictCursor,
        connect_timeout=8,
        read_timeout=30,
        write_timeout=30,
    )


def _connect_postgresql(conn: dict[str, Any], database: Optional[str] = None):
    assert psycopg2 is not None
    return psycopg2.connect(
        host=conn["host"],
        port=int(conn["port"] or 5432),
        user=conn["username"] or None,
        password=conn.get("password") or None,
        dbname=database or (conn.get("database") or "postgres"),
        connect_timeout=8,
    )


def _connect_sqlite(conn: dict[str, Any]):
    path = Path(conn["sqlite_path"]).expanduser()
    if not path.is_file():
        raise HTTPException(400, f"SQLite 文件不存在: {path}")
    return sqlite3.connect(str(path), timeout=8)


def _connect_redis(conn: dict[str, Any], db_index: int = 0):
    assert redis_lib is not None
    return redis_lib.Redis(
        host=conn["host"],
        port=int(conn["port"] or 6379),
        username=conn["username"] or None,
        password=conn.get("password") or None,
        db=db_index,
        decode_responses=True,
        socket_connect_timeout=8,
        socket_timeout=30,
    )


def _connect_mongo(conn: dict[str, Any], database: Optional[str] = None):
    assert pymongo is not None
    host = conn["host"] or "127.0.0.1"
    port = int(conn["port"] or 27017)
    user = conn.get("username") or ""
    password = conn.get("password") or ""
    if user:
        uri = f"mongodb://{user}:{password}@{host}:{port}/"
    else:
        uri = f"mongodb://{host}:{port}/"
    client = pymongo.MongoClient(uri, serverSelectionTimeoutMS=8000)
    client.admin.command("ping")
    return client, database or conn.get("database") or "admin"


def test_connection(conn_id: str) -> dict[str, Any]:
    conn = _get_connection(conn_id)
    started = time.perf_counter()
    try:
        _ping_connection(conn)
        ms = round((time.perf_counter() - started) * 1000, 1)
        return {"ok": True, "status": "connected", "latency_ms": ms}
    except HTTPException:
        raise
    except Exception as exc:
        return {"ok": False, "status": "error", "message": str(exc)}


def _ping_connection(conn: dict[str, Any]) -> None:
    driver = conn["driver"]
    if driver == "mysql":
        client = _connect_mysql(conn)
        try:
            with client.cursor() as cur:
                cur.execute("SELECT 1")
        finally:
            client.close()
    elif driver == "postgresql":
        client = _connect_postgresql(conn)
        try:
            with client.cursor() as cur:
                cur.execute("SELECT 1")
        finally:
            client.close()
    elif driver == "sqlite":
        client = _connect_sqlite(conn)
        try:
            client.execute("SELECT 1")
        finally:
            client.close()
    elif driver == "redis":
        client = _connect_redis(conn)
        client.ping()
        client.close()
    elif driver == "mongodb":
        client, _ = _connect_mongo(conn)
        client.close()


def connection_status(conn_id: str) -> dict[str, Any]:
    result = test_connection(conn_id)
    conn = _get_connection(conn_id)
    return {
        "connection_id": conn_id,
        "driver": conn["driver"],
        "name": conn["name"],
        **result,
    }


def list_databases(conn_id: str) -> dict[str, Any]:
    conn = _get_connection(conn_id)
    driver = conn["driver"]
    items: list[str] = []

    if driver == "mysql":
        client = _connect_mysql(conn)
        try:
            with client.cursor() as cur:
                cur.execute("SHOW DATABASES")
                for row in cur.fetchall():
                    name = row.get("Database") if isinstance(row, dict) else row[0]
                    if name and name not in ("information_schema", "performance_schema", "sys"):
                        items.append(str(name))
        finally:
            client.close()
    elif driver == "postgresql":
        client = _connect_postgresql(conn, "postgres")
        try:
            with client.cursor() as cur:
                cur.execute(
                    "SELECT datname FROM pg_database "
                    "WHERE datistemplate = false ORDER BY datname"
                )
                items = [r[0] for r in cur.fetchall()]
        finally:
            client.close()
    elif driver == "sqlite":
        path = Path(conn["sqlite_path"]).expanduser()
        items = [path.stem or "main"]
    elif driver == "redis":
        client = _connect_redis(conn)
        try:
            info = client.info("keyspace")
            if isinstance(info, dict) and info:
                for key in sorted(info.keys()):
                    if key.startswith("db"):
                        items.append(key.replace("db", ""))
            if not items:
                items = ["0"]
        finally:
            client.close()
    elif driver == "mongodb":
        client, _ = _connect_mongo(conn)
        try:
            items = sorted(client.list_database_names())
        finally:
            client.close()

    return {"databases": items}


def list_tables(conn_id: str, database: str = "") -> dict[str, Any]:
    conn = _get_connection(conn_id)
    driver = conn["driver"]
    db = database or conn.get("database") or ""
    items: list[dict[str, Any]] = []

    if driver == "mysql":
        if not db:
            raise HTTPException(400, "请选择数据库")
        client = _connect_mysql(conn, db)
        try:
            with client.cursor() as cur:
                cur.execute("SHOW FULL TABLES")
                for row in cur.fetchall():
                    if isinstance(row, dict):
                        values = list(row.values())
                        items.append({"name": str(values[0]), "kind": str(values[1]) if len(values) > 1 else "table"})
                    else:
                        items.append({"name": str(row[0]), "kind": str(row[1]) if len(row) > 1 else "table"})
        finally:
            client.close()
    elif driver == "postgresql":
        if not db:
            db = conn.get("database") or "postgres"
        client = _connect_postgresql(conn, db)
        try:
            with client.cursor() as cur:
                cur.execute(
                    "SELECT table_name, table_type FROM information_schema.tables "
                    "WHERE table_schema NOT IN ('pg_catalog','information_schema') "
                    "ORDER BY table_name"
                )
                items = [{"name": r[0], "kind": r[1]} for r in cur.fetchall()]
        finally:
            client.close()
    elif driver == "sqlite":
        client = _connect_sqlite(conn)
        try:
            cur = client.execute(
                "SELECT name, type FROM sqlite_master "
                "WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' "
                "ORDER BY name"
            )
            items = [{"name": r[0], "kind": r[1]} for r in cur.fetchall()]
        finally:
            client.close()
    elif driver == "redis":
        client = _connect_redis(conn, int(db) if str(db).isdigit() else 0)
        try:
            keys = client.keys("*")
            sample = keys[:200]
            for key in sample:
                items.append({"name": key, "kind": client.type(key) or "key"})
        finally:
            client.close()
    elif driver == "mongodb":
        if not db:
            raise HTTPException(400, "请选择数据库")
        client, _ = _connect_mongo(conn, db)
        try:
            for name in client[db].list_collection_names():
                items.append({"name": name, "kind": "collection"})
        finally:
            client.close()

    return {"database": db, "tables": items}


def _serialize_cell(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (bytes, bytearray)):
        try:
            return value.decode("utf-8")
        except UnicodeDecodeError:
            return value.hex()
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _append_history(conn_id: str, database: str, sql: str, ok: bool, duration_ms: float, message: str = "") -> None:
    data = _load_json(_history_path(), {"items": []})
    items = data.get("items") or []
    items.insert(
        0,
        {
            "id": str(uuid.uuid4()),
            "connection_id": conn_id,
            "database": database,
            "sql": sql,
            "ok": ok,
            "duration_ms": duration_ms,
            "message": message,
            "at": _now_iso(),
        },
    )
    data["items"] = items[:_HISTORY_LIMIT]
    _save_json(_history_path(), data)


def list_query_history(conn_id: Optional[str] = None, limit: int = 30) -> dict[str, Any]:
    data = _load_json(_history_path(), {"items": []})
    items = data.get("items") or []
    if conn_id:
        items = [i for i in items if i.get("connection_id") == conn_id]
    limit = max(1, min(limit, _HISTORY_LIMIT))
    return {"items": items[:limit]}


def execute_query(conn_id: str, database: str, sql: str, limit: int = _QUERY_ROW_LIMIT) -> dict[str, Any]:
    conn = _get_connection(conn_id)
    query = (sql or "").strip()
    if not query:
        raise HTTPException(400, "请输入 SQL 或命令")
    limit = max(1, min(limit, _QUERY_ROW_LIMIT))
    driver = conn["driver"]
    started = time.perf_counter()

    try:
        if driver in ("mysql", "postgresql", "sqlite"):
            result = _execute_sql(conn, database, query, limit)
        elif driver == "redis":
            result = _execute_redis(conn, database, query, limit)
        elif driver == "mongodb":
            result = _execute_mongo(conn, database, query, limit)
        else:
            raise HTTPException(400, "不支持的数据库类型")
        ms = round((time.perf_counter() - started) * 1000, 1)
        result["duration_ms"] = ms
        _append_history(conn_id, database, query, True, ms)
        return result
    except HTTPException as exc:
        ms = round((time.perf_counter() - started) * 1000, 1)
        _append_history(conn_id, database, query, False, ms, str(exc.detail))
        raise
    except Exception as exc:
        ms = round((time.perf_counter() - started) * 1000, 1)
        _append_history(conn_id, database, query, False, ms, str(exc))
        raise HTTPException(400, str(exc)) from exc


def _execute_sql(conn: dict[str, Any], database: str, sql: str, limit: int) -> dict[str, Any]:
    driver = conn["driver"]
    statements = [s.strip() for s in sql.split(";") if s.strip()]
    last_result: dict[str, Any] = {"kind": "status", "columns": [], "rows": [], "row_count": 0, "message": ""}

    if driver == "mysql":
        client = _connect_mysql(conn, database or None)
        try:
            with client.cursor() as cur:
                for stmt in statements:
                    cur.execute(stmt)
                    if cur.description:
                        rows = cur.fetchmany(limit)
                        columns = [d[0] for d in cur.description]
                        last_result = {
                            "kind": "result",
                            "columns": columns,
                            "rows": [[_serialize_cell(row.get(c)) for c in columns] for row in rows],
                            "row_count": len(rows),
                            "message": "",
                        }
                    else:
                        client.commit()
                        last_result = {
                            "kind": "status",
                            "columns": [],
                            "rows": [],
                            "row_count": cur.rowcount,
                            "message": f"受影响行数: {cur.rowcount}",
                        }
        finally:
            client.close()
        return last_result

    if driver == "postgresql":
        db = database or conn.get("database") or "postgres"
        client = _connect_postgresql(conn, db)
        try:
            with client.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                for stmt in statements:
                    cur.execute(stmt)
                    if cur.description:
                        fetched = cur.fetchmany(limit)
                        columns = [d.name for d in cur.description]
                        last_result = {
                            "kind": "result",
                            "columns": columns,
                            "rows": [[_serialize_cell(row.get(c)) for c in columns] for row in fetched],
                            "row_count": len(fetched),
                            "message": "",
                        }
                    else:
                        client.commit()
                        last_result = {
                            "kind": "status",
                            "columns": [],
                            "rows": [],
                            "row_count": cur.rowcount,
                            "message": f"受影响行数: {cur.rowcount}",
                        }
        finally:
            client.close()
        return last_result

    client = _connect_sqlite(conn)
    try:
        client.row_factory = sqlite3.Row
        for stmt in statements:
            cur = client.execute(stmt)
            if cur.description:
                fetched = cur.fetchmany(limit)
                columns = [d[0] for d in cur.description]
                last_result = {
                    "kind": "result",
                    "columns": columns,
                    "rows": [[_serialize_cell(r[c]) for c in columns] for r in fetched],
                    "row_count": len(fetched),
                    "message": "",
                }
            else:
                client.commit()
                last_result = {
                    "kind": "status",
                    "columns": [],
                    "rows": [],
                    "row_count": cur.rowcount,
                    "message": f"受影响行数: {cur.rowcount}",
                }
    finally:
        client.close()
    return last_result


def _execute_redis(conn: dict[str, Any], database: str, sql: str, limit: int) -> dict[str, Any]:
    db_index = int(database) if str(database).isdigit() else 0
    client = _connect_redis(conn, db_index)
    lines = [ln.strip() for ln in sql.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    rows: list[list[Any]] = []
    messages: list[str] = []
    try:
        for line in lines:
            parts = line.split()
            cmd = parts[0].upper()
            args = parts[1:]
            if cmd == "KEYS" and len(args) == 1 and args[0] == "*":
                keys = client.keys("*")[:limit]
                for key in keys:
                    rows.append([key, client.type(key), str(client.memory_usage(key) or "")])
                messages.append(f"KEYS * → {len(keys)} 项")
            else:
                result = client.execute_command(cmd, *args)
                messages.append(f"{line} → {_serialize_cell(result)}")
                rows.append([line, _serialize_cell(result)])
    finally:
        client.close()
    if rows and lines and lines[0].upper().startswith("KEYS"):
        return {"kind": "result", "columns": ["key", "type", "memory"], "rows": rows, "row_count": len(rows), "message": "; ".join(messages)}
    return {"kind": "result", "columns": ["command", "result"], "rows": rows, "row_count": len(rows), "message": "; ".join(messages)}


def _execute_mongo(conn: dict[str, Any], database: str, sql: str, limit: int) -> dict[str, Any]:
    if not database:
        raise HTTPException(400, "请选择数据库")
    try:
        payload = json.loads(sql)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            400,
            "MongoDB 请使用 JSON："
            '{"op":"find","collection":"users","filter":{},"limit":20}',
        ) from exc
    op = (payload.get("op") or "find").lower()
    collection = payload.get("collection") or payload.get("coll")
    if not collection:
        raise HTTPException(400, "缺少 collection")
    client, _ = _connect_mongo(conn, database)
    try:
        coll = client[database][collection]
        if op == "find":
            filt = payload.get("filter") or {}
            lim = min(int(payload.get("limit") or limit), limit)
            docs = list(coll.find(filt, projection=payload.get("projection")).limit(lim))
            for doc in docs:
                if "_id" in doc:
                    doc["_id"] = str(doc["_id"])
            columns = sorted({k for d in docs for k in d.keys()}) if docs else ["_empty"]
            rows = [[_serialize_cell(d.get(c)) for c in columns] for d in docs]
            return {"kind": "result", "columns": columns, "rows": rows, "row_count": len(rows), "message": ""}
        if op == "count":
            count = coll.count_documents(payload.get("filter") or {})
            return {"kind": "status", "columns": [], "rows": [], "row_count": count, "message": f"count = {count}"}
        raise HTTPException(400, f"不支持的 MongoDB op: {op}")
    finally:
        client.close()


def _backup_filename(conn: dict[str, Any], database: str) -> str:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    db_part = re.sub(r"[^\w.-]+", "_", database or "default")
    ext_map = {
        "mysql": "sql",
        "postgresql": "sql",
        "sqlite": "db",
        "redis": "rdb",
        "mongodb": "archive",
    }
    ext = ext_map.get(conn["driver"], "bak")
    return f"{conn['driver']}_{db_part}_{stamp}.{ext}"


def list_backups(conn_id: str) -> dict[str, Any]:
    root = _backups_root() / conn_id
    if not root.is_dir():
        return {"items": []}
    items = []
    for path in sorted(root.iterdir(), reverse=True):
        if not path.is_file():
            continue
        stat = path.stat()
        items.append(
            {
                "name": path.name,
                "path": str(path),
                "size": stat.st_size,
                "modified": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    return {"items": items}


def backup_database(conn_id: str, database: str = "") -> dict[str, Any]:
    conn = _get_connection(conn_id)
    driver = conn["driver"]
    db = database or conn.get("database") or ""
    dest_dir = _backups_root() / conn_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    filename = _backup_filename(conn, db)
    dest = dest_dir / filename

    if driver == "sqlite":
        src = Path(conn["sqlite_path"]).expanduser()
        if not src.is_file():
            raise HTTPException(400, "SQLite 文件不存在")
        shutil.copy2(src, dest)
    elif driver == "mysql":
        if not db:
            raise HTTPException(400, "请选择要备份的数据库")
        _run_dump(
            [
                "mysqldump",
                "-h",
                conn["host"],
                "-P",
                str(conn["port"] or 3306),
                "-u",
                conn["username"] or "root",
                db,
            ],
            dest,
            env=_password_env("MYSQL_PWD", conn.get("password")),
        )
    elif driver == "postgresql":
        if not db:
            db = conn.get("database") or "postgres"
        env = {"PGPASSWORD": conn.get("password") or ""}
        _run_dump(
            [
                "pg_dump",
                "-h",
                conn["host"],
                "-p",
                str(conn["port"] or 5432),
                "-U",
                conn["username"] or "postgres",
                "-d",
                db,
                "-f",
                str(dest),
            ],
            dest,
            env=env,
            shell=False,
        )
    elif driver == "redis":
        client = _connect_redis(conn, int(db) if str(db).isdigit() else 0)
        try:
            client.save()
            cfg = client.config_get("dir")
            dbfilename = client.config_get("dbfilename")
            rdb_dir = cfg.get("dir") if isinstance(cfg, dict) else "."
            rdb_name = dbfilename.get("dbfilename") if isinstance(dbfilename, dict) else "dump.rdb"
            src = Path(rdb_dir) / rdb_name
            if not src.is_file():
                raise HTTPException(400, f"未找到 Redis RDB: {src}")
            shutil.copy2(src, dest)
        finally:
            client.close()
    elif driver == "mongodb":
        if not db:
            raise HTTPException(400, "请选择要备份的数据库")
        _run_dump(
            [
                "mongodump",
                "--host",
                f"{conn['host']}:{conn.get('port') or 27017}",
                "--db",
                db,
                "--archive=" + str(dest),
                "--gzip",
            ],
            dest,
        )
    else:
        raise HTTPException(400, "不支持备份")

    stat = dest.stat()
    return {
        "ok": True,
        "filename": filename,
        "path": str(dest),
        "size": stat.st_size,
        "database": db,
    }


def _password_env(key: str, password: Optional[str]) -> dict[str, str]:
    import os

    env = os.environ.copy()
    if password:
        env[key] = password
    return env


def _run_dump(cmd: list[str], dest: Path, env: Optional[dict[str, str]] = None, shell: bool = True) -> None:
    import os

    exe = cmd[0]
    if shutil.which(exe) is None:
        raise HTTPException(503, f"未找到命令 {exe}，请安装对应数据库客户端工具")
    merged_env = os.environ.copy()
    if env:
        merged_env.update({k: v for k, v in env.items() if v is not None})
    if shell:
        proc = win_process.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=merged_env,
            timeout=600,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            raise HTTPException(400, detail or f"{exe} 失败")
        if exe == "mysqldump" and not dest.is_file():
            dest.write_text(proc.stdout, encoding="utf-8")
    else:
        proc = win_process.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=merged_env,
            timeout=600,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            raise HTTPException(400, detail or f"{exe} 失败")


async def restore_database(conn_id: str, database: str, upload: UploadFile) -> dict[str, Any]:
    conn = _get_connection(conn_id)
    driver = conn["driver"]
    db = database or conn.get("database") or ""
    data = await upload.read()
    if not data:
        raise HTTPException(400, "备份文件为空")

    dest_dir = _backups_root() / conn_id / "restore_uploads"
    dest_dir.mkdir(parents=True, exist_ok=True)
    temp = dest_dir / (upload.filename or "restore.bin")
    temp.write_bytes(data)

    if driver == "sqlite":
        target = Path(conn["sqlite_path"]).expanduser()
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(temp, target)
    elif driver == "mysql":
        if not db:
            raise HTTPException(400, "请选择目标数据库")
        _run_restore_pipe(
            [
                "mysql",
                "-h",
                conn["host"],
                "-P",
                str(conn["port"] or 3306),
                "-u",
                conn["username"] or "root",
                db,
            ],
            temp,
            env=_password_env("MYSQL_PWD", conn.get("password")),
        )
    elif driver == "postgresql":
        if not db:
            db = conn.get("database") or "postgres"
        env = {"PGPASSWORD": conn.get("password") or ""}
        sql_text = temp.read_text(encoding="utf-8", errors="replace")
        _run_dump(
            [
                "psql",
                "-h",
                conn["host"],
                "-p",
                str(conn["port"] or 5432),
                "-U",
                conn["username"] or "postgres",
                "-d",
                db,
                "-f",
                str(temp),
            ],
            temp,
            env=env,
            shell=False,
        )
        _ = sql_text
    elif driver == "mongodb":
        if not db:
            raise HTTPException(400, "请选择目标数据库")
        _run_dump(
            [
                "mongorestore",
                "--host",
                f"{conn['host']}:{conn.get('port') or 27017}",
                "--db",
                db,
                "--archive=" + str(temp),
                "--gzip",
                "--drop",
            ],
            temp,
        )
    elif driver == "redis":
        raise HTTPException(400, "Redis 恢复请手动替换 RDB 并重启 Redis 服务")
    else:
        raise HTTPException(400, "不支持恢复")

    return {"ok": True, "filename": upload.filename, "database": db}


def _run_restore_pipe(cmd: list[str], src: Path, env: Optional[dict[str, str]] = None) -> None:
    import os

    exe = cmd[0]
    if shutil.which(exe) is None:
        raise HTTPException(503, f"未找到命令 {exe}")
    merged_env = os.environ.copy()
    if env:
        merged_env.update({k: v for k, v in env.items() if v is not None})
    proc = win_process.run(
        cmd,
        input=src.read_text(encoding="utf-8", errors="replace"),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=merged_env,
        timeout=600,
    )
    if proc.returncode != 0:
        raise HTTPException(400, (proc.stderr or proc.stdout or f"{exe} 失败").strip())

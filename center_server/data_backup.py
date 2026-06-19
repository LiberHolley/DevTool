"""中心服务器 MongoDB 数据备份（按 Collection 导出 ZIP）。"""

from __future__ import annotations

import json
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from bson import json_util
from bson.binary import Binary

import mongo_db
from config import BACKUP_DIR, MONGO_DB_NAME

BACKUPS_DIR = BACKUP_DIR
BACKUP_PREFIX = "center-data-"
BACKUP_SUFFIX = ".zip"


def _doc_json(doc: dict) -> str:
    return json_util.dumps(doc, ensure_ascii=False, indent=2, json_options=json_util.JSONOptions(uuid_representation=3))


def _doc_size(doc: dict) -> int:
    size = 0
    for key, val in doc.items():
        if key == "_id":
            size += len(str(val))
        elif isinstance(val, Binary):
            size += len(bytes(val))
        elif isinstance(val, (bytes, bytearray)):
            size += len(val)
        else:
            try:
                size += len(json.dumps(val, ensure_ascii=False).encode("utf-8"))
            except (TypeError, ValueError):
                pass
    return size


def _mongo_data_size_bytes() -> int:
    mongo_db.ensure_connected()
    total = 0
    for _, col in mongo_db.all_export_collections():
        for doc in col.find():
            total += _doc_size(doc)
    return total


def validate_backup_filename(name: str) -> str:
    name = (name or "").strip()
    if not name or ".." in name or "/" in name or "\\" in name:
        raise ValueError("无效备份文件名")
    if not name.startswith(BACKUP_PREFIX) or not name.endswith(BACKUP_SUFFIX):
        raise ValueError("无效备份文件名")
    return name


def create_data_backup() -> dict[str, Any]:
    mongo_db.ensure_connected()
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    filename = f"{BACKUP_PREFIX}{ts}{BACKUP_SUFFIX}"
    dest = BACKUPS_DIR / filename

    file_count = 0
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for col_name, col in mongo_db.all_export_collections():
            if col_name == mongo_db.COL_USER:
                docs = list(col.find({}, {"avatar_data": 0}))
                avatar_docs = list(col.find({"avatar_data": {"$exists": True}}, {"_id": 1, "avatar_data": 1}))
            else:
                docs = list(col.find())
                avatar_docs = []

            if docs:
                zf.writestr(f"collections/{col_name}.json", _doc_json(docs))
                file_count += 1

            for doc in avatar_docs:
                user_id = doc.get("_id")
                data = doc.get("avatar_data")
                if not user_id or data is None:
                    continue
                raw = bytes(data) if isinstance(data, Binary) else bytes(data)
                zf.writestr(f"avatars/{user_id}.png", raw)
                file_count += 1

        meta = {
            "format": "devtool-center-collections-v2",
            "database": MONGO_DB_NAME,
            "created_at": datetime.now().isoformat(),
        }
        zf.writestr("backup_meta.json", json.dumps(meta, ensure_ascii=False, indent=2))
        file_count += 1

    stat = dest.stat()
    return {
        "filename": filename,
        "path": str(dest),
        "size_bytes": stat.st_size,
        "file_count": file_count,
        "created_at": datetime.fromtimestamp(stat.st_mtime).isoformat(),
    }


def list_data_backups(limit: int = 20) -> list[dict[str, Any]]:
    if not BACKUPS_DIR.is_dir():
        return []
    items: list[dict[str, Any]] = []
    for f in sorted(BACKUPS_DIR.glob(f"{BACKUP_PREFIX}*{BACKUP_SUFFIX}"), reverse=True):
        if not f.is_file():
            continue
        try:
            st = f.stat()
        except OSError:
            continue
        items.append({
            "filename": f.name,
            "size_bytes": st.st_size,
            "created_at": datetime.fromtimestamp(st.st_mtime).isoformat(),
        })
        if len(items) >= limit:
            break
    return items


def backup_file_path(filename: str) -> Path:
    name = validate_backup_filename(filename)
    path = BACKUPS_DIR / name
    if not path.is_file():
        raise FileNotFoundError("备份文件不存在")
    return path


def get_backup_info() -> dict[str, Any]:
    backups = list_data_backups()
    return {
        "data_dir": str(BACKUP_DIR),
        "database": MONGO_DB_NAME,
        "data_size_bytes": _mongo_data_size_bytes(),
        "backups_count": len(backups),
        "last_backup": backups[0] if backups else None,
        "backups": backups,
    }

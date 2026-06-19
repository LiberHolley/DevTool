"""中心服务器 JSON 数据备份（ZIP）。"""

from __future__ import annotations

import json
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from config import BACKUP_DIR, DATA_DIR

BACKUPS_DIR = BACKUP_DIR
BACKUP_PREFIX = "center-data-"
BACKUP_SUFFIX = ".zip"


def _data_size_bytes() -> int:
    total = 0
    if not DATA_DIR.is_dir():
        return 0
    for path in DATA_DIR.rglob("*"):
        if path.is_file():
            try:
                total += path.stat().st_size
            except OSError:
                pass
    return total


def validate_backup_filename(name: str) -> str:
    name = (name or "").strip()
    if not name or ".." in name or "/" in name or "\\" in name:
        raise ValueError("无效备份文件名")
    if not name.startswith(BACKUP_PREFIX) or not name.endswith(BACKUP_SUFFIX):
        raise ValueError("无效备份文件名")
    return name


def create_data_backup() -> dict[str, Any]:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    filename = f"{BACKUP_PREFIX}{ts}{BACKUP_SUFFIX}"
    dest = BACKUPS_DIR / filename

    file_count = 0
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        if DATA_DIR.is_dir():
            for path in sorted(DATA_DIR.rglob("*")):
                if not path.is_file():
                    continue
                arcname = Path("data") / path.relative_to(DATA_DIR)
                zf.write(path, arcname.as_posix())
                file_count += 1

        meta = {
            "format": "devtool-center-json-v1",
            "data_dir": str(DATA_DIR),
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
        "data_dir": str(DATA_DIR),
        "data_size_bytes": _data_size_bytes(),
        "backups_count": len(backups),
        "last_backup": backups[0] if backups else None,
        "backups": backups,
    }

"""User-global knowledge bases — folder-backed document libraries."""

import json
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from request_scope import get_user_data_dir

_CONFIG_NAME = "knowledge.json"
_KNOWLEDGE_SUBDIR = "knowledge"


def _config_path() -> Path:
    return get_user_data_dir() / _CONFIG_NAME


def _knowledge_root() -> Path:
    root = get_user_data_dir() / _KNOWLEDGE_SUBDIR
    root.mkdir(parents=True, exist_ok=True)
    return root


def _load() -> dict[str, Any]:
    path = _config_path()
    if not path.is_file():
        return {"bases": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {"bases": []}
        data.setdefault("bases", [])
        return data
    except (json.JSONDecodeError, OSError):
        return {"bases": []}


def _save(data: dict[str, Any]) -> None:
    path = _config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _find_base(data: dict[str, Any], base_id: str) -> Optional[dict[str, Any]]:
    for item in data.get("bases", []):
        if item.get("id") == base_id:
            return item
    return None


def _public_base(item: dict[str, Any]) -> dict[str, Any]:
    path = Path(item.get("path") or "")
    missing = not path.is_dir()
    return {
        "id": item["id"],
        "name": item.get("name") or "未命名",
        "path": str(path) if item.get("path") else "",
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
        "missing": missing,
    }


def list_bases() -> list[dict[str, Any]]:
    data = _load()
    return [_public_base(b) for b in data.get("bases", [])]


def _default_welcome_md(name: str) -> str:
    return f"# {name}\n\n在此知识库中创建 Markdown 笔记与文档。\n"


def create_base(name: str, path: str = "") -> dict[str, Any]:
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "知识库名称不能为空")
    if len(name) > 60:
        raise HTTPException(400, "名称过长")

    data = _load()
    for b in data.get("bases", []):
        if (b.get("name") or "").lower() == name.lower():
            raise HTTPException(400, "同名知识库已存在")

    base_id = str(uuid.uuid4())
    now = datetime.now().isoformat()

    if path.strip():
        target = Path(path.strip()).resolve()
        if not target.is_dir():
            raise HTTPException(400, f"路径不是有效文件夹: {target}")
        root_path = target
    else:
        root_path = _knowledge_root() / base_id
        root_path.mkdir(parents=True, exist_ok=True)
        welcome = root_path / "欢迎.md"
        if not welcome.exists():
            welcome.write_text(_default_welcome_md(name), encoding="utf-8")

    item = {
        "id": base_id,
        "name": name,
        "path": str(root_path),
        "created_at": now,
        "updated_at": now,
    }
    data.setdefault("bases", []).append(item)
    _save(data)
    return _public_base(item)


def update_base(base_id: str, name: Optional[str] = None) -> dict[str, Any]:
    data = _load()
    item = _find_base(data, base_id)
    if not item:
        raise HTTPException(404, "知识库不存在")

    if name is not None:
        name = name.strip()
        if not name:
            raise HTTPException(400, "名称不能为空")
        for b in data.get("bases", []):
            if b["id"] != base_id and (b.get("name") or "").lower() == name.lower():
                raise HTTPException(400, "同名知识库已存在")
        item["name"] = name

    item["updated_at"] = datetime.now().isoformat()
    _save(data)
    return _public_base(item)


def delete_base(base_id: str, delete_files: bool = False) -> dict[str, Any]:
    data = _load()
    bases = data.get("bases", [])
    item = _find_base(data, base_id)
    if not item:
        raise HTTPException(404, "知识库不存在")

    path = Path(item.get("path") or "")
    default_root = _knowledge_root()
    if delete_files and path.is_dir():
        try:
            if path.resolve().is_relative_to(default_root.resolve()):
                shutil.rmtree(path, ignore_errors=True)
        except (ValueError, OSError):
            pass

    data["bases"] = [b for b in bases if b.get("id") != base_id]
    _save(data)
    return {"ok": True}


def import_folder(name: str, folder_path: str) -> dict[str, Any]:
    return create_base(name, folder_path)

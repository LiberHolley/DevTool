"""User-global knowledge bases — server-side folder libraries under data/users/{id}/knowledge/."""

import json
import os
import shutil
import uuid
from datetime import datetime
from fnmatch import fnmatch
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from request_scope import get_user_data_dir

_CONFIG_NAME = "knowledge.json"
_KNOWLEDGE_SUBDIR = "knowledge"

# 导入时跳过的目录（Obsidian / 编辑器 / 依赖 / 系统缓存等）
IMPORT_SKIP_DIR_NAMES = frozenset({
    ".obsidian",
    ".git",
    ".svn",
    ".hg",
    ".trash",
    ".trashes",
    "__macosx",
    "__pycache__",
    ".venv",
    "venv",
    "node_modules",
    ".idea",
    ".vscode",
    ".sync",
    ".stfolder",
    ".stversions",
    ".next",
    ".turbo",
    ".cache",
    ".tmp",
    "dist",
    "build",
    "target",
    "temp",
    "tmp",
    "$recycle.bin",
    "system volume information",
})

IMPORT_SKIP_FILE_NAMES = frozenset({
    "desktop.ini",
    "thumbs.db",
    "ehthumbs.db",
    "ehthumbs_vista.db",
    ".ds_store",
})

IMPORT_SKIP_FILE_PATTERNS = (
    "*.tmp",
    "*.bak",
    "*.swp",
    "*.lock",
    "*~",
)


def _config_path() -> Path:
    return get_user_data_dir() / _CONFIG_NAME


def _knowledge_root() -> Path:
    root = get_user_data_dir() / _KNOWLEDGE_SUBDIR
    root.mkdir(parents=True, exist_ok=True)
    return root


def is_managed_knowledge_path(path: str | Path) -> bool:
    """True when path is inside the current user's knowledge storage root."""
    try:
        target = Path(path).resolve()
        return target.is_relative_to(_knowledge_root().resolve())
    except (ValueError, OSError, TypeError):
        return False


def _load() -> dict[str, Any]:
    import db
    from request_scope import get_user_id

    data = db.get_document(get_user_id(), "knowledge", default=None)
    if isinstance(data, dict):
        data.setdefault("bases", [])
        return data
    path = _config_path()
    if not path.is_file():
        return {"bases": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {"bases": []}
        data.setdefault("bases", [])
        db.put_document(get_user_id(), "knowledge", data)
        return data
    except (json.JSONDecodeError, OSError):
        return {"bases": []}


def _save(data: dict[str, Any]) -> None:
    import db
    from request_scope import get_user_id

    db.put_document(get_user_id(), "knowledge", data)


def _find_base(data: dict[str, Any], base_id: str) -> Optional[dict[str, Any]]:
    for item in data.get("bases", []):
        if item.get("id") == base_id:
            return item
    return None


def _public_base(item: dict[str, Any]) -> dict[str, Any]:
    path = Path(item.get("path") or "")
    missing = not path.is_dir()
    managed = is_managed_knowledge_path(path) if item.get("path") else False
    return {
        "id": item["id"],
        "name": item.get("name") or "未命名",
        "path": str(path) if item.get("path") else "",
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
        "missing": missing,
        "managed": managed,
    }


def list_bases() -> list[dict[str, Any]]:
    data = _load()
    return [_public_base(b) for b in data.get("bases", [])]


def _default_welcome_md(name: str) -> str:
    return f"# {name}\n\n在此知识库中创建 Markdown 笔记与文档。\n"


def _should_skip_import_name(name: str, is_dir: bool) -> bool:
    low = name.lower()
    if low.startswith("~$"):
        return True
    if is_dir:
        return low in IMPORT_SKIP_DIR_NAMES
    if low in IMPORT_SKIP_FILE_NAMES:
        return True
    for pattern in IMPORT_SKIP_FILE_PATTERNS:
        if fnmatch(low, pattern.lower()):
            return True
    return False


def _copy_tree_for_import(source: Path, target: Path) -> dict[str, Any]:
    """Copy folder tree, skipping junk paths and tolerating unreadable cloud-placeholder files."""
    copied_files = 0
    skipped_dirs = 0
    skipped_files = 0
    failed_files: list[dict[str, str]] = []

    target.mkdir(parents=True, exist_ok=True)

    for root, dir_names, file_names in os.walk(source, topdown=True):
        current = Path(root)
        kept_dirs: list[str] = []
        for d in dir_names:
            if _should_skip_import_name(d, True):
                skipped_dirs += 1
                continue
            kept_dirs.append(d)
        dir_names[:] = kept_dirs

        rel = current.relative_to(source)
        dest_dir = target / rel
        dest_dir.mkdir(parents=True, exist_ok=True)

        for fname in file_names:
            if _should_skip_import_name(fname, False):
                skipped_files += 1
                continue
            src_file = current / fname
            dest_file = dest_dir / fname
            try:
                shutil.copy2(src_file, dest_file)
                copied_files += 1
            except OSError as e:
                failed_files.append({
                    "path": str(src_file),
                    "error": str(e),
                })

    return {
        "copied_files": copied_files,
        "skipped_dirs": skipped_dirs,
        "skipped_files": skipped_files,
        "failed_files": failed_files,
        "failed_count": len(failed_files),
    }


def _assert_unique_name(data: dict[str, Any], name: str, exclude_id: Optional[str] = None) -> None:
    for b in data.get("bases", []):
        if exclude_id and b.get("id") == exclude_id:
            continue
        if (b.get("name") or "").lower() == name.lower():
            raise HTTPException(400, "同名知识库已存在")


def create_base(name: str) -> dict[str, Any]:
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "知识库名称不能为空")
    if len(name) > 60:
        raise HTTPException(400, "名称过长")

    data = _load()
    _assert_unique_name(data, name)

    base_id = str(uuid.uuid4())
    now = datetime.now().isoformat()
    root_path = _knowledge_root() / base_id
    root_path.mkdir(parents=True, exist_ok=True)
    welcome = root_path / "欢迎.md"
    if not welcome.exists():
        welcome.write_text(_default_welcome_md(name), encoding="utf-8")

    item = {
        "id": base_id,
        "name": name,
        "path": str(root_path.resolve()),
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
        _assert_unique_name(data, name, exclude_id=base_id)
        item["name"] = name

    item["updated_at"] = datetime.now().isoformat()
    _save(data)
    return _public_base(item)


def delete_base(base_id: str, delete_files: bool = True) -> dict[str, Any]:
    data = _load()
    bases = data.get("bases", [])
    item = _find_base(data, base_id)
    if not item:
        raise HTTPException(404, "知识库不存在")

    path = Path(item.get("path") or "")
    if delete_files and path.is_dir() and is_managed_knowledge_path(path):
        shutil.rmtree(path, ignore_errors=True)

    data["bases"] = [b for b in bases if b.get("id") != base_id]
    _save(data)
    return {"ok": True}


def import_folder(name: str, folder_path: str) -> dict[str, Any]:
    """Copy a local folder into a new managed knowledge base on the server."""
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "知识库名称不能为空")
    if len(name) > 60:
        raise HTTPException(400, "名称过长")

    source = Path((folder_path or "").strip()).resolve()
    if not source.is_dir():
        raise HTTPException(400, f"路径不是有效文件夹: {source}")

    data = _load()
    _assert_unique_name(data, name)

    base_id = str(uuid.uuid4())
    now = datetime.now().isoformat()
    target = _knowledge_root() / base_id

    if target.exists():
        raise HTTPException(500, "知识库目录冲突，请重试")

    stats = _copy_tree_for_import(source, target)

    item = {
        "id": base_id,
        "name": name,
        "path": str(target.resolve()),
        "created_at": now,
        "updated_at": now,
    }
    data.setdefault("bases", []).append(item)
    _save(data)
    result = _public_base(item)
    result["import_stats"] = stats
    return result

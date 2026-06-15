"""File shell operations: open, clipboard, recycle bin, properties."""

import os
import stat
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app_manager import launch_path

IMAGE_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".ico", ".tif", ".tiff", ".avif",
}


def _resolve_existing(path: str) -> Path:
    if not path or not str(path).strip():
        raise HTTPException(400, "缺少路径")
    target = Path(path).resolve()
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    return target


def open_with_default_app(path: str) -> dict:
    launch_path(path)
    return {"ok": True, "path": str(_resolve_existing(path))}


def copy_files_to_clipboard(paths: list[str]) -> dict:
    if not paths:
        raise HTTPException(400, "缺少路径")
    if sys.platform != "win32":
        raise HTTPException(400, "复制文件到剪贴板仅支持 Windows")

    resolved = [_resolve_existing(p) for p in paths]
    literals = ",".join(f"'{str(p).replace(chr(39), chr(39) + chr(39))}'" for p in resolved)
    script = f"Set-Clipboard -Path {literals}"
    try:
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            text=True,
            timeout=15,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
    except subprocess.CalledProcessError as e:
        detail = (e.stderr or e.stdout or str(e)).strip()
        raise HTTPException(400, f"复制失败: {detail}")
    except Exception as e:
        raise HTTPException(400, f"复制失败: {e}")

    return {"ok": True, "count": len(resolved)}


def delete_to_recycle_bin(path: str) -> dict:
    target = _resolve_existing(path)
    escaped = str(target).replace("'", "''")
    if target.is_dir():
        vb_call = (
            f"[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory("
            f"'{escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
        )
    else:
        vb_call = (
            f"[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile("
            f"'{escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
        )
    script = f"Add-Type -AssemblyName Microsoft.VisualBasic; {vb_call}"
    try:
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            text=True,
            timeout=60,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
    except subprocess.CalledProcessError as e:
        detail = (e.stderr or e.stdout or str(e)).strip()
        raise HTTPException(400, f"删除失败: {detail}")
    except Exception as e:
        raise HTTPException(400, f"删除失败: {e}")

    return {"ok": True, "path": str(target)}


def _windows_attributes(path: Path) -> dict[str, bool]:
    if sys.platform != "win32":
        return {}
    try:
        attrs = getattr(path.stat(), "st_file_attributes", 0)
    except OSError:
        return {}
    return {
        "readonly": bool(attrs & stat.FILE_ATTRIBUTE_READONLY),
        "hidden": bool(attrs & stat.FILE_ATTRIBUTE_HIDDEN),
        "system": bool(attrs & stat.FILE_ATTRIBUTE_SYSTEM),
        "archive": bool(attrs & stat.FILE_ATTRIBUTE_ARCHIVE),
    }


def get_file_properties(path: str, relative_root: Optional[str] = None) -> dict[str, Any]:
    target = _resolve_existing(path)
    st = target.stat()
    relative_path: Optional[str] = None
    if relative_root:
        try:
            relative_path = str(target.relative_to(Path(relative_root).resolve()))
        except ValueError:
            relative_path = None

    ext = target.suffix.lower() if target.is_file() else ""
    kind = "文件夹" if target.is_dir() else "文件"
    if target.is_file() and ext:
        kind = f"{kind} ({ext})"

    return {
        "name": target.name,
        "path": str(target),
        "relative_path": relative_path,
        "is_dir": target.is_dir(),
        "extension": ext,
        "kind": kind,
        "size": st.st_size if target.is_file() else None,
        "created": datetime.fromtimestamp(st.st_ctime).isoformat(),
        "modified": datetime.fromtimestamp(st.st_mtime).isoformat(),
        "accessed": datetime.fromtimestamp(st.st_atime).isoformat(),
        "attributes": _windows_attributes(target),
    }


def mkdir(path: str) -> dict:
    if not path or not str(path).strip():
        raise HTTPException(400, "缺少路径")
    target = Path(path).resolve()
    if target.exists():
        raise HTTPException(400, "路径已存在")
    try:
        target.mkdir(parents=True, exist_ok=False)
    except OSError as e:
        raise HTTPException(400, f"创建文件夹失败: {e}")
    return {"ok": True, "path": str(target)}


def create_file(path: str, content: str = "") -> dict:
    if not path or not str(path).strip():
        raise HTTPException(400, "缺少路径")
    target = Path(path).resolve()
    if target.exists():
        raise HTTPException(400, "文件已存在")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content or "", encoding="utf-8")
    except OSError as e:
        raise HTTPException(400, f"创建文件失败: {e}")
    return {"ok": True, "path": str(target)}


SEARCH_SKIP_DIR_NAMES = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    ".turbo",
    "target",
    ".idea",
    ".vscode",
}

# 文件列表中隐藏的系统/杂项条目（大小写不敏感）
SKIP_LISTING_NAMES = frozenset({
    "desktop.ini",
    "thumbs.db",
    "ehthumbs.db",
    "ehthumbs_vista.db",
    ".ds_store",
})

SKIP_LISTING_DIR_NAMES = frozenset({
    "$recycle.bin",
    "system volume information",
})


def should_skip_file_listing(path: Path) -> bool:
    """Return True for system junk entries that should not appear in file browser."""
    name_lower = path.name.lower()
    if name_lower in SKIP_LISTING_NAMES:
        return True
    if name_lower.startswith("~$"):
        return True
    if path.is_dir() and name_lower in SKIP_LISTING_DIR_NAMES:
        return True
    if sys.platform == "win32":
        attrs = _windows_attributes(path)
        if attrs.get("hidden") and attrs.get("system"):
            return True
    return False


def list_directory_entries(target: Path) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        if should_skip_file_listing(item):
            continue
        try:
            stat = item.stat()
            entries.append({
                "name": item.name,
                "path": str(item),
                "is_dir": item.is_dir(),
                "size": stat.st_size if item.is_file() else None,
                "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
            })
        except PermissionError:
            entries.append({
                "name": item.name,
                "path": str(item),
                "is_dir": item.is_dir(),
                "size": None,
                "modified": None,
                "error": "无权限",
            })
    return entries


def search_files(root: str, query: str, limit: int = 200) -> dict[str, Any]:
    root_path = Path(root).resolve()
    if not root_path.exists():
        raise HTTPException(404, f"路径不存在: {root_path}")
    if not root_path.is_dir():
        raise HTTPException(400, "路径不是目录")

    q = (query or "").strip().lower()
    if not q:
        return {"root": str(root_path), "query": "", "results": []}

    limit = max(1, min(limit, 500))
    results: list[dict[str, Any]] = []

    def walk(current: Path) -> None:
        if len(results) >= limit:
            return
        try:
            items = sorted(current.iterdir(), key=lambda p: p.name.lower())
        except (OSError, PermissionError):
            return
        for item in items:
            if len(results) >= limit:
                return
            if should_skip_file_listing(item):
                continue
            name = item.name
            if item.is_dir():
                if name in SEARCH_SKIP_DIR_NAMES or name.startswith("."):
                    continue
                walk(item)
                continue
            if not item.is_file():
                continue
            try:
                rel = item.relative_to(root_path).as_posix()
            except ValueError:
                rel = name
            haystack = f"{name} {rel}".lower()
            if q not in haystack:
                continue
            try:
                stat = item.stat()
                modified = datetime.fromtimestamp(stat.st_mtime).isoformat()
            except OSError:
                modified = None
            results.append({
                "name": name,
                "path": str(item),
                "relative": rel,
                "modified": modified,
            })

    walk(root_path)
    return {"root": str(root_path), "query": query.strip(), "results": results}

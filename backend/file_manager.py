"""File shell operations: open, clipboard, recycle bin, properties."""

import json
import os
import re
import shutil
import stat
import fnmatch
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app_manager import launch_path
import request_scope
from system_stats import _normalize_mount, _windows_bitlocker_locked_mounts

THIS_PC = "__THIS_PC__"
RECYCLE_BIN = "__RECYCLE_BIN__"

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


CONTENT_SEARCH_SKIP_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".ico", ".tif", ".tiff", ".avif",
    ".mp3", ".mp4", ".mkv", ".avi", ".mov", ".wav", ".flac", ".zip", ".7z", ".rar",
    ".gz", ".bz2", ".xz", ".tar", ".pdf", ".exe", ".dll", ".so", ".dylib", ".woff",
    ".woff2", ".ttf", ".otf", ".eot", ".pyc", ".class", ".jar", ".wasm", ".bin",
}

CONTENT_SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024
CONTENT_SEARCH_MAX_FILES = 8000
CONTENT_SEARCH_DEFAULT_LIMIT = 300


def _parse_glob_patterns(raw: str) -> list[str]:
    return [part.strip() for part in (raw or "").split(",") if part.strip()]


def _matches_glob(rel_path: str, pattern: str) -> bool:
    norm = rel_path.replace("\\", "/")
    name = norm.rsplit("/", 1)[-1]
    pat = pattern.strip().replace("\\", "/")
    if not pat:
        return False
    if pat.startswith("**/"):
        pat = pat[3:]
        return fnmatch.fnmatch(name, pat) or fnmatch.fnmatch(norm, pat)
    return fnmatch.fnmatch(name, pat) or fnmatch.fnmatch(norm, pat)


def _file_matches_filters(rel_path: str, include: list[str], exclude: list[str]) -> bool:
    if exclude and any(_matches_glob(rel_path, pat) for pat in exclude):
        return False
    if not include:
        return True
    return any(_matches_glob(rel_path, pat) for pat in include)


def _build_content_pattern(
    query: str,
    *,
    case_sensitive: bool,
    whole_word: bool,
    regex: bool,
) -> re.Pattern[str]:
    flags = 0 if case_sensitive else re.IGNORECASE
    if regex:
        try:
            return re.compile(query, flags)
        except re.error as exc:
            raise HTTPException(400, f"无效的正则表达式: {exc}")
    escaped = re.escape(query)
    if whole_word:
        escaped = rf"\b{escaped}\b"
    return re.compile(escaped, flags)


def _preserve_case_replace(source: str, replacement: str) -> str:
    if not source:
        return replacement
    if source.isupper():
        return replacement.upper()
    if source.islower():
        return replacement.lower()
    if source[0].isupper() and source[1:].islower():
        return replacement.capitalize()
    return replacement


def _is_probably_binary(raw: bytes) -> bool:
    return b"\x00" in raw[:8192]


def _iter_searchable_files(root_path: Path) -> list[Path]:
    files: list[Path] = []
    stack = [root_path]
    while stack and len(files) < CONTENT_SEARCH_MAX_FILES:
        current = stack.pop()
        try:
            items = sorted(current.iterdir(), key=lambda p: p.name.lower())
        except (OSError, PermissionError):
            continue
        for item in items:
            if should_skip_file_listing(item):
                continue
            name = item.name
            if item.is_dir():
                if name in SEARCH_SKIP_DIR_NAMES or name.startswith("."):
                    continue
                stack.append(item)
                continue
            if not item.is_file():
                continue
            ext = item.suffix.lower()
            if ext in CONTENT_SEARCH_SKIP_EXTENSIONS:
                continue
            try:
                if item.stat().st_size > CONTENT_SEARCH_MAX_FILE_BYTES:
                    continue
            except OSError:
                continue
            files.append(item)
            if len(files) >= CONTENT_SEARCH_MAX_FILES:
                break
    return files


def search_file_contents(
    root: str,
    query: str,
    *,
    case_sensitive: bool = False,
    whole_word: bool = False,
    regex: bool = False,
    include: str = "",
    exclude: str = "",
    limit: int = CONTENT_SEARCH_DEFAULT_LIMIT,
) -> dict[str, Any]:
    root_path = Path(root).resolve()
    if not root_path.exists():
        raise HTTPException(404, f"路径不存在: {root_path}")
    if not root_path.is_dir():
        raise HTTPException(400, "路径不是目录")

    q = (query or "").strip()
    if not q:
        return {"root": str(root_path), "query": "", "total_matches": 0, "files": []}

    limit = max(1, min(limit, 1000))
    include_patterns = _parse_glob_patterns(include)
    exclude_patterns = _parse_glob_patterns(exclude)
    pattern = _build_content_pattern(
        q,
        case_sensitive=case_sensitive,
        whole_word=whole_word,
        regex=regex,
    )

    files_out: list[dict[str, Any]] = []
    total_matches = 0

    for file_path in _iter_searchable_files(root_path):
        try:
            rel = file_path.relative_to(root_path).as_posix()
        except ValueError:
            rel = file_path.name
        if not _file_matches_filters(rel, include_patterns, exclude_patterns):
            continue
        try:
            raw = file_path.read_bytes()
        except OSError:
            continue
        if _is_probably_binary(raw):
            continue
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("utf-8", errors="replace")

        file_matches: list[dict[str, Any]] = []
        for line_no, line_text in enumerate(text.splitlines(), start=1):
            for match in pattern.finditer(line_text):
                if total_matches >= limit:
                    break
                preview = line_text.strip()
                if len(preview) > 240:
                    preview = preview[:240] + "…"
                file_matches.append({
                    "line": line_no,
                    "column": match.start() + 1,
                    "preview": preview,
                    "match": match.group(0),
                })
                total_matches += 1
            if total_matches >= limit:
                break

        if file_matches:
            files_out.append({
                "path": str(file_path),
                "relative": rel,
                "name": file_path.name,
                "matches": file_matches,
            })
        if total_matches >= limit:
            break

    return {
        "root": str(root_path),
        "query": q,
        "total_matches": total_matches,
        "files": files_out,
    }


def replace_file_contents(
    root: str,
    query: str,
    replacement: str,
    *,
    case_sensitive: bool = False,
    whole_word: bool = False,
    regex: bool = False,
    preserve_case: bool = False,
    include: str = "",
    exclude: str = "",
) -> dict[str, Any]:
    root_path = Path(root).resolve()
    if not root_path.exists():
        raise HTTPException(404, f"路径不存在: {root_path}")
    if not root_path.is_dir():
        raise HTTPException(400, "路径不是目录")

    q = (query or "").strip()
    if not q:
        raise HTTPException(400, "搜索内容不能为空")

    include_patterns = _parse_glob_patterns(include)
    exclude_patterns = _parse_glob_patterns(exclude)
    pattern = _build_content_pattern(
        q,
        case_sensitive=case_sensitive,
        whole_word=whole_word,
        regex=regex,
    )

    changed_files = 0
    total_replacements = 0
    changed_paths: list[str] = []

    for file_path in _iter_searchable_files(root_path):
        try:
            rel = file_path.relative_to(root_path).as_posix()
        except ValueError:
            rel = file_path.name
        if not _file_matches_filters(rel, include_patterns, exclude_patterns):
            continue
        try:
            raw = file_path.read_bytes()
        except OSError:
            continue
        if _is_probably_binary(raw):
            continue
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("utf-8", errors="replace")

        if not pattern.search(text):
            continue

        if preserve_case:
            def _repl(match: re.Match[str]) -> str:
                return _preserve_case_replace(match.group(0), replacement)

            new_text, count = pattern.subn(_repl, text)
        else:
            new_text, count = pattern.subn(replacement, text)

        if count <= 0:
            continue
        try:
            file_path.write_text(new_text, encoding="utf-8")
        except OSError as exc:
            raise HTTPException(400, f"写入失败 {file_path}: {exc}")
        changed_files += 1
        total_replacements += count
        changed_paths.append(str(file_path))

    return {
        "ok": True,
        "changed_files": changed_files,
        "total_replacements": total_replacements,
        "paths": changed_paths,
    }


def _is_drive_bitlocker_locked(root: str, bitlocker_locked: set[str], drive_type: int) -> bool:
    mount = _normalize_mount(root)
    if mount in bitlocker_locked:
        return True
    if drive_type != 3:
        return False
    try:
        shutil.disk_usage(root)
        return False
    except OSError:
        return True


def _assert_drive_accessible(path: str) -> None:
    if sys.platform != "win32":
        return
    normalized = path.strip().replace("/", "\\")
    match = re.match(r"^([A-Za-z]):\\?$", normalized.rstrip("\\") + "\\")
    if not match:
        return
    root = f"{match.group(1).upper()}:\\"
    bitlocker_locked = _windows_bitlocker_locked_mounts()
    if _is_drive_bitlocker_locked(root, bitlocker_locked, 3):
        raise HTTPException(403, "BitLocker 已锁定，无法访问此磁盘")


def _windows_drive_type_label(drive_type: int) -> str:
    mapping = {
        2: "可移动磁盘",
        3: "本地磁盘",
        4: "网络驱动器",
        5: "CD 驱动器",
        6: "RAM 磁盘",
    }
    return mapping.get(drive_type, "磁盘")


def _windows_volume_label(root: str) -> str:
    if sys.platform != "win32":
        return ""
    try:
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.windll.kernel32
        buf = ctypes.create_unicode_buffer(261)
        fs_buf = ctypes.create_unicode_buffer(261)
        serial = wintypes.DWORD()
        max_len = wintypes.DWORD()
        flags = wintypes.DWORD()
        ok = kernel32.GetVolumeInformationW(
            root,
            buf,
            len(buf),
            ctypes.byref(serial),
            ctypes.byref(max_len),
            ctypes.byref(flags),
            fs_buf,
            len(fs_buf),
        )
        if ok:
            return buf.value.strip()
    except OSError:
        pass
    return ""


def list_drives() -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    if sys.platform != "win32":
        root = Path("/")
        try:
            usage = os.statvfs(root)
            total = usage.f_frsize * usage.f_blocks
            free = usage.f_frsize * usage.f_bavail
        except OSError:
            total = free = None
        entries.append(
            {
                "name": "根目录 /",
                "path": str(root),
                "is_dir": True,
                "kind": "drive",
                "size": total,
                "free": free,
                "modified": None,
            }
        )
        return entries

    import ctypes
    import string

    kernel32 = ctypes.windll.kernel32
    bitmask = kernel32.GetLogicalDrives()
    bitlocker_locked = _windows_bitlocker_locked_mounts()
    for index, letter in enumerate(string.ascii_uppercase):
        if not (bitmask & (1 << index)):
            continue
        root = f"{letter}:\\"
        drive_type = int(kernel32.GetDriveTypeW(root))
        if drive_type in (0, 1):
            continue
        label = _windows_volume_label(root)
        type_label = _windows_drive_type_label(drive_type)
        display = f"{label} ({letter}:)" if label else f"{type_label} ({letter}:)"
        locked = _is_drive_bitlocker_locked(root, bitlocker_locked, drive_type)
        total = free = None
        if not locked:
            try:
                usage = shutil.disk_usage(root)
                total = usage.total
                free = usage.free
            except OSError:
                locked = True
        entries.append(
            {
                "name": display,
                "path": root,
                "is_dir": True,
                "kind": "drive",
                "drive_letter": letter,
                "drive_type": drive_type,
                "bitlocker_locked": locked,
                "size": total,
                "free": free,
                "modified": None,
            }
        )
    return entries


def _recycle_bin_shell_entry() -> dict[str, Any]:
    return {
        "name": "回收站",
        "path": RECYCLE_BIN,
        "is_dir": True,
        "kind": "recycle_bin",
        "modified": None,
    }


def _this_pc_entries() -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    if sys.platform == "win32":
        entries.append(_recycle_bin_shell_entry())
    entries.extend(list_drives())
    return entries


def list_recycle_bin_entries() -> list[dict[str, Any]]:
    if sys.platform != "win32":
        return []
    script = (
        "$shell = New-Object -ComObject Shell.Application; "
        "$bin = $shell.Namespace(10); "
        "$items = @($bin.Items()); "
        "$result = foreach ($item in $items) { "
        "[PSCustomObject]@{ "
        "name = [string]$item.Name; "
        "path = [string]$item.Path; "
        "size = [int64]$item.Size; "
        "is_dir = [bool]$item.IsFolder "
        "} }; "
        "$result | ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            text=True,
            timeout=120,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or str(exc)).strip()
        raise HTTPException(500, f"读取回收站失败: {detail}")
    except subprocess.TimeoutExpired:
        raise HTTPException(504, "读取回收站超时")

    raw = (proc.stdout or "").strip()
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise HTTPException(500, "回收站数据解析失败")
    if isinstance(data, dict):
        data = [data]
    if not isinstance(data, list):
        return []

    entries: list[dict[str, Any]] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        name = (item.get("name") or "").strip()
        path = (item.get("path") or "").strip()
        if not name or not path:
            continue
        is_dir = bool(item.get("is_dir"))
        size_raw = item.get("size")
        try:
            size = int(size_raw) if size_raw is not None and not is_dir else None
        except (TypeError, ValueError):
            size = None
        entries.append(
            {
                "name": name,
                "path": path,
                "is_dir": is_dir,
                "kind": "recycle_item",
                "size": size,
                "modified": None,
            }
        )
    entries.sort(key=lambda row: (not row["is_dir"], row["name"].lower()))
    return entries


def _recycle_bin_parent(path_str: str) -> str:
    normalized = path_str.replace("/", "\\").rstrip("\\")
    if not re.search(r"(?i)\\$Recycle\.Bin\\", normalized):
        return RECYCLE_BIN
    match = re.match(r"^([A-Za-z]:\\$Recycle\.Bin\\[^\\]+)(?:\\(.+))?$", normalized, re.I)
    if not match:
        return RECYCLE_BIN
    tail = match.group(2)
    if not tail:
        return RECYCLE_BIN
    tail_parts = [part for part in tail.split("\\") if part]
    if len(tail_parts) <= 1:
        return RECYCLE_BIN
    return str(Path(normalized).parent)


def browse_computer(path: str) -> dict[str, Any]:
    normalized = (path or "").strip()
    if not normalized or normalized == THIS_PC:
        return {
            "path": THIS_PC,
            "parent": None,
            "kind": "this_pc",
            "entries": _this_pc_entries(),
        }

    if normalized == RECYCLE_BIN:
        return {
            "path": RECYCLE_BIN,
            "parent": THIS_PC,
            "kind": "recycle_bin",
            "entries": list_recycle_bin_entries(),
        }

    _assert_drive_accessible(normalized)
    target = request_scope.assert_user_scoped_path(normalized)
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    if not target.is_dir():
        raise HTTPException(400, "路径不是目录")

    path_str = str(target).replace("/", "\\")
    if re.match(r"^[A-Za-z]:\\?$", path_str.rstrip("\\") + "\\"):
        parent = THIS_PC
    elif re.search(r"(?i)\\$Recycle\.Bin\\", path_str):
        parent = _recycle_bin_parent(path_str)
    else:
        parent = str(target.parent) if target.parent != target else None

    try:
        entries = list_directory_entries(target)
    except PermissionError:
        raise HTTPException(403, f"无权限访问: {target}")

    return {
        "path": str(target),
        "parent": parent,
        "kind": "folder",
        "entries": entries,
    }

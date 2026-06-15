"""Software launcher: scan installed apps, save shortcuts, launch (per project)."""

import json
import os
import subprocess
import sys
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

import data_layout

_installed_cache: Optional[list[dict]] = None
_installed_cache_at: float = 0
_CACHE_TTL = 300  # seconds
_pick_dialog_lock = threading.Lock()


def _load_apps(project_id: str) -> list[dict]:
    return data_layout.load_project_apps(project_id)


def _save_apps(project_id: str, apps: list[dict]) -> None:
    data_layout.save_project_apps(project_id, apps)


def list_saved_apps(project_id: str) -> list[dict]:
    return _load_apps(project_id)


def add_app(project_id: str, name: str, path: str, source: str = "manual") -> dict:
    resolved = Path(path)
    if not resolved.exists():
        raise HTTPException(400, f"路径不存在: {path}")
    if not name.strip():
        name = resolved.stem

    apps = _load_apps(project_id)
    norm = str(resolved.resolve()).lower()
    for app in apps:
        if str(Path(app["path"]).resolve()).lower() == norm:
            raise HTTPException(400, "该软件已在列表中")

    entry = {
        "id": str(uuid.uuid4()),
        "name": name.strip(),
        "path": str(resolved.resolve()),
        "source": source,
        "added_at": datetime.now().isoformat(),
    }
    apps.append(entry)
    _save_apps(project_id, apps)
    return entry


def remove_app(project_id: str, app_id: str) -> dict:
    apps = _load_apps(project_id)
    filtered = [a for a in apps if a["id"] != app_id]
    if len(filtered) == len(apps):
        raise HTTPException(404, "软件不存在")
    _save_apps(project_id, filtered)
    return {"ok": True}


def launch_app(project_id: str, app_id: str) -> dict:
    apps = _load_apps(project_id)
    for app in apps:
        if app["id"] == app_id:
            _launch_path(app["path"])
            return {"ok": True, "path": app["path"]}
    raise HTTPException(404, "软件不存在")


def launch_path(path: str) -> dict:
    if not Path(path).exists():
        raise HTTPException(400, f"路径不存在: {path}")
    _launch_path(path)
    return {"ok": True, "path": path}


def _launch_path(path: str) -> None:
    try:
        os.startfile(path)  # type: ignore[attr-defined]
    except AttributeError:
        p = Path(path)
        if p.is_dir():
            subprocess.Popen(["xdg-open", path])
        else:
            subprocess.Popen([path], shell=True)
    except OSError as e:
        raise HTTPException(400, f"无法启动: {e}")


def _scan_start_menu() -> list[dict]:
    items: list[dict] = []
    roots = [
        Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
        Path(os.environ.get("ProgramData", "")) / "Microsoft/Windows/Start Menu/Programs",
    ]
    for root in roots:
        if not root.is_dir():
            continue
        try:
            for lnk in root.rglob("*.lnk"):
                try:
                    items.append({
                        "name": lnk.stem,
                        "path": str(lnk.resolve()),
                        "source": "startmenu",
                    })
                except OSError:
                    continue
        except PermissionError:
            continue
    return items


def _reg_read(key, name: str) -> Optional[str]:
    try:
        import winreg
        val, _ = winreg.QueryValueEx(key, name)
        if isinstance(val, str) and val.strip():
            return val.strip()
    except OSError:
        pass
    return None


def _scan_registry() -> list[dict]:
    if sys.platform != "win32":
        return []
    try:
        import winreg
    except ImportError:
        return []

    items: list[dict] = []
    roots = [
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ]

    for hive, subpath in roots:
        try:
            with winreg.OpenKey(hive, subpath) as root_key:
                count = winreg.QueryInfoKey(root_key)[0]
                for i in range(count):
                    try:
                        subname = winreg.EnumKey(root_key, i)
                        with winreg.OpenKey(root_key, subname) as sub:
                            name = _reg_read(sub, "DisplayName")
                            if not name:
                                continue
                            path = _reg_read(sub, "InstallLocation") or ""
                            icon = _reg_read(sub, "DisplayIcon") or ""
                            if icon:
                                path = icon.split(",")[0].strip('"')
                            if path and Path(path).exists():
                                items.append({
                                    "name": name,
                                    "path": str(Path(path).resolve()),
                                    "source": "registry",
                                })
                    except OSError:
                        continue
        except OSError:
            continue
    return items


def _dedupe_installed(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    result: list[dict] = []
    for item in sorted(items, key=lambda x: x["name"].lower()):
        key = item["name"].lower()
        path_key = str(Path(item["path"]).resolve()).lower() if Path(item["path"]).exists() else item["path"].lower()
        dedupe = f"{key}|{path_key}"
        if dedupe in seen:
            continue
        seen.add(dedupe)
        result.append(item)
    return result


def scan_installed(force: bool = False) -> list[dict]:
    global _installed_cache, _installed_cache_at
    now = datetime.now().timestamp()
    if not force and _installed_cache and (now - _installed_cache_at) < _CACHE_TTL:
        return _installed_cache

    combined = _scan_start_menu() + _scan_registry()
    _installed_cache = _dedupe_installed(combined)
    _installed_cache_at = now
    return _installed_cache


def search_installed(query: str = "", limit: int = 200) -> list[dict]:
    items = scan_installed()
    if not query.strip():
        return items[:limit]
    q = query.strip().lower()
    filtered = [
        item for item in items
        if q in item["name"].lower() or q in item["path"].lower()
    ]
    return filtered[:limit]


def pick_path_dialog(kind: str = "exe") -> dict:
    """Open native file/folder picker via subprocess (Windows tkinter)."""
    if not _pick_dialog_lock.acquire(blocking=False):
        return {"path": None, "cancelled": True}

    try:
        if kind == "folder":
            script = (
                "import tkinter as tk; from tkinter import filedialog; "
                "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
                "p=filedialog.askdirectory(); print(p or '')"
            )
        elif kind == "file":
            script = (
                "import tkinter as tk; from tkinter import filedialog; "
                "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
                "p=filedialog.askopenfilename("
                "filetypes=[('所有文件','*.*')]"
                "); print(p or '')"
            )
        else:
            script = (
                "import tkinter as tk; from tkinter import filedialog; "
                "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
                "p=filedialog.askopenfilename("
                "filetypes=[('可执行文件','*.exe'),('快捷方式','*.lnk'),('所有文件','*.*')]"
                "); print(p or '')"
            )

        try:
            result = subprocess.run(
                [sys.executable, "-c", script],
                capture_output=True,
                text=True,
                timeout=120,
                encoding="utf-8",
                errors="replace",
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(408, "选择对话框超时")
        except Exception as e:
            raise HTTPException(500, f"无法打开选择对话框: {e}")

        if result.returncode != 0 and result.stderr:
            raise HTTPException(500, result.stderr.strip())

        path = result.stdout.strip()
        if not path:
            return {"path": None, "cancelled": True}

        if not Path(path).exists():
            raise HTTPException(400, f"路径不存在: {path}")

        return {"path": path, "cancelled": False}
    finally:
        _pick_dialog_lock.release()

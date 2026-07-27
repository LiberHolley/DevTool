"""Open paths in Cursor desktop app."""

import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

from fastapi import HTTPException


def _find_cursor_binary() -> Optional[str]:
    found = shutil.which("cursor")
    if found:
        return found
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA", "")
        candidates = [
            Path(local) / "Programs" / "cursor" / "Cursor.exe",
            Path(local) / "Programs" / "Cursor" / "Cursor.exe",
        ]
        for candidate in candidates:
            if candidate.is_file():
                return str(candidate)
    return None


def open_in_cursor(path: str) -> dict:
    target = Path(path).resolve()
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")

    cursor_bin = _find_cursor_binary()
    if not cursor_bin:
        raise HTTPException(
            400,
            "未找到 Cursor。请安装 Cursor 并确保 cursor 命令可用，或安装到默认路径。",
        )

    try:
        subprocess.Popen([cursor_bin, str(target)])
    except OSError as e:
        raise HTTPException(400, f"无法打开 Cursor: {e}")

    return {"ok": True, "path": str(target), "binary": cursor_bin}

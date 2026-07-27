"""Windows subprocess helpers — hide console flashes for helper tools."""

from __future__ import annotations

import subprocess
import sys
from typing import Any, Sequence, Union

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

Cmd = Union[str, Sequence[Any]]


def no_window_kwargs() -> dict[str, Any]:
    """Kwargs to pass into subprocess.run / Popen on Windows."""
    if sys.platform == "win32":
        return {"creationflags": CREATE_NO_WINDOW}
    return {}


def _with_hidden_powershell(cmd: Cmd) -> Cmd:
    """Insert -WindowStyle Hidden after powershell exe when missing."""
    if sys.platform != "win32" or isinstance(cmd, str):
        return cmd
    if not cmd:
        return cmd
    exe = str(cmd[0]).lower()
    if not exe.endswith("powershell.exe") and exe not in ("powershell", "pwsh", "pwsh.exe"):
        return cmd
    lowered = [str(a).lower() for a in cmd]
    if "-windowstyle" in lowered:
        return cmd
    return [cmd[0], "-WindowStyle", "Hidden", *list(cmd[1:])]


def run(cmd: Cmd, *, ui: bool = False, **kwargs):
    """subprocess.run with CREATE_NO_WINDOW on Windows (unless caller overrides).

    Pass ui=True for native file/folder dialogs: skip -WindowStyle Hidden so
    WinForms / IFileDialog can actually appear above the WebView host.
    """
    if not ui:
        cmd = _with_hidden_powershell(cmd)
    if sys.platform == "win32" and "creationflags" not in kwargs:
        kwargs = {**kwargs, "creationflags": CREATE_NO_WINDOW}
    return subprocess.run(cmd, **kwargs)


def popen(cmd: Cmd, *, ui: bool = False, **kwargs):
    """subprocess.Popen with CREATE_NO_WINDOW on Windows (unless caller overrides)."""
    if not ui:
        cmd = _with_hidden_powershell(cmd)
    if sys.platform == "win32" and "creationflags" not in kwargs:
        kwargs = {**kwargs, "creationflags": CREATE_NO_WINDOW}
    return subprocess.Popen(cmd, **kwargs)

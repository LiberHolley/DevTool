"""Run one-shot shell commands (terminal forwarding), with a sensible shell per OS."""

import os
import shutil
import subprocess

import win_process
import sys
from typing import Any, Optional


def _windows_powershell() -> Optional[str]:
    for name in ("pwsh", "pwsh.exe", "powershell", "powershell.exe"):
        path = shutil.which(name)
        if path:
            return path
    system_root = os.environ.get("SystemRoot", "C:\\Windows")
    fallback = os.path.join(
        system_root,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
    )
    return fallback if os.path.isfile(fallback) else None


def describe_shell() -> str:
    if sys.platform == "win32":
        exe = _windows_powershell()
        if exe:
            base = os.path.basename(exe).lower()
            if base.startswith("pwsh"):
                return "PowerShell 7+"
            return "Windows PowerShell"
        return "cmd.exe"
    return "sh"


def run_shell_command(
    command: str,
    cwd: str,
    timeout: int,
) -> dict[str, Any]:
    if sys.platform == "win32":
        ps = _windows_powershell()
        if ps:
            result = win_process.run(
                [
                    ps,
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    command,
                ],
                cwd=cwd,
                capture_output=True,
                text=True,
                timeout=timeout,
                encoding="utf-8",
                errors="replace",
            )
            return {
                "stdout": result.stdout,
                "stderr": result.stderr,
                "exit_code": result.returncode,
                "shell": describe_shell(),
            }

    result = win_process.run(
        command,
        shell=True,
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=timeout,
        encoding="utf-8",
        errors="replace",
    )
    return {
        "stdout": result.stdout,
        "stderr": result.stderr,
        "exit_code": result.returncode,
        "shell": describe_shell(),
    }

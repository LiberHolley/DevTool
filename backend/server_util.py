"""Server startup helpers: release port from previous DevTool instances."""

import os
import re
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
MAIN_MARKER = str((ROOT_DIR / "backend" / "main.py").resolve()).lower()


def _port_is_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex((host, port)) == 0


def _pids_on_port(port: int) -> list[int]:
    pids: list[int] = []
    if sys.platform == "win32":
        result = subprocess.run(
            ["netstat", "-ano"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        pattern = re.compile(r":%d\s" % port)
        for line in result.stdout.splitlines():
            if "LISTENING" not in line.upper():
                continue
            if not pattern.search(line):
                continue
            parts = line.split()
            if parts:
                try:
                    pids.append(int(parts[-1]))
                except ValueError:
                    continue
    else:
        try:
            result = subprocess.run(
                ["lsof", "-ti", f":{port}"],
                capture_output=True,
                text=True,
            )
            for part in result.stdout.split():
                try:
                    pids.append(int(part))
                except ValueError:
                    continue
        except FileNotFoundError:
            pass
    return list({p for p in pids if p != os.getpid()})


def _command_line(pid: int) -> str:
    if sys.platform == "win32":
        result = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                f"(Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}').CommandLine",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        return (result.stdout or "").strip()
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            return f.read().replace(b"\x00", b" ").decode("utf-8", errors="replace")
    except OSError:
        return ""


def _is_devtool_process(pid: int) -> bool:
    cmd = _command_line(pid).lower()
    if not cmd:
        return False
    markers = [
        MAIN_MARKER,
        "backend\\main.py",
        "backend/main.py",
        str(ROOT_DIR.resolve()).lower(),
    ]
    return any(m in cmd for m in markers) and "main.py" in cmd


def _kill_pid(pid: int) -> bool:
    """Stop a single process only — do not use /T so user-launched apps stay open."""
    try:
        if sys.platform == "win32":
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/F"],
                capture_output=True,
                check=False,
            )
        else:
            os.kill(pid, 9)
        return True
    except OSError:
        return False


def stop_previous_devtool_on_port(port: int, host: str = "127.0.0.1") -> list[int]:
    """Stop DevTool processes listening on port. Returns stopped PIDs."""
    stopped: list[int] = []
    for pid in _pids_on_port(port):
        if not _is_devtool_process(pid):
            continue
        if _kill_pid(pid):
            stopped.append(pid)

    if stopped:
        for _ in range(25):
            if not _port_is_open(host, port):
                break
            time.sleep(0.2)

    return stopped


def ensure_port_for_devtool(port: int, host: str = "127.0.0.1") -> list[int]:
    if not _port_is_open(host, port):
        return []
    stopped = stop_previous_devtool_on_port(port, host)
    if _port_is_open(host, port):
        raise RuntimeError(
            f"端口 {port} 仍被占用，且非 DevTool 进程。请手动释放后重试。"
        )
    return stopped

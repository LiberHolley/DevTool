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
CENTER_MAIN_MARKER = str((ROOT_DIR / "center_server" / "main.py").resolve()).lower()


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


def _is_center_server_process(pid: int) -> bool:
    cmd = _command_line(pid).lower()
    if not cmd:
        return False
    if "center_server\\main.py" in cmd or "center_server/main.py" in cmd:
        return True
    markers = [
        CENTER_MAIN_MARKER,
        "center_server\\main.py",
        "center_server/main.py",
    ]
    return any(m in cmd for m in markers) and "main.py" in cmd


def _stop_previous_on_port(
    port: int,
    owner_check,
    host: str = "127.0.0.1",
) -> list[int]:
    stopped: list[int] = []
    for pid in _pids_on_port(port):
        if not owner_check(pid):
            continue
        if _kill_pid(pid):
            stopped.append(pid)

    if stopped:
        for _ in range(25):
            if not _port_is_open(host, port):
                break
            time.sleep(0.2)

    return stopped


def _port_holder_summary(port: int, *, max_items: int = 3) -> str:
    pids = _pids_on_port(port)
    if not pids:
        return ""
    parts: list[str] = []
    for pid in pids[:max_items]:
        cmd = _command_line(pid).replace("\r", " ").replace("\n", " ").strip()
        if len(cmd) > 160:
            cmd = cmd[:157] + "..."
        parts.append(f"PID {pid}" + (f": {cmd}" if cmd else ""))
    extra = len(pids) - max_items
    if extra > 0:
        parts.append(f"... 另有 {extra} 个进程")
    return "占用进程 — " + "; ".join(parts)


def _ensure_port(port: int, owner_check, service_name: str, host: str = "127.0.0.1") -> list[int]:
    if not _port_is_open(host, port):
        return []
    stopped = _stop_previous_on_port(port, owner_check, host)
    if _port_is_open(host, port):
        detail = _port_holder_summary(port)
        raise RuntimeError(
            f"端口 {port} 仍被占用，且非 {service_name} 进程。请手动释放后重试。"
            + (f"\n{detail}" if detail else "")
        )
    return stopped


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
    return _stop_previous_on_port(port, _is_devtool_process, host)


def ensure_port_for_devtool(port: int, host: str = "127.0.0.1") -> list[int]:
    return _ensure_port(port, _is_devtool_process, "DevTool", host)


def stop_previous_center_on_port(port: int, host: str = "127.0.0.1") -> list[int]:
    """Stop center server processes listening on port. Returns stopped PIDs."""
    return _stop_previous_on_port(port, _is_center_server_process, host)


def ensure_port_for_center_server(port: int, host: str = "127.0.0.1") -> list[int]:
    return _ensure_port(port, _is_center_server_process, "中心服务器", host)

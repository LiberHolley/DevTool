"""Manage OpenVSCode Server subprocess (bundled under DevTool install dir)."""

from __future__ import annotations

import atexit
import json
import os
import shlex
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional

from central_config import ROOT_DIR
from data_paths import DATA_DIR
from server_util import _command_line, _kill_pid, _pids_on_port

DEFAULT_PORT = 55667
ENV_PORT = "DEVTOOL_VSCODE_PORT"
ENV_BIN = "DEVTOOL_OPENVSCODE_BIN"
ENV_DIR = "DEVTOOL_OPENVSCODE_DIR"
OPENVSCODE_VERSION = "1.96.4"
DOWNLOAD_RELEASES_URL = "https://github.com/gitpod-io/openvscode-server/releases"
DOWNLOAD_LINUX_X64_URL = (
    "https://github.com/gitpod-io/openvscode-server/releases/download/"
    f"openvscode-server-v{OPENVSCODE_VERSION}/"
    f"openvscode-server-v{OPENVSCODE_VERSION}-linux-x64.tar.gz"
)
STARTUP_TIMEOUT_SEC = 60
POLL_INTERVAL_SEC = 0.5

_process: Optional[subprocess.Popen] = None
_managed_by_us = False


def bundled_root() -> Path:
    return ROOT_DIR / "vscode"


def expected_binary_path() -> Path:
    return bundled_root() / "bin" / "openvscode-server"


def bundle_info() -> dict[str, Any]:
    return {
        "bundled_dir": str(bundled_root()),
        "expected_binary": str(expected_binary_path()),
        "download_page": DOWNLOAD_RELEASES_URL,
        "download_linux_x64": DOWNLOAD_LINUX_X64_URL,
        "recommended_version": OPENVSCODE_VERSION,
        "requires_wsl_on_windows": sys.platform == "win32",
    }


def _port() -> int:
    raw = os.environ.get(ENV_PORT, str(DEFAULT_PORT)).strip()
    try:
        value = int(raw)
    except ValueError:
        return DEFAULT_PORT
    return value if 1 <= value <= 65535 else DEFAULT_PORT


def _candidate_binaries() -> list[Path]:
    names = ("openvscode-server", "openvscode-server.cmd")
    candidates: list[Path] = []

    env_bin = os.environ.get(ENV_BIN, "").strip()
    if env_bin:
        candidates.append(Path(env_bin))

    env_dir = os.environ.get(ENV_DIR, "").strip()
    if env_dir:
        base = Path(env_dir)
        for name in names:
            candidates.append(base / "bin" / name)
            candidates.append(base / name)

    base = bundled_root()
    for name in names:
        candidates.append(base / "bin" / name)
        candidates.append(base / name)

    seen: set[str] = set()
    unique: list[Path] = []
    for path in candidates:
        key = str(path.resolve()) if path.exists() else str(path)
        if key in seen:
            continue
        seen.add(key)
        unique.append(path)
    return unique


def resolve_binary() -> Optional[Path]:
    for path in _candidate_binaries():
        if path.is_file():
            return path.resolve()
    return None


def _uses_wsl() -> bool:
    return sys.platform == "win32" and resolve_binary() is not None


def missing_binary_message() -> str:
    root = bundled_root()
    expected = expected_binary_path()
    if sys.platform == "win32":
        return (
            f"未找到内置 OpenVSCode Server。请下载 Linux x64 版 tar.gz 并解压到 {root}，"
            f"确保存在 {expected}。Windows 需已安装 WSL。"
        )
    return (
        f"未找到内置 OpenVSCode Server。请下载 Linux 版 tar.gz 并解压到 {root}，"
        f"确保存在 {expected}"
    )


def _wsl_available() -> bool:
    if sys.platform != "win32":
        return True
    try:
        result = subprocess.run(
            ["wsl", "-e", "true"],
            capture_output=True,
            timeout=20,
            creationflags=_creationflags(),
        )
        return result.returncode == 0
    except OSError:
        return False


def _win_to_wsl_path(win_path: str | Path) -> str:
    """Convert Windows path to WSL path. Must use forward slashes — backslashes break wslpath (e.g. \\v in vscode)."""
    resolved = Path(win_path).resolve()
    posix = resolved.as_posix()

    try:
        result = subprocess.run(
            ["wsl", "wslpath", "-a", posix],
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=_creationflags(),
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except OSError:
        pass

    if len(posix) >= 2 and posix[1] == ":":
        drive = posix[0].lower()
        rest = posix[2:].lstrip("/")
        return f"/mnt/{drive}/{rest}" if rest else f"/mnt/{drive}"
    return posix


def _path_for_server(path: Path) -> str:
    if _uses_wsl():
        return _win_to_wsl_path(path)
    return str(path.resolve())


def _server_responding(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2) as resp:
            return resp.status in (200, 302, 401, 403)
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def _creationflags() -> int:
    if sys.platform == "win32":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return 0


def _server_data_root() -> Path:
    root = DATA_DIR / "openvscode-server"
    root.mkdir(parents=True, exist_ok=True)
    return root


def user_settings_path() -> Path:
    return _server_data_root() / "user-data" / "User" / "settings.json"


def _management_marker_path() -> Path:
    return _server_data_root() / "user-data" / ".devtool-managed.json"


def _write_management_marker(port: int) -> None:
    user_data = _server_data_root() / "user-data"
    user_data.mkdir(parents=True, exist_ok=True)
    payload = {
        "port": port,
        "user_data_dir": str(user_data.resolve()),
        "settings_path": str(user_settings_path().resolve()),
        "started_at": time.time(),
    }
    _management_marker_path().write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _clear_management_marker() -> None:
    path = _management_marker_path()
    if path.is_file():
        path.unlink(missing_ok=True)


def _is_devtool_managed_server(port: int) -> bool:
    if not _server_responding(port):
        return False
    marker = _management_marker_path()
    if not marker.is_file():
        return False
    try:
        with open(marker, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError):
        return False
    if not isinstance(data, dict) or data.get("port") != port:
        return False
    expected_user_data = str((_server_data_root() / "user-data").resolve())
    return data.get("user_data_dir") == expected_user_data


def _release_vscode_port(port: int) -> None:
    global _process, _managed_by_us

    if _process and _process.poll() is None:
        try:
            _process.terminate()
            _process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            _process.kill()
        except OSError:
            pass
        _process = None
        _managed_by_us = False

    if _uses_wsl():
        script = (
            f"pkill -f 'openvscode-server.*--port.*{port}' 2>/dev/null || true; "
            f"pkill -f 'openvscode-server.* {port}' 2>/dev/null || true; "
            f"fuser -k {port}/tcp 2>/dev/null || true"
        )
        try:
            subprocess.run(
                ["wsl", "--", "bash", "-lc", script],
                capture_output=True,
                timeout=20,
                creationflags=_creationflags(),
            )
        except OSError:
            pass

    for pid in _pids_on_port(port):
        cmd = _command_line(pid).lower()
        if "openvscode-server" in cmd or "openvscode_server" in cmd:
            _kill_pid(pid)

    for _ in range(30):
        if not _server_responding(port):
            break
        time.sleep(0.2)


def build_workspace_url(workspace: Optional[str] = None, *, port: Optional[int] = None) -> str:
    from urllib.parse import quote

    base = f"http://127.0.0.1:{port or _port()}/"
    if not workspace:
        return base
    folder_path = Path(workspace).resolve()
    if _uses_wsl():
        folder = _win_to_wsl_path(folder_path)
    else:
        folder = folder_path.as_posix()
    return f"{base}?folder={quote(folder, safe='')}"


def _server_argv(port: int) -> list[str]:
    data_root = _server_data_root()
    user_data = data_root / "user-data"
    extensions = data_root / "extensions"
    user_data.mkdir(parents=True, exist_ok=True)
    extensions.mkdir(parents=True, exist_ok=True)

    return [
        "./bin/openvscode-server",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "--without-connection-token",
        "--accept-server-license-terms",
        "--server-data-dir",
        _path_for_server(data_root / "server-data"),
        "--user-data-dir",
        _path_for_server(user_data),
        "--extensions-dir",
        _path_for_server(extensions),
    ]


def _launch_server(port: int) -> subprocess.Popen:
    if _uses_wsl():
        if not _wsl_available():
            raise OSError(
                "Windows 上运行 OpenVSCode Server 需要 WSL。"
                "请在「启用或关闭 Windows 功能」中开启 WSL，并安装 Ubuntu 等发行版。"
            )
        wsl_root = _win_to_wsl_path(bundled_root())
        argv = _server_argv(port)
        script = f"cd {shlex.quote(wsl_root)} && exec {' '.join(shlex.quote(a) for a in argv)}"
        return subprocess.Popen(
            ["wsl", "--", "bash", "-lc", script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=_creationflags(),
        )

    binary = resolve_binary()
    if not binary:
        raise OSError("OpenVSCode Server 未安装")
    argv = _server_argv(port)
    argv[0] = str(binary)
    return subprocess.Popen(
        argv,
        cwd=str(binary.parent.parent),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=_creationflags(),
    )


def _wait_for_server(port: int) -> bool:
    deadline = time.monotonic() + STARTUP_TIMEOUT_SEC
    while time.monotonic() < deadline:
        if _process and _process.poll() is not None:
            return False
        if _server_responding(port):
            return True
        time.sleep(POLL_INTERVAL_SEC)
    return _server_responding(port)


def _status_payload(
    *,
    ok: bool,
    running: bool,
    port: int,
    url: str,
    workspace: Optional[str],
    message: str,
    binary: Optional[Path] = None,
    foreign_server: bool = False,
) -> dict[str, Any]:
    info = bundle_info()
    resolved = resolve_binary()
    our_process_alive = _process is not None and _process.poll() is None
    managed = (_managed_by_us and our_process_alive) or _is_devtool_managed_server(port)
    return {
        "ok": ok,
        "running": running,
        "binary_found": resolved is not None,
        "wsl_required": info.get("requires_wsl_on_windows", False),
        "wsl_available": _wsl_available() if sys.platform == "win32" else True,
        "managed": managed,
        "foreign_server": foreign_server,
        "settings_path": str(user_settings_path()),
        "user_data_dir": str((_server_data_root() / "user-data").resolve()),
        "binary": str(binary or resolved) if (binary or resolved) else None,
        "port": port,
        "url": url,
        "workspace": workspace,
        "message": message,
        **info,
    }


def _running_status(
    *,
    port: int,
    url: str,
    workspace: Optional[str],
    binary: Optional[Path],
) -> dict[str, Any]:
    global _managed_by_us
    our_process_alive = _process is not None and _process.poll() is None
    if our_process_alive and _managed_by_us:
        return _status_payload(
            ok=True,
            running=True,
            port=port,
            url=url,
            workspace=workspace,
            message="VS Code 服务已运行",
            binary=binary,
        )
    if _is_devtool_managed_server(port):
        _managed_by_us = True
        return _status_payload(
            ok=True,
            running=True,
            port=port,
            url=url,
            workspace=workspace,
            message="VS Code 服务已运行（DevTool 数据目录）",
            binary=binary,
        )
    return _status_payload(
        ok=True,
        running=True,
        port=port,
        url=url,
        workspace=workspace,
        message="检测到非 DevTool 管理的 VS Code 服务（设置不同步）",
        binary=binary,
        foreign_server=True,
    )


def ensure_started(workspace: Optional[str] = None) -> dict[str, Any]:
    global _process, _managed_by_us

    try:
        import vscode_extensions

        vscode_extensions.ensure_bundled_extensions()
    except OSError:
        pass

    port = _port()
    url = build_workspace_url(workspace, port=port)
    binary = resolve_binary()
    if not binary:
        return _status_payload(
            ok=False,
            running=False,
            port=port,
            url=url,
            workspace=workspace,
            message=missing_binary_message(),
        )

    if sys.platform == "win32" and not _wsl_available():
        return _status_payload(
            ok=False,
            running=False,
            port=port,
            url=url,
            workspace=workspace,
            message=(
                "已找到 OpenVSCode Server，但 WSL 未就绪。"
                "请安装 WSL（wsl --install）后重试。"
            ),
            binary=binary,
        )

    if _process and _process.poll() is None and _server_responding(port):
        return _running_status(
            port=port,
            url=url,
            workspace=workspace,
            binary=binary,
        )

    if _server_responding(port):
        if _is_devtool_managed_server(port):
            _managed_by_us = True
            return _running_status(
                port=port,
                url=url,
                workspace=workspace,
                binary=binary,
            )
        _release_vscode_port(port)
        if _server_responding(port):
            return _status_payload(
                ok=False,
                running=True,
                port=port,
                url=url,
                workspace=workspace,
                message=(
                    f"端口 {port} 被其他 VS Code 服务占用，无法切换为 DevTool 数据目录。"
                    "请手动结束占用进程后重试。"
                ),
                binary=binary,
                foreign_server=True,
            )

    try:
        _process = _launch_server(port)
        _managed_by_us = True
    except OSError as exc:
        _process = None
        _managed_by_us = False
        return _status_payload(
            ok=False,
            running=False,
            port=port,
            url=url,
            workspace=workspace,
            message=str(exc),
            binary=binary,
        )

    if not _wait_for_server(port):
        code = _process.poll() if _process else None
        _process = None
        _managed_by_us = False
        return _status_payload(
            ok=False,
            running=False,
            port=port,
            url=url,
            workspace=workspace,
            message=f"VS Code 服务启动超时或异常退出（exit={code}）",
            binary=binary,
        )

    _write_management_marker(port)
    return _status_payload(
        ok=True,
        running=True,
        port=port,
        url=url,
        workspace=workspace,
        message="VS Code 服务已启动",
        binary=binary,
    )


def get_status(
    *,
    workspace: Optional[str] = None,
    ensure: bool = False,
    auto_start: bool = True,
) -> dict[str, Any]:
    try:
        import vscode_extensions

        vscode_extensions.ensure_bundled_extensions()
    except OSError:
        pass

    port = _port()
    url = build_workspace_url(workspace, port=port)
    binary = resolve_binary()

    if _server_responding(port):
        status = _running_status(
            port=port,
            url=url,
            workspace=workspace,
            binary=binary,
        )
        if status.get("foreign_server") and (ensure or auto_start):
            return ensure_started(workspace)
        return status

    if ensure or auto_start:
        return ensure_started(workspace)

    if not binary:
        return _status_payload(
            ok=False,
            running=False,
            port=port,
            url=url,
            workspace=workspace,
            message=missing_binary_message(),
        )

    return _status_payload(
        ok=True,
        running=False,
        port=port,
        url=url,
        workspace=workspace,
        message="VS Code 服务未运行",
        binary=binary,
    )


def stop() -> dict[str, Any]:
    global _process, _managed_by_us

    port = _port()
    _release_vscode_port(port)
    _clear_management_marker()

    return {
        "ok": True,
        "running": _server_responding(port),
        "message": "已停止 DevTool 管理的 VS Code 服务",
    }


def _cleanup() -> None:
    if _managed_by_us:
        stop()


atexit.register(_cleanup)

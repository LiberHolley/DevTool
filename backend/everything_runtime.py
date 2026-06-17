"""Install, start, and instance selection for Everything on the DevTool host."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

EXPECTED_VERSION = "1.4.1.1032"
INSTANCE_NAME = "DevTool"
ENV_INSTANCE = "DEVTOOL_EVERYTHING_INSTANCE"
ENV_SETUP_PATH = "DEVTOOL_EVERYTHING_SETUP_PATH"

EVERYTHING_WM_IPC = 0x0400
IPC_GET_MAJOR = 0
IPC_GET_MINOR = 1
IPC_GET_REVISION = 2
IPC_GET_BUILD = 3

_VENDOR_DIR = Path(__file__).resolve().parent / "vendor"
_DEFAULT_SETUP = Path(r"e:\System\Downloads\Everything-1.4.1.1032.x64-Setup.exe")
_INSTALL_WAIT_SEC = 180
_START_WAIT_SEC = 45
_POLL_INTERVAL_SEC = 0.5


@dataclass
class EnsureResult:
    ok: bool
    message: str
    active_instance: Optional[str] = None  # None/default | DevTool
    expected_version: str = EXPECTED_VERSION
    running_version: Optional[str] = None
    system_version: Optional[str] = None
    version_conflict: bool = False
    installed_path: Optional[str] = None
    action: Optional[str] = None  # none | used_default | started_default | installed | started_instance | used_instance

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "message": self.message,
            "active_instance": self.active_instance,
            "expected_version": self.expected_version,
            "running_version": self.running_version,
            "system_version": self.system_version,
            "version_conflict": self.version_conflict,
            "installed_path": self.installed_path,
            "action": self.action,
        }


def _win32() -> Any:
    if sys.platform != "win32":
        raise OSError("Everything runtime requires Windows")
    import ctypes

    return ctypes.windll.user32  # type: ignore[attr-defined]


def ipc_window_class(instance: Optional[str]) -> str:
    if instance:
        return f"EVERYTHING_TASKBAR_NOTIFICATION_({instance})"
    return "EVERYTHING_TASKBAR_NOTIFICATION"


def find_ipc_hwnd(instance: Optional[str] = None) -> int:
    user32 = _win32()
    return int(user32.FindWindowW(ipc_window_class(instance), None))


def read_ipc_version(hwnd: int) -> Optional[str]:
    if not hwnd:
        return None
    user32 = _win32()
    parts = [
        int(user32.SendMessageW(hwnd, EVERYTHING_WM_IPC, cmd, 0))
        for cmd in (IPC_GET_MAJOR, IPC_GET_MINOR, IPC_GET_REVISION, IPC_GET_BUILD)
    ]
    if parts[0] <= 0 and parts[1] <= 0:
        return None
    return ".".join(str(p) for p in parts)


def normalize_version(version: Optional[str]) -> Optional[str]:
    if not version:
        return None
    return version.strip().lstrip("vV")


def versions_match(a: Optional[str], b: Optional[str]) -> bool:
    na = normalize_version(a)
    nb = normalize_version(b)
    return bool(na and nb and na == nb)


def get_setup_candidates() -> list[Path]:
    env = (os.environ.get(ENV_SETUP_PATH) or "").strip()
    if env:
        yield Path(env)
    yield _VENDOR_DIR / "everything" / "Everything-1.4.1.1032.x64-Setup.exe"
    yield _DEFAULT_SETUP


def find_setup_exe() -> Optional[Path]:
    for candidate in get_setup_candidates():
        if candidate.is_file():
            return candidate
    return None


def get_install_dir() -> Path:
    pf = os.environ.get("ProgramFiles") or r"C:\Program Files"
    return Path(pf) / "Everything"


def find_installed_exe() -> Optional[Path]:
    exe = get_install_dir() / "Everything.exe"
    if exe.is_file():
        return exe
    pf86 = os.environ.get("ProgramFiles(x86)")
    if pf86:
        alt = Path(pf86) / "Everything" / "Everything.exe"
        if alt.is_file():
            return alt
    return None


def read_exe_version(exe: Path) -> Optional[str]:
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        size = ctypes.windll.version.GetFileVersionInfoSizeW(str(exe), None)
        if not size:
            return None
        buf = ctypes.create_string_buffer(size)
        if not ctypes.windll.version.GetFileVersionInfoW(str(exe), 0, size, buf):
            return None
        ptr = ctypes.c_void_p()
        length = wintypes.UINT()
        if not ctypes.windll.version.VerQueryValueW(
            buf, "\\", ctypes.byref(ptr), ctypes.byref(length)
        ):
            return None
        class VS_FIXEDFILEINFO(ctypes.Structure):
            _fields_ = [
                ("dwSignature", wintypes.DWORD),
                ("dwStrucVersion", wintypes.DWORD),
                ("dwFileVersionMS", wintypes.DWORD),
                ("dwFileVersionLS", wintypes.DWORD),
                ("dwProductVersionMS", wintypes.DWORD),
                ("dwProductVersionLS", wintypes.DWORD),
                ("dwFileFlagsMask", wintypes.DWORD),
                ("dwFileFlags", wintypes.DWORD),
                ("dwFileOS", wintypes.DWORD),
                ("dwFileType", wintypes.DWORD),
                ("dwFileSubtype", wintypes.DWORD),
                ("dwFileDateMS", wintypes.DWORD),
                ("dwFileDateLS", wintypes.DWORD),
            ]

        info = ctypes.cast(ptr, ctypes.POINTER(VS_FIXEDFILEINFO)).contents
        return (
            f"{info.dwProductVersionMS >> 16}."
            f"{info.dwProductVersionMS & 0xFFFF}."
            f"{info.dwProductVersionLS >> 16}."
            f"{info.dwProductVersionLS & 0xFFFF}"
        )
    except OSError:
        return None


def _creationflags() -> int:
    if sys.platform != "win32":
        return 0
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _detached_start(cmd: list[str]) -> None:
    flags = _creationflags()
    if sys.platform == "win32":
        flags |= getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
    subprocess.Popen(cmd, creationflags=flags, close_fds=True)


def install_everything(setup: Path) -> None:
    proc = subprocess.run(
        [str(setup), "/S"],
        capture_output=True,
        timeout=_INSTALL_WAIT_SEC,
        creationflags=_creationflags(),
    )
    if proc.returncode not in (0, None):
        err = (proc.stderr or proc.stdout or b"").decode("utf-8", errors="replace").strip()
        raise RuntimeError(err or f"安装程序退出码 {proc.returncode}")


def start_everything(exe: Path, *, instance: Optional[str] = None) -> None:
    args = [str(exe), "-startup"]
    if instance:
        args[1:1] = ["-instance", instance]
    _detached_start(args)


def wait_for_ipc(instance: Optional[str], timeout_sec: float = _START_WAIT_SEC) -> bool:
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if find_ipc_hwnd(instance):
            return True
        time.sleep(_POLL_INTERVAL_SEC)
    return False


def apply_instance_env(instance: Optional[str]) -> None:
    if instance:
        os.environ[ENV_INSTANCE] = instance
    else:
        os.environ.pop(ENV_INSTANCE, None)


def get_active_instance_env() -> Optional[str]:
    value = (os.environ.get(ENV_INSTANCE) or "").strip()
    return value or None


def detect_runtime_state() -> dict[str, Any]:
    default_hwnd = find_ipc_hwnd(None)
    instance_hwnd = find_ipc_hwnd(INSTANCE_NAME)
    installed = find_installed_exe()
    return {
        "default_running": bool(default_hwnd),
        "instance_running": bool(instance_hwnd),
        "default_version": read_ipc_version(default_hwnd),
        "instance_version": read_ipc_version(instance_hwnd),
        "installed_path": str(installed) if installed else None,
        "installed_version": read_exe_version(installed) if installed else None,
        "setup_path": str(find_setup_exe()) if find_setup_exe() else None,
    }


def start_if_not_running() -> EnsureResult:
    """Start Everything when installed but not running. Does not install."""
    if sys.platform != "win32":
        return EnsureResult(False, "Everything 仅支持 Windows 服务器")

    state = detect_runtime_state()
    installed = find_installed_exe()

    default_ver = state["default_version"]
    default_running = state["default_running"]
    instance_running = state["instance_running"]
    version_conflict = bool(
        default_running and default_ver and not versions_match(default_ver, EXPECTED_VERSION)
    )

    if default_running and versions_match(default_ver, EXPECTED_VERSION):
        apply_instance_env(None)
        return EnsureResult(
            True,
            f"已连接系统 Everything {default_ver}",
            active_instance="default",
            running_version=default_ver,
            system_version=default_ver,
            version_conflict=False,
            installed_path=state["installed_path"],
            action="used_default",
        )

    if instance_running and versions_match(state["instance_version"], EXPECTED_VERSION):
        apply_instance_env(INSTANCE_NAME)
        msg = f"已连接 DevTool 实例 Everything {state['instance_version']}"
        if version_conflict:
            msg = (
                f"检测到系统 Everything {default_ver} 与项目要求 {EXPECTED_VERSION} 不一致，"
                f"已使用独立实例 DevTool（{state['instance_version']}）"
            )
        return EnsureResult(
            True,
            msg,
            active_instance=INSTANCE_NAME,
            running_version=state["instance_version"],
            system_version=default_ver,
            version_conflict=version_conflict,
            installed_path=state["installed_path"],
            action="used_instance",
        )

    if not installed:
        return EnsureResult(
            False,
            "未安装 Everything",
            system_version=default_ver,
            version_conflict=version_conflict,
            action="not_installed",
        )

    target_instance: Optional[str] = INSTANCE_NAME if version_conflict else None

    if wait_for_ipc(target_instance, timeout_sec=0.1):
        apply_instance_env(target_instance)
        hwnd = find_ipc_hwnd(target_instance)
        running_ver = read_ipc_version(hwnd)
        return EnsureResult(
            True,
            f"已连接 Everything {running_ver or EXPECTED_VERSION}",
            active_instance=target_instance or "default",
            running_version=running_ver,
            system_version=default_ver,
            version_conflict=version_conflict,
            installed_path=str(installed),
            action="used_instance" if target_instance else "used_default",
        )

    try:
        start_everything(installed, instance=target_instance)
    except OSError as e:
        return EnsureResult(
            False,
            f"无法启动 Everything：{e}",
            version_conflict=version_conflict,
            installed_path=str(installed),
        )

    if not wait_for_ipc(target_instance):
        label = target_instance or "default"
        return EnsureResult(
            False,
            f"Everything（{label}）启动超时，请检查服务或手动启动",
            version_conflict=version_conflict,
            installed_path=str(installed),
        )

    apply_instance_env(target_instance)
    hwnd = find_ipc_hwnd(target_instance)
    running_ver = read_ipc_version(hwnd)
    if target_instance:
        msg = f"已自动启动 DevTool 实例 Everything {running_ver or EXPECTED_VERSION}"
        if version_conflict:
            msg = (
                f"系统 Everything {default_ver} 版本不一致，已自动启动独立实例 DevTool"
                f"（{running_ver or EXPECTED_VERSION}）"
            )
    else:
        msg = f"已自动启动 Everything {running_ver or EXPECTED_VERSION}"

    return EnsureResult(
        True,
        msg,
        active_instance=target_instance or "default",
        running_version=running_ver,
        system_version=default_ver,
        version_conflict=version_conflict,
        installed_path=str(installed),
        action="started_instance" if target_instance else "started_default",
    )


def ensure_everything_ready() -> EnsureResult:
    if sys.platform != "win32":
        return EnsureResult(False, "Everything 仅支持 Windows 服务器")

    started = start_if_not_running()
    if started.ok or started.action != "not_installed":
        return started

    state = detect_runtime_state()
    installed = find_installed_exe()
    setup = find_setup_exe()

    default_ver = state["default_version"]
    version_conflict = bool(
        state["default_running"]
        and state["default_version"]
        and not versions_match(state["default_version"], EXPECTED_VERSION)
    )
    target_instance: Optional[str] = INSTANCE_NAME if version_conflict else None

    if not setup:
        return EnsureResult(
            False,
            f"未找到 Everything {EXPECTED_VERSION} 安装包，请设置 {ENV_SETUP_PATH}",
            system_version=default_ver,
            version_conflict=version_conflict,
            installed_path=state["installed_path"],
            action="not_installed",
        )

    try:
        install_everything(setup)
    except (OSError, subprocess.TimeoutExpired, RuntimeError) as e:
        return EnsureResult(
            False,
            f"安装 Everything 失败：{e}",
            system_version=default_ver,
            version_conflict=version_conflict,
        )

    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        installed = find_installed_exe()
        if installed:
            break
        time.sleep(_POLL_INTERVAL_SEC)
    if not installed:
        return EnsureResult(False, "安装完成但未找到 Everything.exe", version_conflict=version_conflict)

    if not wait_for_ipc(target_instance, timeout_sec=0.1):
        try:
            start_everything(installed, instance=target_instance)
        except OSError as e:
            return EnsureResult(False, f"无法启动 Everything：{e}", version_conflict=version_conflict)

        if not wait_for_ipc(target_instance):
            label = target_instance or "default"
            return EnsureResult(
                False,
                f"Everything（{label}）启动超时，请检查服务或手动启动",
                version_conflict=version_conflict,
                installed_path=str(installed),
            )

    apply_instance_env(target_instance)
    hwnd = find_ipc_hwnd(target_instance)
    running_ver = read_ipc_version(hwnd)

    if target_instance:
        msg = f"已安装并启动 DevTool 实例 Everything {running_ver or EXPECTED_VERSION}"
    else:
        msg = f"已安装并启动 Everything {running_ver or EXPECTED_VERSION}"

    return EnsureResult(
        True,
        msg,
        active_instance=target_instance or "default",
        running_version=running_ver,
        system_version=default_ver,
        version_conflict=version_conflict,
        installed_path=str(installed),
        action="installed",
    )

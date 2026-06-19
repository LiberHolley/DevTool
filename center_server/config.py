"""中心服务器配置。部署到树莓派时请修改 CENTRAL_HOST 为实际 IP。"""

import os
import shutil
import sys
from pathlib import Path

VERSION = "0.0.1"

# 中心服务器监听地址（DevTool 客户端通过 central_config 连接此地址）
CENTRAL_HOST = "127.0.0.1"
PORT = 55666

ROOT_DIR = Path(__file__).resolve().parent.parent
CENTER_DIR = Path(__file__).resolve().parent
PACKAGED_APP_NAME = "DevToolCenterServer"

BUNDLED_DATA_DIR = CENTER_DIR / "data"
BUNDLED_LOG_DIR = CENTER_DIR / "log"


def windows_packaged_user_root() -> Path:
    """Windows 打包版：data/log 放在 LOCALAPPDATA 下。"""
    base = Path(os.environ.get("LOCALAPPDATA", str(Path.home())))
    return base / PACKAGED_APP_NAME


def windows_packaged_data_dir() -> Path:
    return windows_packaged_user_root() / "data"


def windows_packaged_log_dir() -> Path:
    return windows_packaged_user_root() / "log"


def linux_packaged_user_root() -> Path:
    """Linux 打包版：data/log 放在用户目录（XDG_DATA_HOME），与安装目录分离。"""
    base = os.environ.get("XDG_DATA_HOME", "").strip()
    if not base:
        base = str(Path.home() / ".local" / "share")
    return Path(base) / PACKAGED_APP_NAME


def linux_packaged_data_dir() -> Path:
    return linux_packaged_user_root() / "data"


def linux_packaged_log_dir() -> Path:
    return linux_packaged_user_root() / "log"


def is_packaged_build() -> bool:
    if (ROOT_DIR / "BUILD_INFO.txt").is_file():
        return True
    if (ROOT_DIR / "python" / "python.exe").is_file():
        return True
    if (ROOT_DIR / "python" / "bin" / "python3").is_file():
        return True
    return os.environ.get("CENTER_PACKAGED", "").lower() in ("1", "true", "yes")


def is_windows_packaged_build() -> bool:
    return is_packaged_build() and os.name == "nt"


def is_linux_packaged_build() -> bool:
    return is_packaged_build() and sys.platform.startswith("linux")


def _maybe_migrate_bundled_data(target: Path, legacy: Path) -> None:
    """首次升级：将旧版安装目录下的 data/ 迁移到用户目录。"""
    if not legacy.is_dir():
        return
    marker_files = ("users.json", "admins.json", "notifications.json")
    has_legacy = any((legacy / name).is_file() for name in marker_files)
    if not has_legacy:
        return
    has_target = (target / "users.json").is_file() or (target / "admins.json").is_file()
    if has_target:
        return
    target.mkdir(parents=True, exist_ok=True)
    for item in legacy.iterdir():
        dest = target / item.name
        if item.is_dir():
            shutil.copytree(item, dest, dirs_exist_ok=True)
        elif item.is_file():
            shutil.copy2(item, dest)


def _resolve_data_dir() -> Path:
    override = os.environ.get("CENTER_DATA_DIR", "").strip()
    if override:
        path = Path(override)
        path.mkdir(parents=True, exist_ok=True)
        return path

    if is_windows_packaged_build():
        path = windows_packaged_data_dir()
        path.mkdir(parents=True, exist_ok=True)
        return path

    if is_linux_packaged_build():
        path = linux_packaged_data_dir()
        path.mkdir(parents=True, exist_ok=True)
        _maybe_migrate_bundled_data(path, BUNDLED_DATA_DIR)
        return path

    path = BUNDLED_DATA_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def _resolve_log_dir() -> Path:
    override = os.environ.get("CENTER_LOG_DIR", "").strip()
    if override:
        path = Path(override)
        path.mkdir(parents=True, exist_ok=True)
        return path

    if is_windows_packaged_build():
        path = windows_packaged_log_dir()
        path.mkdir(parents=True, exist_ok=True)
        return path

    if is_linux_packaged_build():
        path = linux_packaged_log_dir()
        path.mkdir(parents=True, exist_ok=True)
        return path

    path = BUNDLED_LOG_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


DATA_DIR = _resolve_data_dir()
LOG_DIR = _resolve_log_dir()

# 默认管理员（首次启动自动创建）
DEFAULT_ADMIN_USERNAME = "admin"
DEFAULT_ADMIN_PASSWORD = "123456"

# 邮箱验证码
EMAIL_CODE_TTL_SECONDS = 600
EMAIL_CODE_LENGTH = 6
EMAIL_DEV_MODE = True  # True: 验证码打印到控制台（开发/无 SMTP 时）

# SMTP（可选，留空则仅 dev 模式）
SMTP_HOST = ""
SMTP_PORT = 587
SMTP_USER = ""
SMTP_PASSWORD = ""
SMTP_FROM = "devtools@localhost"

SESSION_TTL_SECONDS = 30 * 24 * 3600
ADMIN_SESSION_TTL_SECONDS = 8 * 3600
MIN_PASSWORD_LEN = 6
PBKDF2_ITERATIONS = 600_000

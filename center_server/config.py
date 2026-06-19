"""中心服务器配置。"""

import os
import sys
from pathlib import Path

VERSION = "0.0.1"

# 中心服务器监听地址（DevTool 客户端通过 central_config 连接此地址）
CENTRAL_HOST = "127.0.0.1"
PORT = 55666

ROOT_DIR = Path(__file__).resolve().parent.parent
CENTER_DIR = Path(__file__).resolve().parent
APP_NAME = "DevToolCenter"
LEGACY_DB_NAME = "DevToolCenterServer"  # 旧 MongoDB 库名，启动时自动迁移

BUNDLED_BACKUP_DIR = CENTER_DIR / "backups"
BUNDLED_LOG_DIR = CENTER_DIR / "log"
LEGACY_DATA_DIR = CENTER_DIR / "data"  # 仅用于一次性迁移脚本


def _packaged_user_root() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home())))
    else:
        xdg = os.environ.get("XDG_DATA_HOME", "").strip()
        base = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return base / APP_NAME


def is_packaged_build() -> bool:
    if (ROOT_DIR / "BUILD_INFO.txt").is_file():
        return True
    if (ROOT_DIR / "python" / "python.exe").is_file():
        return True
    if (ROOT_DIR / "python" / "bin" / "python3").is_file():
        return True
    return os.environ.get("CENTER_PACKAGED", "").lower() in ("1", "true", "yes")


def _resolve_backup_dir() -> Path:
    override = os.environ.get("CENTER_BACKUP_DIR", "").strip()
    if override:
        path = Path(override)
    elif is_packaged_build():
        path = _packaged_user_root() / "backups"
    else:
        path = BUNDLED_BACKUP_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def _resolve_log_dir() -> Path:
    override = os.environ.get("CENTER_LOG_DIR", "").strip()
    if override:
        path = Path(override)
    elif is_packaged_build():
        path = _packaged_user_root() / "log"
    else:
        path = BUNDLED_LOG_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


BACKUP_DIR = _resolve_backup_dir()
LOG_DIR = _resolve_log_dir()

# MongoDB — 所有环境统一；业务数据仅存于此库
MONGO_URI = os.environ.get("CENTER_MONGO_URI", "mongodb://127.0.0.1:27017")
MONGO_DB_NAME = os.environ.get("CENTER_MONGO_DB", APP_NAME)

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

"""DevTool 客户端连接中心服务器的配置。"""

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent

# 开发 / 本地测试
CENTRAL_SERVER_DEV_URL = "http://127.0.0.1:55666"
# 打包发布（便携版 / 安装包）
CENTRAL_SERVER_PACKAGED_URL = "http://118.31.67.44:55666"

# HTTP 请求超时（秒）
CENTRAL_REQUEST_TIMEOUT = 15.0

# 后台定时心跳（默认关闭；登录/注册成功时会单次上报）
CENTRAL_BACKGROUND_HEARTBEAT = os.environ.get("DEVTOOL_CENTRAL_HEARTBEAT", "").lower() in (
    "1",
    "true",
    "yes",
)


def is_packaged_build() -> bool:
    """便携版或安装包：根目录含 BUILD_INFO 或嵌入式 Python。"""
    if (ROOT_DIR / "BUILD_INFO.txt").is_file():
        return True
    if (ROOT_DIR / "python" / "python.exe").is_file():
        return True
    if (ROOT_DIR / "python" / "bin" / "python3").is_file():
        return True
    return os.environ.get("DEVTOOL_PACKAGED", "").lower() in ("1", "true", "yes")


def resolve_central_server_base_url() -> str:
    override = os.environ.get("DEVTOOL_CENTRAL_SERVER_URL", "").strip()
    if override:
        return override.rstrip("/")
    mode = os.environ.get("DEVTOOL_CENTRAL_MODE", "").strip().lower()
    if mode in ("remote", "prod", "packaged", "production"):
        return CENTRAL_SERVER_PACKAGED_URL.rstrip("/")
    if mode in ("local", "dev", "development"):
        return CENTRAL_SERVER_DEV_URL.rstrip("/")
    if is_packaged_build():
        return CENTRAL_SERVER_PACKAGED_URL.rstrip("/")
    return CENTRAL_SERVER_DEV_URL.rstrip("/")


CENTRAL_SERVER_BASE_URL = resolve_central_server_base_url()

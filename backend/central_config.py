"""DevTool 根路径与构建标记（中心服务器已移除）。"""

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def is_packaged_build() -> bool:
    """便携版或安装包：根目录含 BUILD_INFO 或嵌入式 Python。"""
    if (ROOT_DIR / "BUILD_INFO.txt").is_file():
        return True
    if (ROOT_DIR / "python" / "python.exe").is_file():
        return True
    if (ROOT_DIR / "python" / "bin" / "python3").is_file():
        return True
    return os.environ.get("DEVTOOL_PACKAGED", "").lower() in ("1", "true", "yes")

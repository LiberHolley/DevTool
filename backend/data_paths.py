"""DevTool 客户端数据目录解析与迁移。"""

import os
import shutil
from pathlib import Path

from central_config import ROOT_DIR, is_packaged_build

APP_NAME = "DevTool"
BUNDLED_DATA_DIR = ROOT_DIR / "data"


def _packaged_user_root() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home())))
    else:
        xdg = os.environ.get("XDG_DATA_HOME", "").strip()
        base = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return base / APP_NAME


def resolve_data_dir() -> Path:
    override = os.environ.get("DEVTOOL_DATA_DIR", "").strip()
    if override:
        path = Path(override)
    elif is_packaged_build():
        path = _packaged_user_root() / "data"
    else:
        path = BUNDLED_DATA_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def _target_has_user_data(data_dir: Path) -> bool:
    registry = data_dir / "users" / "registry.json"
    if registry.is_file():
        return True
    users_dir = data_dir / "users"
    if users_dir.is_dir():
        try:
            return any(users_dir.iterdir())
        except OSError:
            pass
    return False


def _bundled_has_data(bundled: Path) -> bool:
    if not bundled.is_dir():
        return False
    try:
        return any(bundled.iterdir())
    except OSError:
        return False


def migrate_bundled_data_if_needed(data_dir: Path) -> None:
    """打包版首次运行：若安装目录含 data/ 则复制到用户数据目录。"""
    if not is_packaged_build() or data_dir.resolve() == BUNDLED_DATA_DIR.resolve():
        return
    bundled = BUNDLED_DATA_DIR
    if not _bundled_has_data(bundled):
        return
    if _target_has_user_data(data_dir):
        return
    for item in bundled.iterdir():
        dest = data_dir / item.name
        if item.is_dir():
            if dest.exists():
                shutil.copytree(item, dest, dirs_exist_ok=True)
            else:
                shutil.copytree(item, dest)
        elif item.is_file() and not dest.is_file():
            shutil.copy2(item, dest)
    print(f"[DevTool] 已从安装目录迁移数据到 {data_dir}")


DATA_DIR = resolve_data_dir()
migrate_bundled_data_if_needed(DATA_DIR)

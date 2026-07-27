"""DevTool 数据目录：统一落在 Velis AppData 下。

布局：%APPDATA%/Velis/{64BitSteamID|Development}/DevTool
可用 DEVTOOL_DATA_DIR / VELIS_DATA_DIR 覆盖整棵数据根。
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from central_config import ROOT_DIR, is_packaged_build

APP_NAME = "DevTool"
VELIS_APP_NAME = "Velis"
DEV_STEAM_FOLDER = "Development"
BUNDLED_DATA_DIR = ROOT_DIR / "data"


def steam_id_folder() -> str:
    for key in ("VELIS_STEAM_ID_64", "DEVTOOL_STEAM_ID_64"):
        value = os.environ.get(key, "").strip()
        if value:
            return value
    return DEV_STEAM_FOLDER


def _appdata_root() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA") or Path.home())
    else:
        xdg = os.environ.get("XDG_DATA_HOME", "").strip()
        base = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return base


def velis_user_root() -> Path:
    """%APPDATA%/Velis/{SteamID|Development}"""
    return _appdata_root() / VELIS_APP_NAME / steam_id_folder()


def resolve_data_dir() -> Path:
    override = (
        os.environ.get("DEVTOOL_DATA_DIR", "").strip()
        or os.environ.get("VELIS_DEVTOOL_DATA_DIR", "").strip()
    )
    if override:
        path = Path(override)
    else:
        # 所有可保存项都进 Velis 用户目录下的 DevTool/
        path = velis_user_root() / APP_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def _target_has_user_data(data_dir: Path) -> bool:
    try:
        import db as _db

        _db.init(data_dir)
        payload = _db.get_document(_db.GLOBAL_SCOPE, "registry", default=None)
        if isinstance(payload, dict) and payload.get("users"):
            return True
    except Exception:
        pass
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
    """打包版或开发目录残留 data/ 时，一次性迁到 Velis AppData。"""
    if data_dir.resolve() == BUNDLED_DATA_DIR.resolve():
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
    print(f"[DevTool] 已迁移本地 data/ → {data_dir}")


# 兼容旧 import：打包检测仍由 central_config 提供
_ = is_packaged_build

DATA_DIR = resolve_data_dir()
migrate_bundled_data_if_needed(DATA_DIR)

# SQLite client store + one-shot JSON → DB migration
import db as _db  # noqa: E402
import migrate_json_to_sqlite as _migrate_json_to_sqlite  # noqa: E402

_db.init(DATA_DIR)
_migrate_json_to_sqlite.ensure_migrated(DATA_DIR)

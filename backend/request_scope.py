"""Per-request user context — safe for concurrent LAN clients."""

from contextvars import ContextVar
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

_user_id: ContextVar[Optional[str]] = ContextVar("user_id", default=None)
_user_data_dir: ContextVar[Optional[Path]] = ContextVar("user_data_dir", default=None)


def bind_user(user_id: str, user_data_dir: Path) -> None:
    _user_id.set(user_id)
    _user_data_dir.set(user_data_dir)


def clear_user() -> None:
    _user_id.set(None)
    _user_data_dir.set(None)


def get_user_id() -> str:
    uid = _user_id.get()
    if not uid:
        raise HTTPException(401, "请先登录账号")
    return uid


def try_get_user_id() -> Optional[str]:
    return _user_id.get()


def get_user_data_dir() -> Path:
    data_dir = _user_data_dir.get()
    if not data_dir:
        raise HTTPException(401, "请先登录账号")
    return data_dir


def assert_user_scoped_path(path: str) -> Path:
    """If path is under data/users/, it must belong to the current user."""
    if not path or not str(path).strip():
        raise HTTPException(400, "缺少路径")
    target = Path(path).resolve()
    try:
        from user_manager import USERS_ROOT
        if USERS_ROOT is not None:
            users_root = USERS_ROOT.resolve()
            if target.is_relative_to(users_root):
                user_dir = get_user_data_dir().resolve()
                if not target.is_relative_to(user_dir):
                    raise HTTPException(403, "无权访问其他账号的数据")
    except ValueError:
        pass
    return target


def require_same_user(session_user_id: str, target_user_id: str) -> None:
    if session_user_id != target_user_id:
        raise HTTPException(403, "无权访问其他账号的数据")

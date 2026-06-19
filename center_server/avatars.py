"""用户头像文件存储（按中心用户 ID）。"""

import base64
from pathlib import Path
from typing import Optional

from config import DATA_DIR

AVATARS_DIR = DATA_DIR / "avatars"
AVATAR_FILENAME_SUFFIX = ".png"
MAX_AVATAR_BYTES = 2 * 1024 * 1024


def _avatar_path(user_id: str) -> Path:
    user_id = (user_id or "").strip()
    if not user_id:
        raise ValueError("用户无效")
    return AVATARS_DIR / f"{user_id}{AVATAR_FILENAME_SUFFIX}"


def is_valid_avatar_image(raw: bytes) -> bool:
    if not raw:
        return False
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return True
    if len(raw) >= 3 and raw[:3] == b"\xff\xd8\xff":
        return True
    if raw.startswith(b"RIFF") and len(raw) >= 12 and raw[8:12] == b"WEBP":
        return True
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return True
    return False


def user_has_avatar(user_id: str) -> bool:
    try:
        return _avatar_path(user_id).is_file()
    except ValueError:
        return False


def get_avatar_bytes(user_id: str) -> Optional[bytes]:
    path = _avatar_path(user_id)
    if not path.is_file():
        return None
    return path.read_bytes()


def set_avatar(user_id: str, raw: bytes) -> None:
    if not raw:
        raise ValueError("图片数据为空")
    if len(raw) > MAX_AVATAR_BYTES:
        raise ValueError("图片过大")
    if not is_valid_avatar_image(raw):
        raise ValueError("无效的图片格式，请使用 PNG、JPEG、WebP 或 GIF")
    AVATARS_DIR.mkdir(parents=True, exist_ok=True)
    _avatar_path(user_id).write_bytes(raw)


def set_avatar_base64(user_id: str, image_base64: str) -> None:
    try:
        raw = base64.b64decode(image_base64 or "", validate=True)
    except (ValueError, TypeError):
        raise ValueError("无效的图片数据")
    set_avatar(user_id, raw)


def delete_avatar(user_id: str) -> None:
    try:
        path = _avatar_path(user_id)
    except ValueError:
        return
    if path.is_file():
        path.unlink()

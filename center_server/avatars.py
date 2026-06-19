"""用户头像存储（MongoDB Avatar 集合）。"""

import base64

import db_repos

MAX_AVATAR_BYTES = 2 * 1024 * 1024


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
    user_id = (user_id or "").strip()
    if not user_id:
        return False
    return db_repos.avatar_exists(user_id)


def get_avatar_bytes(user_id: str) -> bytes | None:
    user_id = (user_id or "").strip()
    if not user_id:
        return None
    return db_repos.get_avatar_data(user_id)


def set_avatar(user_id: str, raw: bytes) -> None:
    user_id = (user_id or "").strip()
    if not user_id:
        raise ValueError("用户无效")
    if not raw:
        raise ValueError("图片数据为空")
    if len(raw) > MAX_AVATAR_BYTES:
        raise ValueError("图片过大")
    if not is_valid_avatar_image(raw):
        raise ValueError("无效的图片格式，请使用 PNG、JPEG、WebP 或 GIF")
    db_repos.save_avatar(user_id, raw)


def set_avatar_base64(user_id: str, image_base64: str) -> None:
    try:
        raw = base64.b64decode(image_base64 or "", validate=True)
    except (ValueError, TypeError):
        raise ValueError("无效的图片数据")
    set_avatar(user_id, raw)


def delete_avatar(user_id: str) -> None:
    user_id = (user_id or "").strip()
    if user_id:
        db_repos.delete_avatar(user_id)

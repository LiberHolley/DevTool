"""密码哈希与会话令牌。"""

import hashlib
import secrets
import time
from typing import Any, Optional

from config import PBKDF2_ITERATIONS

_PASSWORD_PREFIX = "pbkdf2_sha256"


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    return f"{_PASSWORD_PREFIX}${PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if not stored:
        return False
    try:
        prefix, iterations, salt, digest_hex = stored.split("$", 3)
        if prefix != _PASSWORD_PREFIX:
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            int(iterations),
        )
        return secrets.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def new_token() -> str:
    return secrets.token_urlsafe(32)


def create_session_entry(user_id: str, ttl: int, *, kind: str = "user") -> tuple[str, dict[str, Any]]:
    token = new_token()
    now = time.time()
    entry = {
        "user_id": user_id,
        "kind": kind,
        "created_at": now,
        "expires_at": now + ttl,
        "last_seen": now,
    }
    return token, entry


def validate_session_entry(entry: Optional[dict], *, kind: Optional[str] = None) -> Optional[str]:
    if not entry or not isinstance(entry, dict):
        return None
    if kind and entry.get("kind") != kind:
        return None
    now = time.time()
    if entry.get("expires_at", 0) < now:
        return None
    entry["last_seen"] = now
    return entry.get("user_id")

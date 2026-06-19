"""邮箱验证码发送与校验。"""

import random
import re
import time
from typing import Optional

from config import EMAIL_CODE_LENGTH, EMAIL_CODE_TTL_SECONDS, DATA_DIR
from smtp_settings import get_settings, send_verification_code, smtp_ready
from storage import load_json, update_json

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def validate_email(email: str) -> str:
    email = normalize_email(email)
    if not email or not _EMAIL_RE.match(email):
        raise ValueError("邮箱格式无效")
    return email


def _codes_path(data_dir) -> "Path":
    from pathlib import Path
    return Path(data_dir) / "email_codes.json"


def _generate_code() -> str:
    return "".join(str(random.randint(0, 9)) for _ in range(EMAIL_CODE_LENGTH))


def issue_code(data_dir, email: str, *, purpose: str, payload: dict) -> dict:
    email = validate_email(email)
    code = _generate_code()
    now = time.time()
    entry = {
        "code": code,
        "purpose": purpose,
        "payload": payload,
        "created_at": now,
        "expires_at": now + EMAIL_CODE_TTL_SECONDS,
    }

    def mutator(data):
        if not isinstance(data, dict):
            data = {}
        data[email] = entry
        return data

    update_json(_codes_path(data_dir), {}, mutator)

    settings = get_settings()
    smtp_configured = smtp_ready(settings)
    sent = False
    send_error: Optional[Exception] = None
    try:
        sent = send_verification_code(
            email,
            code,
            ttl_minutes=EMAIL_CODE_TTL_SECONDS // 60,
        )
    except Exception as exc:
        send_error = exc
        print(f"[center] SMTP 发送失败: {exc}")

    if smtp_configured and not sent:
        raise ValueError(f"验证码邮件发送失败: {send_error or '未知错误'}")

    dev_mode = bool(settings.get("dev_mode"))
    expose_code = dev_mode or not smtp_configured
    if expose_code or not sent:
        print(f"[center] 邮箱验证码 {email}: {code}")

    return {
        "email": email,
        "expires_in": EMAIL_CODE_TTL_SECONDS,
        "dev_code": code if expose_code else None,
        "email_sent": sent,
    }


def verify_code(data_dir, email: str, code: str, *, purpose: str) -> Optional[dict]:
    email = validate_email(email)
    code = (code or "").strip()
    path = _codes_path(data_dir)

    lock_data = load_json(path, {})
    entry = lock_data.get(email) if isinstance(lock_data, dict) else None
    if not entry or entry.get("purpose") != purpose:
        return None
    if entry.get("expires_at", 0) < time.time():
        update_json(path, {}, lambda d: {k: v for k, v in (d or {}).items() if k != email})
        return None
    if entry.get("code") != code:
        return None

    payload = entry.get("payload") or {}

    def clear(data):
        if isinstance(data, dict):
            data.pop(email, None)
        return data

    update_json(path, {}, clear)
    return payload

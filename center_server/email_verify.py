"""邮箱验证码发送与校验。"""

import random
import re
import time
from typing import Optional

from config import EMAIL_CODE_LENGTH, EMAIL_CODE_TTL_SECONDS
import db_repos
from smtp_settings import get_settings, send_verification_code, smtp_ready

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def validate_email(email: str) -> str:
    email = normalize_email(email)
    if not email or not _EMAIL_RE.match(email):
        raise ValueError("邮箱格式无效")
    return email


def _generate_code() -> str:
    return "".join(str(random.randint(0, 9)) for _ in range(EMAIL_CODE_LENGTH))


def issue_code(email: str, *, purpose: str, payload: dict) -> dict:
    email = validate_email(email)
    code = _generate_code()
    now = time.time()
    db_repos.save_email_code(email, {
        "code": code,
        "purpose": purpose,
        "payload": payload,
        "created_at": now,
        "expires_at": now + EMAIL_CODE_TTL_SECONDS,
    })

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


def verify_code(email: str, code: str, *, purpose: str) -> Optional[dict]:
    email = validate_email(email)
    code = (code or "").strip()

    entry = db_repos.get_email_code(email)
    if not entry or entry.get("purpose") != purpose:
        return None
    if entry.get("expires_at", 0) < time.time():
        db_repos.delete_email_code(email)
        return None
    if entry.get("code") != code:
        return None

    payload = entry.get("payload") or {}
    db_repos.delete_email_code(email)
    return payload

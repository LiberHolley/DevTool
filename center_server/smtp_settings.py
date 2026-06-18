"""SMTP 邮箱配置（管理后台可修改，持久化到 data/smtp_settings.json）。"""

import smtplib
from email.mime.text import MIMEText
from pathlib import Path
from typing import Any, Optional

from config import (
    DATA_DIR,
    EMAIL_DEV_MODE,
    SMTP_FROM,
    SMTP_HOST,
    SMTP_PASSWORD,
    SMTP_PORT,
    SMTP_USER,
)
from storage import load_json, update_json

SMTP_FILE = DATA_DIR / "smtp_settings.json"

_DEFAULTS = {
    "smtp_enabled": False,
    "dev_mode": EMAIL_DEV_MODE,
    "host": SMTP_HOST,
    "port": SMTP_PORT,
    "user": SMTP_USER,
    "password": SMTP_PASSWORD,
    "from_address": SMTP_FROM,
    "use_tls": True,
    "imap_host": "",
    "imap_port": 993,
    "imap_use_ssl": True,
    "feedback_daily_limit": 10,
    "feedback_to": "",
}


def _merge(stored: dict) -> dict:
    base = dict(_DEFAULTS)
    if isinstance(stored, dict):
        base.update({k: v for k, v in stored.items() if k in _DEFAULTS})
    if not base.get("from_address"):
        base["from_address"] = base.get("user") or SMTP_FROM
    return base


def get_settings() -> dict:
    stored = load_json(SMTP_FILE, {})
    return _merge(stored)


def get_admin_settings() -> dict:
    s = get_settings()
    from mail_inbox import get_imap_admin_info

    base = {
        "smtp_enabled": bool(s.get("smtp_enabled")),
        "dev_mode": bool(s.get("dev_mode")),
        "host": s.get("host") or "",
        "port": int(s.get("port") or 587),
        "user": s.get("user") or "",
        "from_address": s.get("from_address") or "",
        "use_tls": bool(s.get("use_tls", True)),
        "password_configured": bool(s.get("password")),
        "imap_host": (s.get("imap_host") or "").strip(),
        "imap_port": int(s.get("imap_port") or 993),
        "imap_use_ssl": bool(s.get("imap_use_ssl", True)),
        "feedback_daily_limit": int(s.get("feedback_daily_limit") or 10),
        "feedback_to": (s.get("feedback_to") or "").strip(),
    }
    base.update(get_imap_admin_info(s))
    return base


def update_settings(payload: dict) -> dict:
    current = get_settings()

    for key in ("smtp_enabled", "dev_mode", "use_tls"):
        if key in payload:
            current[key] = bool(payload[key])

    for key in ("host", "user", "from_address", "imap_host", "feedback_to"):
        if key in payload:
            current[key] = (payload[key] or "").strip()

    if "feedback_daily_limit" in payload:
        try:
            limit = int(payload["feedback_daily_limit"])
        except (TypeError, ValueError):
            raise ValueError("反馈每日上限无效")
        if limit < 1 or limit > 100:
            raise ValueError("反馈每日上限须在 1–100 之间")
        current["feedback_daily_limit"] = limit

    if "port" in payload:
        try:
            port = int(payload["port"])
        except (TypeError, ValueError):
            raise ValueError("SMTP 端口无效")
        if port < 1 or port > 65535:
            raise ValueError("SMTP 端口无效")
        current["port"] = port

    if "imap_port" in payload:
        try:
            imap_port = int(payload["imap_port"])
        except (TypeError, ValueError):
            raise ValueError("IMAP 端口无效")
        if imap_port < 1 or imap_port > 65535:
            raise ValueError("IMAP 端口无效")
        current["imap_port"] = imap_port

    for key in ("imap_use_ssl",):
        if key in payload:
            current[key] = bool(payload[key])

    password = payload.get("password")
    if password is not None and str(password).strip():
        current["password"] = str(password)

    if current.get("smtp_enabled") and not (current.get("host") or "").strip():
        raise ValueError("启用 SMTP 时请填写服务器地址")

    update_json(SMTP_FILE, current, lambda _: current)
    return get_admin_settings()


def smtp_ready(settings: Optional[dict] = None) -> bool:
    s = settings or get_settings()
    return bool(
        s.get("smtp_enabled")
        and (s.get("host") or "").strip()
        and (s.get("user") or "").strip()
        and s.get("password")
    )


def send_mail(
    to_email: str,
    subject: str,
    body: str,
    *,
    settings: Optional[dict] = None,
) -> None:
    s = settings or get_settings()
    if not smtp_ready(s):
        raise ValueError("SMTP 未配置完整，请先在管理后台填写并启用")

    host = s["host"].strip()
    port = int(s.get("port") or 587)
    user = s["user"].strip()
    password = s.get("password") or ""
    from_addr = (s.get("from_address") or user).strip()

    msg = MIMEText(body, "plain", "utf-8")
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_email

    if s.get("use_tls", True):
        with smtplib.SMTP(host, port, timeout=20) as smtp:
            smtp.ehlo()
            smtp.starttls()
            smtp.ehlo()
            smtp.login(user, password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP_SSL(host, port, timeout=20) as smtp:
            smtp.login(user, password)
            smtp.send_message(msg)


def send_verification_code(to_email: str, code: str, *, ttl_minutes: int) -> bool:
    """发送验证码邮件，成功返回 True。"""
    settings = get_settings()
    if not smtp_ready(settings):
        return False
    body = (
        f"您的 DevTool 注册验证码为：{code}\n\n"
        f"验证码 {ttl_minutes} 分钟内有效，请勿泄露给他人。\n"
    )
    send_mail(to_email, "DevTool 邮箱验证", body, settings=settings)
    return True


def send_test_mail(to_email: str) -> None:
    send_mail(
        to_email,
        "DevTool 中心服务器 SMTP 测试",
        "这是一封测试邮件。若您能收到，说明 SMTP 配置正确。",
    )

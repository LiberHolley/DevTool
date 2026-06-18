"""用户反馈：经 SMTP 发往管理员邮箱，按发送方 ID 每日限流。"""

from datetime import datetime
from typing import Any, Optional

from smtp_settings import get_settings, send_mail, smtp_ready
from storage import load_json, update_json

from config import DATA_DIR

FEEDBACK_USAGE_FILE = DATA_DIR / "feedback_usage.json"
MAX_MESSAGE_LEN = 8000
DEFAULT_DAILY_LIMIT = 10


def _today() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def get_daily_limit() -> int:
    s = get_settings()
    try:
        n = int(s.get("feedback_daily_limit") or DEFAULT_DAILY_LIMIT)
    except (TypeError, ValueError):
        n = DEFAULT_DAILY_LIMIT
    return max(1, min(100, n))


def get_feedback_to_address() -> str:
    s = get_settings()
    to_addr = (s.get("feedback_to") or "").strip()
    if to_addr:
        return to_addr
    return (s.get("user") or "").strip()


def get_public_config() -> dict:
    return {"daily_limit": get_daily_limit()}


def _load_usage() -> dict[str, Any]:
    data = load_json(FEEDBACK_USAGE_FILE, {})
    return data if isinstance(data, dict) else {}


def _get_sender_usage(sender_id: str) -> dict[str, Any]:
    sender_id = (sender_id or "").strip()
    if not sender_id:
        return {"date": _today(), "count": 0}
    usage = _load_usage()
    entry = usage.get(sender_id)
    if not isinstance(entry, dict):
        return {"date": _today(), "count": 0}
    if entry.get("date") != _today():
        return {"date": _today(), "count": 0}
    try:
        count = int(entry.get("count") or 0)
    except (TypeError, ValueError):
        count = 0
    return {"date": _today(), "count": max(0, count)}


def get_sender_status(sender_id: str) -> dict:
    limit = get_daily_limit()
    used = _get_sender_usage(sender_id)["count"]
    remaining = max(0, limit - used)
    return {
        "daily_limit": limit,
        "used_today": used,
        "remaining": remaining,
        "date": _today(),
    }


def _increment_usage(sender_id: str) -> None:
    sender_id = (sender_id or "").strip()
    if not sender_id:
        return
    today = _today()

    def mutator(data: dict) -> dict:
        if not isinstance(data, dict):
            data = {}
        entry = data.get(sender_id)
        if not isinstance(entry, dict) or entry.get("date") != today:
            entry = {"date": today, "count": 0}
        entry["count"] = int(entry.get("count") or 0) + 1
        entry["date"] = today
        data[sender_id] = entry
        return data

    update_json(FEEDBACK_USAGE_FILE, {}, mutator)


def submit_feedback(
    *,
    sender_id: str,
    sender_name: str,
    sender_email: str,
    message: str,
) -> dict:
    sender_id = (sender_id or "").strip()
    if not sender_id:
        raise ValueError("发送方无效")

    message = (message or "").strip()
    if not message:
        raise ValueError("反馈内容不能为空")
    if len(message) > MAX_MESSAGE_LEN:
        raise ValueError(f"反馈内容不能超过 {MAX_MESSAGE_LEN} 个字符")

    if not smtp_ready():
        raise ValueError("SMTP 未配置或未启用，暂时无法发送反馈")

    to_addr = get_feedback_to_address()
    if not to_addr:
        raise ValueError("未配置反馈收件邮箱，请在中心服务器 SMTP 设置中填写登录邮箱或反馈收件地址")

    status = get_sender_status(sender_id)
    if status["remaining"] <= 0:
        raise ValueError(f"今日反馈已达上限（{status['daily_limit']} 条），请明天再试")

    name = (sender_name or "").strip() or "未知用户"
    email = (sender_email or "").strip() or "—"
    subject = f"[DevTool 反馈] {name}"
    body = (
        f"用户昵称：{name}\n"
        f"用户邮箱：{email}\n"
        f"用户标识：{sender_id}\n"
        f"发送时间：{datetime.now().isoformat(timespec='seconds')}\n"
        f"\n---\n\n"
        f"{message}\n"
    )
    send_mail(to_addr, subject, body)
    _increment_usage(sender_id)
    return get_sender_status(sender_id)

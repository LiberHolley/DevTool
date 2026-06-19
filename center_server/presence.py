"""用户在线状态与使用时长（客户端心跳）。"""

from datetime import datetime, timezone
from typing import Optional

from config import HEARTBEAT_INTERVAL_SECONDS, PRESENCE_OFFLINE_THRESHOLD_SECONDS


def account_is_frozen(user: dict) -> bool:
    return (user or {}).get("status") in ("disabled", "frozen")


def normalize_account_status(status: str) -> str:
    """对外展示：disabled 视为 frozen。"""
    key = (status or "active").strip()
    if key == "disabled":
        return "frozen"
    return key


def _parse_iso(iso: str) -> Optional[datetime]:
    text = (iso or "").strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def resolve_presence_status(user: dict, *, now: Optional[datetime] = None) -> str:
    if account_is_frozen(user):
        return "frozen"
    now = now or datetime.now(timezone.utc).astimezone()
    last_dt = _parse_iso(user.get("last_heartbeat_at") or "")
    if not last_dt:
        return "offline"
    if last_dt.tzinfo is None:
        last_dt = last_dt.replace(tzinfo=now.tzinfo)
    gap = (now - last_dt).total_seconds()
    if gap <= PRESENCE_OFFLINE_THRESHOLD_SECONDS:
        return "online"
    return "offline"


def format_usage_seconds(seconds: int) -> str:
    total = max(0, int(seconds or 0))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}小时{minutes}分"
    if minutes:
        return f"{minutes}分{secs}秒"
    return f"{secs}秒"


def compute_usage_delta(
    last_heartbeat_at: str,
    interval_seconds: int,
    *,
    now: Optional[datetime] = None,
) -> int:
    """根据上次心跳时间累计使用秒数。"""
    interval = max(1, min(int(interval_seconds or HEARTBEAT_INTERVAL_SECONDS), 300))
    now = now or datetime.now(timezone.utc).astimezone()
    last_dt = _parse_iso(last_heartbeat_at)
    if not last_dt:
        return 0
    if last_dt.tzinfo is None:
        last_dt = last_dt.replace(tzinfo=now.tzinfo)
    gap = (now - last_dt).total_seconds()
    if gap > PRESENCE_OFFLINE_THRESHOLD_SECONDS * 3:
        return interval
    return int(min(max(gap, interval), interval * 2))

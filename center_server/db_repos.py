"""JSON 文件各存储域读写封装。"""

from __future__ import annotations

import json
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Optional

from config import DATA_DIR

_lock = threading.RLock()

_DEFAULT_NOTIFICATIONS = {
    "update": {"enabled": False, "version": "", "title": "", "body": "", "download_url": ""},
    "announcements": [],
}


def _path(name: str) -> Path:
    return DATA_DIR / name


def _load_json(name: str, default: Any) -> Any:
    path = _path(name)
    if not path.is_file():
        return default
    with _lock:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return default


def _save_json(name: str, data: Any) -> None:
    path = _path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    text = json.dumps(data, ensure_ascii=False, indent=2)
    with _lock:
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(path)


def _users() -> list[dict]:
    return list(_load_json("users.json", {}).get("users") or [])


def _save_users(users: list[dict]) -> None:
    _save_json("users.json", {"users": users})


def _admins() -> list[dict]:
    return list(_load_json("admins.json", {}).get("admins") or [])


def _save_admins(admins: list[dict]) -> None:
    _save_json("admins.json", {"admins": admins})


def _messages() -> list[dict]:
    return list(_load_json("messages.json", {}).get("messages") or [])


def _save_messages(messages: list[dict]) -> None:
    _save_json("messages.json", {"messages": messages})


def _sessions() -> dict[str, dict]:
    user = _load_json("user_sessions.json", {})
    admin = _load_json("admin_sessions.json", {})
    merged: dict[str, dict] = {}
    if isinstance(user, dict):
        for token, entry in user.items():
            if isinstance(entry, dict):
                merged[token] = {**entry, "kind": entry.get("kind") or "user"}
    if isinstance(admin, dict):
        for token, entry in admin.items():
            if isinstance(entry, dict):
                merged[token] = {**entry, "kind": "admin"}
    legacy = _load_json("sessions.json", {})
    if isinstance(legacy, dict):
        for token, entry in legacy.items():
            if isinstance(entry, dict) and token not in merged:
                merged[token] = entry
    return merged


def _save_sessions(sessions: dict[str, dict]) -> None:
    user: dict[str, dict] = {}
    admin: dict[str, dict] = {}
    for token, entry in sessions.items():
        if not isinstance(entry, dict):
            continue
        kind = entry.get("kind") or "user"
        payload = {k: v for k, v in entry.items() if k != "kind"}
        if kind == "admin":
            admin[token] = payload
        else:
            user[token] = payload
    _save_json("user_sessions.json", user)
    _save_json("admin_sessions.json", admin)


def _session_kind(entry: dict) -> str:
    return entry.get("kind") or "user"


# --- User ---

def list_users() -> list[dict]:
    return [dict(u) for u in _users()]


def find_user_by_id(user_id: str) -> Optional[dict]:
    for u in _users():
        if u.get("id") == user_id:
            return dict(u)
    return None


def find_user_by_email(email: str) -> Optional[dict]:
    for u in _users():
        if u.get("email") == email and u.get("status") != "deleted":
            return dict(u)
    return None


def find_users_by_nickname(nickname: str) -> list[dict]:
    key = (nickname or "").strip()
    return [
        dict(u)
        for u in _users()
        if u.get("nickname") == key and u.get("status") != "deleted"
    ]


def nickname_taken(nickname: str, *, exclude_id: Optional[str] = None) -> bool:
    key = (nickname or "").strip()
    if not key:
        return False
    for u in _users():
        if u.get("nickname") == key and u.get("status") != "deleted":
            if exclude_id and u.get("id") == exclude_id:
                continue
            return True
    return False


def email_taken(email: str, *, exclude_id: Optional[str] = None) -> bool:
    if not email:
        return False
    for u in _users():
        if u.get("email") == email and u.get("status") != "deleted":
            if exclude_id and u.get("id") == exclude_id:
                continue
            return True
    return False


def insert_user(user: dict) -> None:
    users = _users()
    users = [u for u in users if u.get("id") != user["id"]]
    users.append(dict(user))
    _save_users(users)


def update_user_fields(user_id: str, **fields) -> Optional[dict]:
    if not fields:
        return find_user_by_id(user_id)
    users = _users()
    updated = None
    for u in users:
        if u.get("id") == user_id:
            u.update(fields)
            updated = dict(u)
            break
    if updated is not None:
        _save_users(users)
    return updated


def delete_user(user_id: str) -> bool:
    users = _users()
    new_users = [u for u in users if u.get("id") != user_id]
    if len(new_users) == len(users):
        return False
    _save_users(new_users)
    return True


def count_users_by_status() -> dict[str, int]:
    users = list_users()
    frozen = sum(1 for u in users if u.get("status") in ("disabled", "frozen"))
    return {
        "total": len(users),
        "active": sum(1 for u in users if u.get("status") == "active"),
        "frozen": frozen,
        "disabled": frozen,
        "deleted": sum(1 for u in users if u.get("status") == "deleted"),
    }


# --- Avatar ---

def _avatar_path(user_id: str) -> Path:
    return DATA_DIR / "avatars" / f"{user_id}.png"


def avatar_exists(user_id: str) -> bool:
    return _avatar_path(user_id).is_file()


def get_avatar_data(user_id: str) -> Optional[bytes]:
    path = _avatar_path(user_id)
    if not path.is_file():
        return None
    return path.read_bytes()


def save_avatar(user_id: str, raw: bytes) -> None:
    path = _avatar_path(user_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)


def delete_avatar(user_id: str) -> None:
    path = _avatar_path(user_id)
    if path.is_file():
        path.unlink()


# --- Feedback usage ---

def get_feedback_usage(sender_id: str) -> Optional[dict]:
    usage = _load_json("feedback_usage.json", {})
    if not isinstance(usage, dict):
        return None
    entry = usage.get(sender_id)
    if not isinstance(entry, dict):
        return None
    return {"date": entry.get("date"), "count": entry.get("count")}


def save_feedback_usage(sender_id: str, date: str, count: int) -> None:
    usage = _load_json("feedback_usage.json", {})
    if not isinstance(usage, dict):
        usage = {}
    usage[sender_id] = {"date": date, "count": count}
    _save_json("feedback_usage.json", usage)


# --- Admin ---

def list_admins() -> list[dict]:
    return [dict(a) for a in _admins()]


def find_admin_by_username(username: str) -> Optional[dict]:
    key = (username or "").strip()
    for a in _admins():
        if a.get("username") == key:
            return dict(a)
    return None


def find_admin_by_id(admin_id: str) -> Optional[dict]:
    for a in _admins():
        if a.get("id") == admin_id:
            return dict(a)
    return None


def insert_admin(admin: dict) -> None:
    admins = _admins()
    admins = [a for a in admins if a.get("id") != admin["id"]]
    admins.append(dict(admin))
    _save_admins(admins)


def delete_admin(admin_id: str) -> bool:
    admins = _admins()
    new_admins = [a for a in admins if a.get("id") != admin_id]
    if len(new_admins) == len(admins):
        return False
    _save_admins(new_admins)
    return True


def admin_username_taken(username: str) -> bool:
    return find_admin_by_username(username) is not None


# --- Session ---

def save_session(token: str, entry: dict) -> None:
    sessions = _sessions()
    sessions[token] = dict(entry)
    _save_sessions(sessions)


def _get_session(token: str, *, kind: Optional[str] = None) -> Optional[dict]:
    sessions = _sessions()
    entry = sessions.get(token)
    if not entry or not isinstance(entry, dict):
        return None
    if kind and _session_kind(entry) != kind:
        return None
    return dict(entry)


def get_session(token: str) -> Optional[dict]:
    return _get_session(token)


def delete_session(token: str) -> None:
    sessions = _sessions()
    if token in sessions:
        del sessions[token]
        _save_sessions(sessions)


def touch_session(token: str, last_seen: float) -> None:
    sessions = _sessions()
    entry = sessions.get(token)
    if not entry:
        return
    entry["last_seen"] = last_seen
    _save_sessions(sessions)


def delete_sessions_for_user(user_id: str) -> None:
    sessions = _sessions()
    changed = False
    for token, entry in list(sessions.items()):
        if _session_kind(entry) == "user" and entry.get("user_id") == user_id:
            del sessions[token]
            changed = True
    if changed:
        _save_sessions(sessions)


def count_active_user_sessions() -> int:
    now = time.time()
    return sum(
        1
        for entry in _sessions().values()
        if _session_kind(entry) == "user" and float(entry.get("expires_at") or 0) > now
    )


save_user_session = save_session
get_user_session = lambda token: _get_session(token, kind="user")
delete_user_session = delete_session
touch_user_session = touch_session
save_admin_session = save_session
get_admin_session = lambda token: _get_session(token, kind="admin")
touch_admin_session = touch_session


# --- Message ---

def insert_message(msg: dict) -> None:
    messages = _messages()
    messages = [m for m in messages if m.get("id") != msg["id"]]
    messages.append(dict(msg))
    _trim_messages(messages, 5000)
    _save_messages(messages)


def _trim_messages(messages: list[dict], max_count: int) -> None:
    if len(messages) <= max_count:
        return
    messages.sort(key=lambda m: m.get("created_at") or "")
    del messages[:-max_count]


def list_messages_for_user(user_id: str, *, limit: int = 50) -> list[dict]:
    matched = [
        dict(m)
        for m in _messages()
        if m.get("from_user_id") == user_id or m.get("to_user_id") == user_id
    ]
    matched.sort(key=lambda m: m.get("created_at") or "", reverse=True)
    return matched[:limit]


def list_messages_recent(limit: int = 200) -> list[dict]:
    messages = sorted(_messages(), key=lambda m: m.get("created_at") or "", reverse=True)
    return [dict(m) for m in messages[:limit]]


def count_messages() -> int:
    return len(_messages())


# --- EmailCode ---

def save_email_code(email: str, entry: dict) -> None:
    codes = _load_json("email_codes.json", {})
    if not isinstance(codes, dict):
        codes = {}
    codes[email] = dict(entry)
    _save_json("email_codes.json", codes)


def get_email_code(email: str) -> Optional[dict]:
    codes = _load_json("email_codes.json", {})
    if not isinstance(codes, dict):
        return None
    entry = codes.get(email)
    return dict(entry) if isinstance(entry, dict) else None


def delete_email_code(email: str) -> None:
    codes = _load_json("email_codes.json", {})
    if isinstance(codes, dict) and email in codes:
        del codes[email]
        _save_json("email_codes.json", codes)


# --- Config ---

def get_notifications() -> dict:
    raw = _load_json("notifications.json", {})
    if not isinstance(raw, dict):
        raw = {}
    return {
        "update": {**_DEFAULT_NOTIFICATIONS["update"], **(raw.get("update") or {})},
        "announcements": raw.get("announcements") or [],
    }


def save_notifications(data: dict) -> dict:
    payload = {
        "update": data.get("update") or _DEFAULT_NOTIFICATIONS["update"],
        "announcements": data.get("announcements") or [],
    }
    _save_json("notifications.json", payload)
    return get_notifications()


def get_setting(key: str = "smtp") -> Optional[dict]:
    if key == "smtp":
        raw = _load_json("smtp_settings.json", {})
        return dict(raw) if isinstance(raw, dict) else None
    raw = _load_json("settings.json", {})
    if isinstance(raw, dict):
        entry = raw.get(key)
        return dict(entry) if isinstance(entry, dict) else None
    return None


def save_setting(key: str, data: dict) -> None:
    if key == "smtp":
        _save_json("smtp_settings.json", dict(data))
        return
    settings = _load_json("settings.json", {})
    if not isinstance(settings, dict):
        settings = {}
    settings[key] = dict(data)
    _save_json("settings.json", settings)


def migrate_bundled_data_if_needed() -> None:
    """打包版首次运行：若安装目录含 center_server/data 则复制到用户数据目录。"""
    from config import BUNDLED_DATA_DIR, CENTER_DIR, is_packaged_build

    if not is_packaged_build() or DATA_DIR == BUNDLED_DATA_DIR:
        return
    bundled = CENTER_DIR / "data"
    if bundled == DATA_DIR or not bundled.is_dir():
        return
    if (_path("users.json").is_file() or _path("admins.json").is_file()):
        return
    if not any(bundled.iterdir()):
        return
    with _lock:
        for item in bundled.iterdir():
            dest = DATA_DIR / item.name
            if item.is_dir():
                if dest.exists():
                    shutil.copytree(item, dest, dirs_exist_ok=True)
                else:
                    shutil.copytree(item, dest)
            elif item.is_file() and not dest.is_file():
                shutil.copy2(item, dest)
    print(f"[center] 已从安装目录迁移数据到 {DATA_DIR}")

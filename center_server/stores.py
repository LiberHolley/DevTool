"""在线用户、管理员、消息、通知存储。"""

import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from auth_util import (
    create_session_entry,
    hash_password,
    new_token,
    validate_session_entry,
    verify_password,
)
from config import (
    ADMIN_SESSION_TTL_SECONDS,
    DATA_DIR,
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USERNAME,
    MIN_PASSWORD_LEN,
    SESSION_TTL_SECONDS,
)
from email_verify import issue_code, normalize_email, validate_email, verify_code
from storage import load_json, update_json
import avatars

USERS_FILE = DATA_DIR / "users.json"
ADMINS_FILE = DATA_DIR / "admins.json"
USER_SESSIONS_FILE = DATA_DIR / "user_sessions.json"
ADMIN_SESSIONS_FILE = DATA_DIR / "admin_sessions.json"
MESSAGES_FILE = DATA_DIR / "messages.json"
NOTIFICATIONS_FILE = DATA_DIR / "notifications.json"


def init_stores() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _ensure_default_admin()


def _ensure_default_admin() -> None:
    data = load_json(ADMINS_FILE, {"admins": []})
    admins = data.get("admins") or []
    if not any(a.get("username") == DEFAULT_ADMIN_USERNAME for a in admins):
        admins.append({
            "id": str(uuid.uuid4()),
            "username": DEFAULT_ADMIN_USERNAME,
            "password_hash": hash_password(DEFAULT_ADMIN_PASSWORD),
            "role": "super",
            "created_at": datetime.now().isoformat(),
        })
        update_json(ADMINS_FILE, {"admins": []}, lambda _: {"admins": admins})


def _public_user(user: dict) -> dict:
    uid = user["id"]
    return {
        "id": uid,
        "email": user.get("email"),
        "nickname": user.get("nickname"),
        "status": user.get("status", "active"),
        "created_at": user.get("created_at"),
        "last_login_at": user.get("last_login_at"),
        "email_verified": bool(user.get("email_verified")),
        "has_avatar": avatars.user_has_avatar(uid),
    }


def _nickname_taken(users: list, nickname: str, *, exclude_id: Optional[str] = None) -> bool:
    key = (nickname or "").strip()
    if not key:
        return False
    for u in users:
        if not isinstance(u, dict):
            continue
        if exclude_id and u.get("id") == exclude_id:
            continue
        if u.get("status") == "deleted":
            continue
        if (u.get("nickname") or "").strip() == key:
            return True
    return False


def _email_taken(users: list, email: str, *, exclude_id: Optional[str] = None) -> bool:
    """邮箱是否与正常或已禁用账户冲突（已注销账户不占坑）。"""
    key = normalize_email(email or "")
    if not key:
        return False
    for u in users:
        if not isinstance(u, dict):
            continue
        if exclude_id and u.get("id") == exclude_id:
            continue
        if u.get("status") == "deleted":
            continue
        if normalize_email(u.get("email", "")) == key:
            return True
    return False


def _find_user_by_email(users: list, email: str) -> Optional[dict]:
    """按邮箱查找账户，跳过已注销记录。"""
    key = normalize_email(validate_email(email))
    for u in users:
        if not isinstance(u, dict):
            continue
        if u.get("status") == "deleted":
            continue
        if normalize_email(u.get("email", "")) == key:
            return u
    return None


def nickname_available(nickname: str) -> bool:
    users = load_json(USERS_FILE, {"users": []}).get("users") or []
    return not _nickname_taken(users, (nickname or "").strip())


def assert_nickname_available(nickname: str) -> None:
    if not nickname_available(nickname):
        raise ValueError("昵称已被使用")


def email_available(email: str) -> bool:
    users = load_json(USERS_FILE, {"users": []}).get("users") or []
    return not _email_taken(users, validate_email(email))


def assert_email_available(email: str) -> None:
    if not email_available(email):
        raise ValueError("该邮箱已注册")


def lookup_user(*, email: str = "", user_id: str = "") -> Optional[dict]:
    users = load_json(USERS_FILE, {"users": []}).get("users") or []
    if email:
        user = _find_user_by_email(users, email)
        return _public_user(user) if user else None
    if user_id:
        user = _find_user(users, id=(user_id or "").strip())
        if user and user.get("status") == "deleted":
            return None
        return _public_user(user) if user else None
    return None


def central_user_exists(user_id: str) -> bool:
    user_id = (user_id or "").strip()
    if not user_id:
        return False
    users = load_json(USERS_FILE, {"users": []}).get("users") or []
    user = _find_user(users, id=user_id)
    return user is not None and user.get("status") != "deleted"


def _find_user(users: list, **kwargs) -> Optional[dict]:
    for u in users:
        if not isinstance(u, dict):
            continue
        match = True
        for k, v in kwargs.items():
            if k == "email":
                if normalize_email(u.get("email", "")) != normalize_email(v):
                    match = False
                    break
            elif u.get(k) != v:
                match = False
                break
        if match:
            return u
    return None


# --- 用户注册 ---

def request_register(email: str, nickname: str, password: str) -> dict:
    email = validate_email(email)
    nickname = (nickname or "").strip()
    if not nickname:
        raise ValueError("昵称不能为空")
    if len(nickname) > 40:
        raise ValueError("昵称过长")
    if len(password or "") < MIN_PASSWORD_LEN:
        raise ValueError(f"密码至少 {MIN_PASSWORD_LEN} 位")

    data = load_json(USERS_FILE, {"users": []})
    users = data.get("users") or []
    if _email_taken(users, email):
        raise ValueError("该邮箱已注册")
    if _nickname_taken(users, nickname):
        raise ValueError("昵称已被使用")

    return issue_code(
        DATA_DIR,
        email,
        purpose="register",
        payload={"email": email, "nickname": nickname, "password": password},
    )


def confirm_register(email: str, code: str) -> dict:
    payload = verify_code(DATA_DIR, email, code, purpose="register")
    if not payload:
        raise ValueError("验证码无效或已过期")

    email = validate_email(payload["email"])
    nickname = payload["nickname"]
    password = payload["password"]

    user_id = str(uuid.uuid4())
    user = {
        "id": user_id,
        "email": email,
        "nickname": nickname,
        "password_hash": hash_password(password),
        "status": "active",
        "email_verified": True,
        "created_at": datetime.now().isoformat(),
        "last_login_at": None,
    }

    def mutator(data):
        users = data.get("users") or []
        if _email_taken(users, email):
            raise ValueError("该邮箱已注册")
        if _nickname_taken(users, nickname):
            raise ValueError("昵称已被使用")
        users.append(user)
        data["users"] = users
        return data

    update_json(USERS_FILE, {"users": []}, mutator)
    return _create_user_session(user)


def _create_user_session(user: dict) -> dict:
    token, entry = create_session_entry(user["id"], SESSION_TTL_SECONDS, kind="user")

    def mutator(data):
        if not isinstance(data, dict):
            data = {}
        data[token] = entry
        return data

    update_json(USER_SESSIONS_FILE, {}, mutator)

    def touch_login(data):
        users = data.get("users") or []
        for u in users:
            if u.get("id") == user["id"]:
                u["last_login_at"] = datetime.now().isoformat()
        data["users"] = users
        return data

    update_json(USERS_FILE, {"users": []}, touch_login)
    return {"token": token, "user": _public_user(user), "expires_in": SESSION_TTL_SECONDS}


def login_user(*, email: str = "", nickname: str = "", password: str = "") -> dict:
    data = load_json(USERS_FILE, {"users": []})
    users = data.get("users") or []
    user = None
    if email:
        user = _find_user_by_email(users, email)
    elif nickname:
        key = nickname.strip()
        matches = [
            u for u in users
            if (u.get("nickname") or "").strip() == key
            and u.get("status") != "deleted"
        ]
        if len(matches) > 1:
            raise ValueError("存在多个同名账号")
        user = matches[0] if matches else None
    if not user:
        raise ValueError("账号不存在")
    if user.get("status") == "disabled":
        raise ValueError("账号已被禁用")
    if user.get("status") == "deleted":
        raise ValueError("账号已注销")
    if not verify_password(password or "", user.get("password_hash", "")):
        raise ValueError("密码错误")
    return _create_user_session(user)


def update_user_nickname(user_id: str, email: str, nickname: str) -> dict:
    user_id = (user_id or "").strip()
    email = validate_email(email)
    nickname = (nickname or "").strip()
    if not nickname:
        raise ValueError("昵称不能为空")
    if len(nickname) > 40:
        raise ValueError("昵称过长")

    data = load_json(USERS_FILE, {"users": []})
    users = data.get("users") or []
    user = _find_user(users, id=user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    if user.get("status") == "disabled":
        raise ValueError("账号已被禁用")
    if _nickname_taken(users, nickname, exclude_id=user_id):
        raise ValueError("昵称已被使用")

    def mutator(d):
        for u in d.get("users") or []:
            if u.get("id") == user_id:
                u["nickname"] = nickname
                u["updated_at"] = datetime.now().isoformat()
        return d

    update_json(USERS_FILE, {"users": []}, mutator)
    refreshed = load_json(USERS_FILE, {"users": []}).get("users") or []
    updated = _find_user(refreshed, id=user_id)
    return _public_user(updated)


def logout_user(token: str) -> None:
    if not token:
        return

    def mutator(data):
        if isinstance(data, dict):
            data.pop(token, None)
        return data

    update_json(USER_SESSIONS_FILE, {}, mutator)


def validate_user_token(token: str) -> Optional[dict]:
    if not token:
        return None
    data = load_json(USER_SESSIONS_FILE, {})
    entry = data.get(token) if isinstance(data, dict) else None
    user_id = validate_session_entry(entry, kind="user")
    if not user_id:
        return None

    def touch(data):
        if isinstance(data, dict) and token in data:
            data[token]["last_seen"] = entry["last_seen"]
        return data

    update_json(USER_SESSIONS_FILE, {}, touch)

    users_data = load_json(USERS_FILE, {"users": []})
    user = _find_user(users_data.get("users") or [], id=user_id)
    if not user or user.get("status") in ("deleted", "disabled"):
        return None
    return _public_user(user)


def set_user_avatar(user_id: str, email: str, raw: bytes) -> dict:
    user_id = (user_id or "").strip()
    email = validate_email(email)
    data = load_json(USERS_FILE, {"users": []})
    users = data.get("users") or []
    user = _find_user(users, id=user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    if user.get("status") == "disabled":
        raise ValueError("账号已被禁用")
    avatars.set_avatar(user_id, raw)
    return _public_user(user)


def delete_user_avatar(user_id: str, email: str) -> dict:
    user_id = (user_id or "").strip()
    email = validate_email(email)
    data = load_json(USERS_FILE, {"users": []})
    users = data.get("users") or []
    user = _find_user(users, id=user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    avatars.delete_avatar(user_id)
    return _public_user(user)


def deactivate_user(user_id: str, password: str) -> None:
    data = load_json(USERS_FILE, {"users": []})
    user = _find_user(data.get("users") or [], id=user_id)
    if not user:
        raise ValueError("账号不存在")
    if not verify_password(password, user.get("password_hash", "")):
        raise ValueError("密码错误")

    def mutator(d):
        for u in d.get("users") or []:
            if u.get("id") == user_id:
                u["status"] = "deleted"
                u["deleted_at"] = datetime.now().isoformat()
        return d

    update_json(USERS_FILE, {"users": []}, mutator)
    avatars.delete_avatar(user_id)


# --- 消息转发 ---

def send_message(from_user_id: str, to_user_id: str, content: str, *, msg_type: str = "text") -> dict:
    content = (content or "").strip()
    if not content:
        raise ValueError("消息不能为空")
    if len(content) > 8000:
        raise ValueError("消息过长")

    users_data = load_json(USERS_FILE, {"users": []})
    to_user = _find_user(users_data.get("users") or [], id=to_user_id)
    if not to_user or to_user.get("status") != "active":
        raise ValueError("接收方不存在")

    msg = {
        "id": str(uuid.uuid4()),
        "from_user_id": from_user_id,
        "to_user_id": to_user_id,
        "type": msg_type,
        "content": content,
        "created_at": datetime.now().isoformat(),
        "read": False,
    }

    def mutator(data):
        if not isinstance(data, dict):
            data = {"messages": []}
        msgs = data.get("messages") or []
        msgs.append(msg)
        data["messages"] = msgs[-5000:]
        return data

    update_json(MESSAGES_FILE, {"messages": []}, mutator)
    return msg


def list_user_messages(user_id: str, *, limit: int = 50) -> list:
    data = load_json(MESSAGES_FILE, {"messages": []})
    msgs = data.get("messages") or []
    relevant = [
        m for m in msgs
        if m.get("to_user_id") == user_id or m.get("from_user_id") == user_id
    ]
    return list(reversed(relevant[-limit:]))


# --- 通知 ---

def get_notifications() -> dict:
    return load_json(NOTIFICATIONS_FILE, {
        "update": {"enabled": False, "version": "", "title": "", "body": "", "download_url": ""},
        "announcements": [],
    })


def set_notifications(payload: dict) -> dict:
    current = get_notifications()
    if "update" in payload:
        current["update"] = {**current.get("update", {}), **payload["update"]}
    if "announcements" in payload:
        current["announcements"] = payload["announcements"]
    update_json(NOTIFICATIONS_FILE, current, lambda _: current)
    return current


# --- 管理员 ---

def admin_login(username: str, password: str) -> dict:
    data = load_json(ADMINS_FILE, {"admins": []})
    admin = None
    for a in data.get("admins") or []:
        if a.get("username") == (username or "").strip():
            admin = a
            break
    if not admin or not verify_password(password or "", admin.get("password_hash", "")):
        raise ValueError("用户名或密码错误")

    token, entry = create_session_entry(admin["id"], ADMIN_SESSION_TTL_SECONDS, kind="admin")

    def mutator(d):
        if not isinstance(d, dict):
            d = {}
        d[token] = entry
        return d

    update_json(ADMIN_SESSIONS_FILE, {}, mutator)
    return {
        "token": token,
        "admin": {"id": admin["id"], "username": admin["username"], "role": admin.get("role", "admin")},
        "expires_in": ADMIN_SESSION_TTL_SECONDS,
    }


def validate_admin_token(token: str) -> Optional[dict]:
    if not token:
        return None
    data = load_json(ADMIN_SESSIONS_FILE, {})
    entry = data.get(token) if isinstance(data, dict) else None
    admin_id = validate_session_entry(entry, kind="admin")
    if not admin_id:
        return None

    def touch(d):
        if isinstance(d, dict) and token in d:
            d[token]["last_seen"] = entry["last_seen"]
        return d

    update_json(ADMIN_SESSIONS_FILE, {}, touch)

    admins = load_json(ADMINS_FILE, {"admins": []}).get("admins") or []
    for a in admins:
        if a.get("id") == admin_id:
            return {"id": a["id"], "username": a["username"], "role": a.get("role", "admin")}
    return None


def list_admins() -> list:
    data = load_json(ADMINS_FILE, {"admins": []})
    return [
        {"id": a["id"], "username": a["username"], "role": a.get("role", "admin"), "created_at": a.get("created_at")}
        for a in data.get("admins") or []
    ]


def create_admin(username: str, password: str, *, role: str = "admin") -> dict:
    username = (username or "").strip()
    if not username:
        raise ValueError("用户名不能为空")
    if len(password or "") < MIN_PASSWORD_LEN:
        raise ValueError(f"密码至少 {MIN_PASSWORD_LEN} 位")

    admin = {
        "id": str(uuid.uuid4()),
        "username": username,
        "password_hash": hash_password(password),
        "role": role,
        "created_at": datetime.now().isoformat(),
    }

    def mutator(data):
        admins = data.get("admins") or []
        if any(a.get("username") == username for a in admins):
            raise ValueError("用户名已存在")
        admins.append(admin)
        data["admins"] = admins
        return data

    update_json(ADMINS_FILE, {"admins": []}, mutator)
    return {"id": admin["id"], "username": admin["username"], "role": admin.get("role", "admin")}


def delete_admin(admin_id: str, *, current_admin_id: str) -> None:
    if admin_id == current_admin_id:
        raise ValueError("不能删除当前登录的管理员")

    def mutator(data):
        admins = data.get("admins") or []
        target = next((a for a in admins if a.get("id") == admin_id), None)
        if not target:
            raise ValueError("管理员不存在")
        if target.get("username") == DEFAULT_ADMIN_USERNAME:
            raise ValueError("不能删除默认超级管理员")
        data["admins"] = [a for a in admins if a.get("id") != admin_id]
        return data

    update_json(ADMINS_FILE, {"admins": []}, mutator)


def admin_list_users() -> list:
    data = load_json(USERS_FILE, {"users": []})
    return [_public_user(u) for u in data.get("users") or []]


def admin_set_user_status(user_id: str, status: str) -> dict:
    if status not in ("active", "disabled"):
        raise ValueError("无效状态")

    found: dict = {}

    def mutator(data):
        for u in data.get("users") or []:
            if u.get("id") == user_id:
                u["status"] = status
                u["status_updated_at"] = datetime.now().isoformat()
                found.clear()
                found.update(u)
                break
        if not found:
            raise ValueError("用户不存在")
        return data

    update_json(USERS_FILE, {"users": []}, mutator)
    return _public_user(found)


def _verify_admin_password(admin_id: str, password: str) -> None:
    admins = load_json(ADMINS_FILE, {"admins": []}).get("admins") or []
    admin = next((a for a in admins if a.get("id") == admin_id), None)
    if not admin:
        raise ValueError("管理员不存在")
    if not verify_password(password or "", admin.get("password_hash", "")):
        raise ValueError("管理员密码错误")


def _revoke_user_sessions(user_id: str) -> None:
    def mutator(data):
        if not isinstance(data, dict):
            return {}
        return {
            k: v for k, v in data.items()
            if not (isinstance(v, dict) and v.get("user_id") == user_id)
        }

    update_json(USER_SESSIONS_FILE, {}, mutator)


def admin_delete_user(user_id: str, *, admin_id: str, admin_password: str) -> None:
    _verify_admin_password(admin_id, admin_password)

    found = False

    def mutator(data):
        nonlocal found
        users = data.get("users") or []
        kept = [u for u in users if u.get("id") != user_id]
        if len(kept) == len(users):
            raise ValueError("用户不存在")
        found = True
        data["users"] = kept
        return data

    update_json(USERS_FILE, {"users": []}, mutator)
    if found:
        _revoke_user_sessions(user_id)


def admin_list_messages(limit: int = 200) -> list:
    data = load_json(MESSAGES_FILE, {"messages": []})
    msgs = data.get("messages") or []
    users = {u["id"]: u for u in load_json(USERS_FILE, {"users": []}).get("users") or []}

    out = []
    for m in reversed(msgs[-limit:]):
        fr = users.get(m.get("from_user_id"), {})
        to = users.get(m.get("to_user_id"), {})
        out.append({
            **m,
            "from_nickname": fr.get("nickname"),
            "from_email": fr.get("email"),
            "to_nickname": to.get("nickname"),
            "to_email": to.get("email"),
        })
    return out


def admin_stats() -> dict:
    users = load_json(USERS_FILE, {"users": []}).get("users") or []
    active = sum(1 for u in users if u.get("status") == "active")
    disabled = sum(1 for u in users if u.get("status") == "disabled")
    deleted = sum(1 for u in users if u.get("status") == "deleted")
    msgs = load_json(MESSAGES_FILE, {"messages": []}).get("messages") or []
    sessions = load_json(USER_SESSIONS_FILE, {})
    online = 0
    if isinstance(sessions, dict):
        import time
        now = time.time()
        for entry in sessions.values():
            if isinstance(entry, dict) and entry.get("expires_at", 0) > now:
                online += 1
    return {
        "users_total": len(users),
        "users_active": active,
        "users_disabled": disabled,
        "users_deleted": deleted,
        "messages_total": len(msgs),
        "sessions_active": online,
        "admins_total": len(load_json(ADMINS_FILE, {"admins": []}).get("admins") or []),
    }

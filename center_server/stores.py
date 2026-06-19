"""在线用户、管理员、消息、通知存储。"""

import uuid
from datetime import datetime
from typing import Optional

from auth_util import (
    create_session_entry,
    hash_password,
    validate_session_entry,
    verify_password,
)
from config import (
    ADMIN_SESSION_TTL_SECONDS,
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_ADMIN_USERNAME,
    MIN_PASSWORD_LEN,
    SESSION_TTL_SECONDS,
)
import db_repos
from email_verify import issue_code, normalize_email, validate_email, verify_code
import avatars
import presence


def init_stores() -> None:
    db_repos.migrate_bundled_data_if_needed()
    _ensure_default_admin()


def _ensure_default_admin() -> None:
    if db_repos.find_admin_by_username(DEFAULT_ADMIN_USERNAME):
        return
    admin = {
        "id": str(uuid.uuid4()),
        "username": DEFAULT_ADMIN_USERNAME,
        "password_hash": hash_password(DEFAULT_ADMIN_PASSWORD),
        "role": "super",
        "created_at": datetime.now().isoformat(),
    }
    db_repos.insert_admin(admin)


def _public_user(user: dict, *, include_presence: bool = False) -> dict:
    uid = user["id"]
    payload = {
        "id": uid,
        "email": user.get("email"),
        "nickname": user.get("nickname"),
        "status": presence.normalize_account_status(user.get("status", "active")),
        "created_at": user.get("created_at"),
        "last_login_at": user.get("last_login_at"),
        "email_verified": bool(user.get("email_verified")),
        "has_avatar": avatars.user_has_avatar(uid),
    }
    if include_presence:
        payload.update({
            "presence_status": presence.resolve_presence_status(user),
            "last_heartbeat_at": user.get("last_heartbeat_at"),
            "usage_seconds": int(user.get("usage_seconds") or 0),
            "usage_time_text": presence.format_usage_seconds(int(user.get("usage_seconds") or 0)),
            "client_instance_id": user.get("last_client_instance_id") or "",
        })
    return payload


def nickname_available(nickname: str) -> bool:
    return not db_repos.nickname_taken((nickname or "").strip())


def assert_nickname_available(nickname: str) -> None:
    if not nickname_available(nickname):
        raise ValueError("昵称已被使用")


def email_available(email: str) -> bool:
    return not db_repos.email_taken(validate_email(email))


def assert_email_available(email: str) -> None:
    if not email_available(email):
        raise ValueError("该邮箱已注册")


def lookup_user(*, email: str = "", user_id: str = "") -> Optional[dict]:
    if email:
        user = db_repos.find_user_by_email(normalize_email(validate_email(email)))
        return _public_user(user) if user else None
    if user_id:
        user = db_repos.find_user_by_id((user_id or "").strip())
        if not user or user.get("status") == "deleted":
            return None
        return _public_user(user)
    return None


def central_user_exists(user_id: str) -> bool:
    user_id = (user_id or "").strip()
    if not user_id:
        return False
    user = db_repos.find_user_by_id(user_id)
    return user is not None and user.get("status") != "deleted"


def request_register(email: str, nickname: str, password: str) -> dict:
    email = validate_email(email)
    nickname = (nickname or "").strip()
    if not nickname:
        raise ValueError("昵称不能为空")
    if len(nickname) > 40:
        raise ValueError("昵称过长")
    if len(password or "") < MIN_PASSWORD_LEN:
        raise ValueError(f"密码至少 {MIN_PASSWORD_LEN} 位")
    if db_repos.email_taken(email):
        raise ValueError("该邮箱已注册")
    if db_repos.nickname_taken(nickname):
        raise ValueError("昵称已被使用")
    return issue_code(
        email,
        purpose="register",
        payload={"email": email, "nickname": nickname, "password": password},
    )


def confirm_register(email: str, code: str) -> dict:
    payload = verify_code(email, code, purpose="register")
    if not payload:
        raise ValueError("验证码无效或已过期")

    email = validate_email(payload["email"])
    nickname = payload["nickname"]
    password = payload["password"]

    if db_repos.email_taken(email):
        raise ValueError("该邮箱已注册")
    if db_repos.nickname_taken(nickname):
        raise ValueError("昵称已被使用")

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
    db_repos.insert_user(user)
    return _create_user_session(user)


def _create_user_session(user: dict) -> dict:
    token, entry = create_session_entry(user["id"], SESSION_TTL_SECONDS, kind="user")
    db_repos.save_user_session(token, entry)
    db_repos.update_user_fields(user["id"], last_login_at=datetime.now().isoformat())
    return {"token": token, "user": _public_user(user), "expires_in": SESSION_TTL_SECONDS}


def login_user(*, email: str = "", nickname: str = "", password: str = "") -> dict:
    user = None
    if email:
        user = db_repos.find_user_by_email(normalize_email(validate_email(email)))
    elif nickname:
        matches = db_repos.find_users_by_nickname(nickname.strip())
        if len(matches) > 1:
            raise ValueError("存在多个同名账号")
        user = matches[0] if matches else None
    if not user:
        raise ValueError("账号不存在")
    if user.get("status") in ("disabled", "frozen"):
        raise ValueError("账号已冻结")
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

    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    if user.get("status") in ("disabled", "frozen"):
        raise ValueError("账号已冻结")
    if db_repos.nickname_taken(nickname, exclude_id=user_id):
        raise ValueError("昵称已被使用")

    updated = db_repos.update_user_fields(
        user_id,
        nickname=nickname,
        updated_at=datetime.now().isoformat(),
    )
    return _public_user(updated)


def logout_user(token: str) -> None:
    if token:
        db_repos.delete_user_session(token)


def validate_user_token(token: str) -> Optional[dict]:
    if not token:
        return None
    entry = db_repos.get_user_session(token)
    user_id = validate_session_entry(entry, kind="user")
    if not user_id:
        return None
    db_repos.touch_user_session(token, entry["last_seen"])
    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") in ("deleted", "disabled", "frozen"):
        return None
    return _public_user(user)


def set_user_avatar(user_id: str, email: str, raw: bytes) -> dict:
    user_id = (user_id or "").strip()
    email = validate_email(email)
    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    if user.get("status") in ("disabled", "frozen"):
        raise ValueError("账号已冻结")
    avatars.set_avatar(user_id, raw)
    return _public_user(user)


def delete_user_avatar(user_id: str, email: str) -> dict:
    user_id = (user_id or "").strip()
    email = validate_email(email)
    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    avatars.delete_avatar(user_id)
    return _public_user(user)


def deactivate_user(user_id: str, password: str) -> None:
    user = db_repos.find_user_by_id(user_id)
    if not user:
        raise ValueError("账号不存在")
    if not verify_password(password, user.get("password_hash", "")):
        raise ValueError("密码错误")
    db_repos.update_user_fields(
        user_id,
        status="deleted",
        deleted_at=datetime.now().isoformat(),
    )
    avatars.delete_avatar(user_id)


def send_message(from_user_id: str, to_user_id: str, content: str, *, msg_type: str = "text") -> dict:
    content = (content or "").strip()
    if not content:
        raise ValueError("消息不能为空")
    if len(content) > 8000:
        raise ValueError("消息过长")

    to_user = db_repos.find_user_by_id(to_user_id)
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
    db_repos.insert_message(msg)
    return msg


def list_user_messages(user_id: str, *, limit: int = 50) -> list:
    return db_repos.list_messages_for_user(user_id, limit=limit)


def get_notifications() -> dict:
    return db_repos.get_notifications()


def set_notifications(payload: dict) -> dict:
    current = get_notifications()
    if "update" in payload:
        current["update"] = {**current.get("update", {}), **payload["update"]}
    if "announcements" in payload:
        current["announcements"] = payload["announcements"]
    return db_repos.save_notifications(current)


def admin_login(username: str, password: str) -> dict:
    admin = db_repos.find_admin_by_username(username)
    if not admin or not verify_password(password or "", admin.get("password_hash", "")):
        raise ValueError("用户名或密码错误")

    token, entry = create_session_entry(admin["id"], ADMIN_SESSION_TTL_SECONDS, kind="admin")
    db_repos.save_admin_session(token, entry)
    return {
        "token": token,
        "admin": {"id": admin["id"], "username": admin["username"], "role": admin.get("role", "admin")},
        "expires_in": ADMIN_SESSION_TTL_SECONDS,
    }


def validate_admin_token(token: str) -> Optional[dict]:
    if not token:
        return None
    entry = db_repos.get_admin_session(token)
    admin_id = validate_session_entry(entry, kind="admin")
    if not admin_id:
        return None
    db_repos.touch_admin_session(token, entry["last_seen"])
    admin = db_repos.find_admin_by_id(admin_id)
    if not admin:
        return None
    return {"id": admin["id"], "username": admin["username"], "role": admin.get("role", "admin")}


def list_admins() -> list:
    return [
        {"id": a["id"], "username": a["username"], "role": a.get("role", "admin"), "created_at": a.get("created_at")}
        for a in db_repos.list_admins()
    ]


def create_admin(username: str, password: str, *, role: str = "admin") -> dict:
    username = (username or "").strip()
    if not username:
        raise ValueError("用户名不能为空")
    if len(password or "") < MIN_PASSWORD_LEN:
        raise ValueError(f"密码至少 {MIN_PASSWORD_LEN} 位")
    if db_repos.admin_username_taken(username):
        raise ValueError("用户名已存在")

    admin = {
        "id": str(uuid.uuid4()),
        "username": username,
        "password_hash": hash_password(password),
        "role": role,
        "created_at": datetime.now().isoformat(),
    }
    db_repos.insert_admin(admin)
    return {"id": admin["id"], "username": admin["username"], "role": admin.get("role", "admin")}


def delete_admin(admin_id: str, *, current_admin_id: str) -> None:
    if admin_id == current_admin_id:
        raise ValueError("不能删除当前登录的管理员")
    admin = db_repos.find_admin_by_id(admin_id)
    if not admin:
        raise ValueError("管理员不存在")
    if admin.get("username") == DEFAULT_ADMIN_USERNAME:
        raise ValueError("不能删除默认超级管理员")
    db_repos.delete_admin(admin_id)


def admin_list_users() -> list:
    return [_public_user(u, include_presence=True) for u in db_repos.list_users()]


def record_presence_heartbeat(
    user_id: str,
    email: str,
    *,
    client_instance_id: str = "",
    app_version: str = "",
    interval_seconds: int = 0,
) -> dict:
    from config import HEARTBEAT_INTERVAL_SECONDS

    user_id = (user_id or "").strip()
    email = normalize_email(validate_email(email))
    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if normalize_email(user.get("email", "")) != email:
        raise ValueError("邮箱与账号不匹配")
    if presence.account_is_frozen(user):
        raise ValueError("账号已冻结")

    now = datetime.now().isoformat()
    interval = interval_seconds or HEARTBEAT_INTERVAL_SECONDS
    usage_delta = presence.compute_usage_delta(
        user.get("last_heartbeat_at") or "",
        interval,
    )
    usage_seconds = int(user.get("usage_seconds") or 0) + usage_delta

    updated = db_repos.update_user_fields(
        user_id,
        last_heartbeat_at=now,
        usage_seconds=usage_seconds,
        last_client_instance_id=(client_instance_id or "").strip()[:128],
        last_app_version=(app_version or "").strip()[:64],
        last_heartbeat_interval=int(interval),
    )
    if not updated:
        raise ValueError("账号不存在")
    return {
        "ok": True,
        "presence_status": presence.resolve_presence_status(updated),
        "usage_seconds": usage_seconds,
        "usage_time_text": presence.format_usage_seconds(usage_seconds),
        "last_heartbeat_at": now,
    }


def get_presence_for_user(user_id: str, email: str = "") -> dict:
    user_id = (user_id or "").strip()
    user = db_repos.find_user_by_id(user_id)
    if not user or user.get("status") == "deleted":
        raise ValueError("账号不存在")
    if email:
        if normalize_email(user.get("email", "")) != normalize_email(validate_email(email)):
            raise ValueError("邮箱与账号不匹配")
    pub = _public_user(user, include_presence=True)
    return {
        "user_id": pub["id"],
        "account_status": pub["status"],
        "presence_status": pub["presence_status"],
        "usage_seconds": pub["usage_seconds"],
        "usage_time_text": pub["usage_time_text"],
        "last_heartbeat_at": pub.get("last_heartbeat_at"),
        "last_login_at": pub.get("last_login_at"),
    }


def admin_set_user_status(user_id: str, status: str) -> dict:
    status = (status or "").strip()
    if status == "disabled":
        status = "frozen"
    if status not in ("active", "frozen"):
        raise ValueError("无效状态")
    user = db_repos.find_user_by_id(user_id)
    if not user:
        raise ValueError("用户不存在")
    stored_status = "frozen" if status == "frozen" else "active"
    updated = db_repos.update_user_fields(
        user_id,
        status=stored_status,
        status_updated_at=datetime.now().isoformat(),
    )
    return _public_user(updated, include_presence=True)


def _verify_admin_password(admin_id: str, password: str) -> None:
    admin = db_repos.find_admin_by_id(admin_id)
    if not admin:
        raise ValueError("管理员不存在")
    if not verify_password(password or "", admin.get("password_hash", "")):
        raise ValueError("管理员密码错误")


def admin_delete_user(user_id: str, *, admin_id: str, admin_password: str) -> None:
    _verify_admin_password(admin_id, admin_password)
    if not db_repos.delete_user(user_id):
        raise ValueError("用户不存在")
    db_repos.delete_user_sessions_for_user(user_id)


def admin_list_messages(limit: int = 200) -> list:
    msgs = db_repos.list_messages_recent(limit=limit)
    users = {u["id"]: u for u in db_repos.list_users()}
    out = []
    for m in msgs:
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
    user_counts = db_repos.count_users_by_status()
    return {
        "users_total": user_counts["total"],
        "users_active": user_counts["active"],
        "users_frozen": user_counts["frozen"],
        "users_disabled": user_counts["frozen"],
        "users_deleted": user_counts["deleted"],
        "messages_total": db_repos.count_messages(),
        "sessions_active": db_repos.count_active_user_sessions(),
        "admins_total": len(db_repos.list_admins()),
    }

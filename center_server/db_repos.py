"""MongoDB 各 Collection 读写封装。"""

from __future__ import annotations

import time
from datetime import datetime
from typing import Any, Optional

from bson.binary import Binary

import mongo_db

_USER_EXTRA_FIELDS = frozenset({"avatar_data", "feedback_date", "feedback_count", "avatar_updated_at"})


def _as_dict(doc: Optional[dict], *, exclude: frozenset[str] | None = None) -> Optional[dict]:
    if not doc:
        return None
    out = dict(doc)
    out.pop("_id", None)
    skip = exclude or frozenset()
    for key in skip:
        out.pop(key, None)
    return out


def _as_user(doc: Optional[dict]) -> Optional[dict]:
    return _as_dict(doc, exclude=_USER_EXTRA_FIELDS)


# --- User ---

def list_users() -> list[dict]:
    return [_as_user(d) for d in mongo_db.user_collection().find({}, {"avatar_data": 0})]


def find_user_by_id(user_id: str) -> Optional[dict]:
    return _as_user(mongo_db.user_collection().find_one({"_id": user_id}, {"avatar_data": 0}))


def find_user_by_email(email: str) -> Optional[dict]:
    return _as_user(mongo_db.user_collection().find_one(
        {"email": email, "status": {"$ne": "deleted"}},
        {"avatar_data": 0},
    ))


def find_users_by_nickname(nickname: str) -> list[dict]:
    key = (nickname or "").strip()
    return [
        _as_user(d)
        for d in mongo_db.user_collection().find(
            {"nickname": key, "status": {"$ne": "deleted"}},
            {"avatar_data": 0},
        )
    ]


def nickname_taken(nickname: str, *, exclude_id: Optional[str] = None) -> bool:
    key = (nickname or "").strip()
    if not key:
        return False
    query: dict[str, Any] = {"nickname": key, "status": {"$ne": "deleted"}}
    if exclude_id:
        query["_id"] = {"$ne": exclude_id}
    return mongo_db.user_collection().find_one(query, {"_id": 1}) is not None


def email_taken(email: str, *, exclude_id: Optional[str] = None) -> bool:
    if not email:
        return False
    query: dict[str, Any] = {"email": email, "status": {"$ne": "deleted"}}
    if exclude_id:
        query["_id"] = {"$ne": exclude_id}
    return mongo_db.user_collection().find_one(query, {"_id": 1}) is not None


def insert_user(user: dict) -> None:
    uid = user["id"]
    mongo_db.user_collection().replace_one({"_id": uid}, {"_id": uid, **user}, upsert=True)


def update_user_fields(user_id: str, **fields) -> Optional[dict]:
    if not fields:
        return find_user_by_id(user_id)
    mongo_db.user_collection().update_one({"_id": user_id}, {"$set": fields})
    return find_user_by_id(user_id)


def delete_user(user_id: str) -> bool:
    res = mongo_db.user_collection().delete_one({"_id": user_id})
    return res.deleted_count > 0


def count_users_by_status() -> dict[str, int]:
    users = list_users()
    return {
        "total": len(users),
        "active": sum(1 for u in users if u.get("status") == "active"),
        "disabled": sum(1 for u in users if u.get("status") == "disabled"),
        "deleted": sum(1 for u in users if u.get("status") == "deleted"),
    }


# --- User 头像（存在 User.avatar_data） ---

def avatar_exists(user_id: str) -> bool:
    doc = mongo_db.user_collection().find_one({"_id": user_id, "avatar_data": {"$exists": True}}, {"_id": 1})
    return doc is not None


def get_avatar_data(user_id: str) -> Optional[bytes]:
    doc = mongo_db.user_collection().find_one({"_id": user_id}, {"avatar_data": 1})
    if not doc:
        return None
    data = doc.get("avatar_data")
    if data is None:
        return None
    return bytes(data) if isinstance(data, Binary) else bytes(data)


def save_avatar(user_id: str, raw: bytes) -> None:
    mongo_db.user_collection().update_one(
        {"_id": user_id},
        {"$set": {"avatar_data": Binary(raw), "avatar_updated_at": datetime.now().isoformat()}},
    )


def delete_avatar(user_id: str) -> None:
    mongo_db.user_collection().update_one(
        {"_id": user_id},
        {"$unset": {"avatar_data": "", "avatar_updated_at": ""}},
    )


# --- User 反馈限流（存在 User.feedback_date / feedback_count） ---

def get_feedback_usage(sender_id: str) -> Optional[dict]:
    doc = mongo_db.user_collection().find_one(
        {"_id": sender_id},
        {"feedback_date": 1, "feedback_count": 1},
    )
    if not doc:
        return None
    return {
        "date": doc.get("feedback_date"),
        "count": doc.get("feedback_count"),
    }


def save_feedback_usage(sender_id: str, date: str, count: int) -> None:
    mongo_db.user_collection().update_one(
        {"_id": sender_id},
        {"$set": {"feedback_date": date, "feedback_count": count}},
    )


# --- Admin ---

def list_admins() -> list[dict]:
    return [_as_dict(d) for d in mongo_db.admin_collection().find()]


def find_admin_by_username(username: str) -> Optional[dict]:
    return _as_dict(mongo_db.admin_collection().find_one({"username": (username or "").strip()}))


def find_admin_by_id(admin_id: str) -> Optional[dict]:
    return _as_dict(mongo_db.admin_collection().find_one({"_id": admin_id}))


def insert_admin(admin: dict) -> None:
    aid = admin["id"]
    mongo_db.admin_collection().replace_one({"_id": aid}, {"_id": aid, **admin}, upsert=True)


def delete_admin(admin_id: str) -> bool:
    res = mongo_db.admin_collection().delete_one({"_id": admin_id})
    return res.deleted_count > 0


def admin_username_taken(username: str) -> bool:
    return mongo_db.admin_collection().find_one({"username": (username or "").strip()}, {"_id": 1}) is not None


# --- Session（用户 + 管理员） ---

def _session_to_entry(doc: dict) -> dict:
    return {
        "user_id": doc.get("subject_id"),
        "kind": doc.get("kind"),
        "created_at": doc.get("created_at"),
        "expires_at": doc.get("expires_at"),
        "last_seen": doc.get("last_seen"),
    }


def save_session(token: str, entry: dict) -> None:
    kind = entry.get("kind") or "user"
    mongo_db.session_collection().replace_one(
        {"_id": token},
        {
            "_id": token,
            "token": token,
            "kind": kind,
            "subject_id": entry.get("user_id") or entry.get("subject_id"),
            "created_at": entry.get("created_at"),
            "expires_at": entry.get("expires_at"),
            "last_seen": entry.get("last_seen"),
        },
        upsert=True,
    )


def get_session(token: str) -> Optional[dict]:
    doc = mongo_db.session_collection().find_one({"_id": token})
    return _session_to_entry(doc) if doc else None


def delete_session(token: str) -> None:
    mongo_db.session_collection().delete_one({"_id": token})


def touch_session(token: str, last_seen: float) -> None:
    mongo_db.session_collection().update_one({"_id": token}, {"$set": {"last_seen": last_seen}})


def delete_sessions_for_user(user_id: str) -> None:
    mongo_db.session_collection().delete_many({"kind": "user", "subject_id": user_id})


def count_active_user_sessions() -> int:
    now = time.time()
    return mongo_db.session_collection().count_documents({"kind": "user", "expires_at": {"$gt": now}})


# 兼容旧调用名
save_user_session = save_session
get_user_session = get_session
delete_user_session = delete_session
touch_user_session = touch_session
save_admin_session = save_session
get_admin_session = get_session
touch_admin_session = touch_session


# --- Message ---

def insert_message(msg: dict) -> None:
    mid = msg["id"]
    mongo_db.message_collection().insert_one({"_id": mid, **msg})
    _trim_messages(5000)


def _trim_messages(max_count: int) -> None:
    col = mongo_db.message_collection()
    total = col.estimated_document_count()
    if total <= max_count:
        return
    excess = total - max_count
    oldest = col.find({}, {"_id": 1}).sort("created_at", 1).limit(excess)
    ids = [d["_id"] for d in oldest]
    if ids:
        col.delete_many({"_id": {"$in": ids}})


def list_messages_for_user(user_id: str, *, limit: int = 50) -> list[dict]:
    col = mongo_db.message_collection()
    cursor = col.find({
        "$or": [{"from_user_id": user_id}, {"to_user_id": user_id}],
    }).sort("created_at", -1).limit(limit)
    return [_as_dict(d) for d in cursor]


def list_messages_recent(limit: int = 200) -> list[dict]:
    cursor = mongo_db.message_collection().find().sort("created_at", -1).limit(limit)
    return [_as_dict(d) for d in cursor]


def count_messages() -> int:
    return mongo_db.message_collection().estimated_document_count()


# --- EmailCode ---

def save_email_code(email: str, entry: dict) -> None:
    mongo_db.email_code_collection().replace_one(
        {"_id": email},
        {"_id": email, "email": email, **entry},
        upsert=True,
    )


def get_email_code(email: str) -> Optional[dict]:
    return _as_dict(mongo_db.email_code_collection().find_one({"_id": email}))


def delete_email_code(email: str) -> None:
    mongo_db.email_code_collection().delete_one({"_id": email})


# --- Config（notifications + smtp） ---

_DEFAULT_NOTIFICATIONS = {
    "update": {"enabled": False, "version": "", "title": "", "body": "", "download_url": ""},
    "announcements": [],
}


def get_notifications() -> dict:
    doc = mongo_db.config_collection().find_one({"_id": "notifications"})
    if not doc:
        return dict(_DEFAULT_NOTIFICATIONS)
    out = _as_dict(doc) or {}
    return {
        "update": {**_DEFAULT_NOTIFICATIONS["update"], **(out.get("update") or {})},
        "announcements": out.get("announcements") or [],
    }


def save_notifications(data: dict) -> dict:
    payload = {
        "_id": "notifications",
        "update": data.get("update") or _DEFAULT_NOTIFICATIONS["update"],
        "announcements": data.get("announcements") or [],
    }
    mongo_db.config_collection().replace_one({"_id": "notifications"}, payload, upsert=True)
    return get_notifications()


def get_setting(key: str = "smtp") -> Optional[dict]:
    return _as_dict(mongo_db.config_collection().find_one({"_id": key}))


def save_setting(key: str, data: dict) -> None:
    mongo_db.config_collection().replace_one({"_id": key}, {"_id": key, **data}, upsert=True)

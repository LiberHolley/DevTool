"""MongoDB 连接、集合访问、索引与结构迁移。"""

from __future__ import annotations

from typing import Optional

from pymongo import ASCENDING, MongoClient
from pymongo.collection import Collection
from pymongo.database import Database

from config import LEGACY_DB_NAME, MONGO_DB_NAME, MONGO_URI

# 精简后的 6 个 Collection
COL_USER = "User"
COL_ADMIN = "Admin"
COL_SESSION = "Session"
COL_MESSAGE = "Message"
COL_EMAIL_CODE = "EmailCode"
COL_CONFIG = "Config"

# 旧版集合（启动时自动合并并删除）
COL_OLD_USER_SESSION = "UserSession"
COL_OLD_ADMIN_SESSION = "AdminSession"
COL_OLD_AVATAR = "Avatar"
COL_OLD_FEEDBACK = "FeedbackUsage"
COL_OLD_NOTIFICATION = "Notification"
COL_OLD_SETTING = "Setting"
COL_LEGACY_STORES = "stores"
COL_LEGACY_AVATARS = "avatars"

_DEPRECATED_COLLECTIONS = (
    COL_OLD_USER_SESSION,
    COL_OLD_ADMIN_SESSION,
    COL_OLD_AVATAR,
    COL_OLD_FEEDBACK,
    COL_OLD_NOTIFICATION,
    COL_OLD_SETTING,
    COL_LEGACY_STORES,
    COL_LEGACY_AVATARS,
)

_client: Optional[MongoClient] = None
_db: Optional[Database] = None


def connect() -> Database:
    global _client, _db
    if _db is not None:
        return _db
    _client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
    _client.admin.command("ping")
    _db = _client[MONGO_DB_NAME]
    return _db


def ensure_connected() -> Database:
    return connect()


def close() -> None:
    global _client, _db
    if _client is not None:
        _client.close()
    _client = None
    _db = None


def user_collection() -> Collection:
    return ensure_connected()[COL_USER]


def admin_collection() -> Collection:
    return ensure_connected()[COL_ADMIN]


def session_collection() -> Collection:
    return ensure_connected()[COL_SESSION]


def message_collection() -> Collection:
    return ensure_connected()[COL_MESSAGE]


def email_code_collection() -> Collection:
    return ensure_connected()[COL_EMAIL_CODE]


def config_collection() -> Collection:
    return ensure_connected()[COL_CONFIG]


def all_export_collections() -> list[tuple[str, Collection]]:
    return [
        (COL_USER, user_collection()),
        (COL_ADMIN, admin_collection()),
        (COL_SESSION, session_collection()),
        (COL_MESSAGE, message_collection()),
        (COL_EMAIL_CODE, email_code_collection()),
        (COL_CONFIG, config_collection()),
    ]


def ensure_indexes() -> None:
    db = ensure_connected()
    db[COL_USER].create_index(
        [("email", ASCENDING)],
        unique=True,
        partialFilterExpression={"status": {"$in": ["active", "disabled"]}},
    )
    db[COL_USER].create_index([("nickname", ASCENDING)])
    db[COL_ADMIN].create_index([("username", ASCENDING)], unique=True)
    db[COL_SESSION].create_index([("kind", ASCENDING), ("subject_id", ASCENDING)])
    db[COL_SESSION].create_index([("expires_at", ASCENDING)])
    db[COL_MESSAGE].create_index([("created_at", ASCENDING)])
    db[COL_MESSAGE].create_index([("from_user_id", ASCENDING)])
    db[COL_MESSAGE].create_index([("to_user_id", ASCENDING)])
    db[COL_EMAIL_CODE].create_index([("expires_at", ASCENDING)])


def _legacy_blob(key: str) -> dict | list | None:
    db = ensure_connected()
    if COL_LEGACY_STORES not in db.list_collection_names():
        return None
    doc = db[COL_LEGACY_STORES].find_one({"_id": key})
    if not doc:
        return None
    return doc.get("data")


def _save_session(token: str, entry: dict) -> None:
    kind = entry.get("kind") or "user"
    session_collection().replace_one(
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


def migrate_legacy_stores_if_needed() -> bool:
    """stores blob → 精简 Collection（仅当 User 为空时）。"""
    if user_collection().estimated_document_count() > 0:
        return False

    migrated = False
    db = ensure_connected()

    users_blob = _legacy_blob("users")
    if isinstance(users_blob, dict):
        for u in users_blob.get("users") or []:
            uid = u.get("id")
            if uid:
                user_collection().replace_one({"_id": uid}, {"_id": uid, **u}, upsert=True)
                migrated = True

    admins_blob = _legacy_blob("admins")
    if isinstance(admins_blob, dict):
        for a in admins_blob.get("admins") or []:
            aid = a.get("id")
            if aid:
                admin_collection().replace_one({"_id": aid}, {"_id": aid, **a}, upsert=True)
                migrated = True

    for key in ("user_sessions", "admin_sessions"):
        blob = _legacy_blob(key)
        if isinstance(blob, dict):
            for token, entry in blob.items():
                if isinstance(entry, dict):
                    _save_session(token, entry)
                    migrated = True

    messages_blob = _legacy_blob("messages")
    if isinstance(messages_blob, dict):
        for m in messages_blob.get("messages") or []:
            mid = m.get("id")
            if mid:
                message_collection().replace_one({"_id": mid}, {"_id": mid, **m}, upsert=True)
                migrated = True

    notifications_blob = _legacy_blob("notifications")
    if isinstance(notifications_blob, dict):
        config_collection().replace_one(
            {"_id": "notifications"},
            {"_id": "notifications", **notifications_blob},
            upsert=True,
        )
        migrated = True

    codes_blob = _legacy_blob("email_codes")
    if isinstance(codes_blob, dict):
        for email, entry in codes_blob.items():
            if isinstance(entry, dict):
                email_code_collection().replace_one(
                    {"_id": email},
                    {"_id": email, "email": email, **entry},
                    upsert=True,
                )
                migrated = True

    smtp_blob = _legacy_blob("smtp_settings")
    if isinstance(smtp_blob, dict):
        config_collection().replace_one({"_id": "smtp"}, {"_id": "smtp", **smtp_blob}, upsert=True)
        migrated = True

    feedback_blob = _legacy_blob("feedback_usage")
    if isinstance(feedback_blob, dict):
        for sender_id, entry in feedback_blob.items():
            if isinstance(entry, dict):
                user_collection().update_one(
                    {"_id": sender_id},
                    {"$set": {
                        "feedback_date": entry.get("date"),
                        "feedback_count": int(entry.get("count") or 0),
                    }},
                )
                migrated = True

    if COL_LEGACY_AVATARS in db.list_collection_names():
        for doc in db[COL_LEGACY_AVATARS].find():
            user_id = doc.get("_id")
            data = doc.get("data")
            if user_id and data is not None:
                user_collection().update_one(
                    {"_id": user_id},
                    {"$set": {"avatar_data": data}},
                )
                migrated = True

    if migrated:
        print(f"[center] 已从旧 stores 导入到精简 Collection（库 {MONGO_DB_NAME}）")
        db[COL_LEGACY_STORES].drop()
        if COL_LEGACY_AVATARS in db.list_collection_names():
            db[COL_LEGACY_AVATARS].drop()
    return migrated


def migrate_split_collections_if_needed() -> bool:
    """10 集合旧结构 → 6 集合精简结构。"""
    db = ensure_connected()
    names = set(db.list_collection_names())
    deprecated = [n for n in _DEPRECATED_COLLECTIONS if n in names]
    if not deprecated:
        return False

    migrated = False

    if COL_OLD_USER_SESSION in names:
        for doc in db[COL_OLD_USER_SESSION].find():
            token = doc.get("_id")
            if token:
                _save_session(str(token), doc)
                migrated = True

    if COL_OLD_ADMIN_SESSION in names:
        for doc in db[COL_OLD_ADMIN_SESSION].find():
            token = doc.get("_id")
            if token:
                _save_session(str(token), doc)
                migrated = True

    if COL_OLD_AVATAR in names:
        for doc in db[COL_OLD_AVATAR].find():
            user_id = doc.get("_id")
            data = doc.get("data")
            if user_id and data is not None:
                user_collection().update_one(
                    {"_id": user_id},
                    {"$set": {"avatar_data": data}},
                )
                migrated = True

    if COL_OLD_FEEDBACK in names:
        for doc in db[COL_OLD_FEEDBACK].find():
            sender_id = doc.get("_id")
            if sender_id:
                user_collection().update_one(
                    {"_id": sender_id},
                    {"$set": {
                        "feedback_date": doc.get("date"),
                        "feedback_count": int(doc.get("count") or 0),
                    }},
                )
                migrated = True

    if COL_OLD_NOTIFICATION in names:
        doc = db[COL_OLD_NOTIFICATION].find_one({"_id": "main"})
        if doc:
            payload = dict(doc)
            payload["_id"] = "notifications"
            config_collection().replace_one({"_id": "notifications"}, payload, upsert=True)
            migrated = True

    if COL_OLD_SETTING in names:
        doc = db[COL_OLD_SETTING].find_one({"_id": "smtp"})
        if doc:
            config_collection().replace_one({"_id": "smtp"}, doc, upsert=True)
            migrated = True

    if migrated:
        print(f"[center] 已合并为精简 Collection：User / Admin / Session / Message / EmailCode / Config")
        for name in deprecated:
            if name in db.list_collection_names():
                db[name].drop()
    return migrated


def migrate_legacy_db_name_if_needed() -> bool:
    """旧库 DevToolCenterServer → DevToolCenter。"""
    if MONGO_DB_NAME == LEGACY_DB_NAME or not _client:
        return False
    if user_collection().estimated_document_count() > 0:
        return False
    old_db = _client[LEGACY_DB_NAME]
    old_cols = [c for c in old_db.list_collection_names() if not c.startswith("system")]
    if not old_cols:
        return False
    new_db = ensure_connected()
    for col_name in old_cols:
        col = old_db[col_name]
        for doc in col.find():
            new_db[col_name].replace_one({"_id": doc["_id"]}, doc, upsert=True)
    print(f"[center] MongoDB 库已从 {LEGACY_DB_NAME} 迁移到 {MONGO_DB_NAME}")
    _client.drop_database(LEGACY_DB_NAME)
    return True


def init_database() -> None:
    ensure_connected()
    migrate_legacy_db_name_if_needed()
    migrate_legacy_stores_if_needed()
    migrate_split_collections_if_needed()
    ensure_indexes()

"""Encrypted password vault — global user data, not per-project."""

import base64
import hashlib
import json
import os
import secrets
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from request_scope import get_user_data_dir, get_user_id

PBKDF2_ITERATIONS = 600000
SALT_BYTES = 16
KEY_BYTES = 32
NONCE_BYTES = 12
SESSION_TTL = 1800
MIN_PASSWORD_LEN = 6

_sessions: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def _vault_file() -> Path:
    return get_user_data_dir() / "vault.enc"


def _default_field(label: str = "字段") -> dict:
    return {"id": str(uuid.uuid4()), "label": label, "value": ""}


def _normalize_field(field: dict) -> dict:
    return {
        "id": field.get("id") or str(uuid.uuid4()),
        "label": (field.get("label") or "").strip() or "字段",
        "value": field.get("value") or "",
    }


def _normalize_entry(entry: dict) -> dict:
    now = datetime.now().isoformat()
    base = {
        "id": entry.get("id") or str(uuid.uuid4()),
        "created_at": entry.get("created_at") or now,
        "updated_at": entry.get("updated_at") or now,
    }

    if entry.get("fields"):
        fields = [_normalize_field(f) for f in entry["fields"]]
        if not fields:
            fields = [_default_field("账号"), _default_field("密码")]
        name = (entry.get("name") or entry.get("platform") or "").strip() or "未命名"
        return {
            **base,
            "name": name,
            "notes": entry.get("notes") or "",
            "fields": fields,
        }

    name = (entry.get("platform") or entry.get("name") or "").strip() or "未命名"
    fields: list[dict] = []
    if entry.get("account"):
        fields.append(_default_field("账号"))
        fields[-1]["value"] = entry["account"]
    if entry.get("password"):
        fields.append({"id": str(uuid.uuid4()), "label": "密码", "value": entry["password"]})
    if entry.get("url"):
        fields.append({"id": str(uuid.uuid4()), "label": "网址", "value": entry["url"]})
    if not fields:
        fields = [_default_field("账号"), _default_field("密码")]
    return {
        **base,
        "name": name,
        "notes": entry.get("notes") or "",
        "fields": fields,
    }


def _entry_names(session: dict, exclude_id: Optional[str] = None) -> set[str]:
    names: set[str] = set()
    for entry in session["vault"].get("entries", []):
        if exclude_id and entry.get("id") == exclude_id:
            continue
        name = (entry.get("name") or "").strip()
        if name:
            names.add(name)
    return names


def _make_unique_entry_name(session: dict, base: str = "新密码") -> str:
    names = _entry_names(session)
    if base not in names:
        return base
    index = 2
    while f"{base}{index}" in names:
        index += 1
    return f"{base}{index}"


def _assert_unique_entry_name(session: dict, name: str, exclude_id: Optional[str] = None) -> None:
    if name in _entry_names(session, exclude_id):
        raise HTTPException(400, f"平台名称「{name}」已存在，请使用其他名称")


def _default_new_entry_fields() -> list[dict]:
    return [
        {"label": "密码", "value": ""},
    ]


def _find_entry(session: dict, entry_id: str) -> dict:
    for entry in session["vault"].get("entries", []):
        if entry["id"] == entry_id:
            return entry
    raise HTTPException(404, "条目不存在")


def _derive_key(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
        dklen=KEY_BYTES,
    )


def _encrypt_blob(vault_data: dict, key: bytes, salt: bytes) -> dict:
    nonce = os.urandom(NONCE_BYTES)
    plaintext = json.dumps(vault_data, ensure_ascii=False).encode("utf-8")
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, None)
    return {
        "version": 1,
        "kdf": "pbkdf2-sha256",
        "iterations": PBKDF2_ITERATIONS,
        "salt": base64.b64encode(salt).decode("ascii"),
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "data": base64.b64encode(ciphertext).decode("ascii"),
    }


def _decrypt_blob(blob: dict, password: str) -> tuple[dict, bytes, bytes]:
    salt = base64.b64decode(blob["salt"])
    nonce = base64.b64decode(blob["nonce"])
    ciphertext = base64.b64decode(blob["data"])
    key = _derive_key(password, salt)
    try:
        plaintext = AESGCM(key).decrypt(nonce, ciphertext, None)
    except Exception:
        raise HTTPException(401, "密码库独立密码错误")
    return json.loads(plaintext.decode("utf-8")), key, salt


def _load_blob() -> Optional[dict]:
    vault_file = _vault_file()
    if not vault_file.exists():
        return None
    with open(vault_file, "r", encoding="utf-8") as f:
        return json.load(f)


def _save_blob(blob: dict) -> None:
    user_dir = get_user_data_dir()
    user_dir.mkdir(parents=True, exist_ok=True)
    with open(_vault_file(), "w", encoding="utf-8") as f:
        json.dump(blob, f, ensure_ascii=False, indent=2)


def _persist_session(token: str) -> None:
    with _lock:
        session = _sessions.get(token)
    if not session:
        raise HTTPException(401, "会话已过期，请重新解锁")
    blob = _encrypt_blob(session["vault"], session["key"], session["salt"])
    _save_blob(blob)


def _touch_session(token: str) -> dict:
    owner_id = get_user_id()
    with _lock:
        session = _sessions.get(token)
        if not session:
            raise HTTPException(401, "会话已过期，请重新解锁")
        if session.get("user_id") != owner_id:
            raise HTTPException(403, "无权访问该密码库会话")
        if time.time() > session["expires"]:
            del _sessions[token]
            raise HTTPException(401, "会话已过期，请重新解锁")
        session["expires"] = time.time() + SESSION_TTL
        return session


def _create_session(vault: dict, key: bytes, salt: bytes) -> str:
    token = secrets.token_urlsafe(32)
    with _lock:
        _sessions[token] = {
            "user_id": get_user_id(),
            "vault": vault,
            "key": key,
            "salt": salt,
            "expires": time.time() + SESSION_TTL,
        }
    return token


def _validate_master_password(password: str) -> None:
    if len(password) < MIN_PASSWORD_LEN:
        raise HTTPException(400, f"密码库独立密码至少 {MIN_PASSWORD_LEN} 个字符")


def is_initialized() -> bool:
    return _vault_file().exists()


def verify_master_password(master_password: str) -> dict:
    if not is_initialized():
        return {"verified": True, "initialized": False}
    if not (master_password or "").strip():
        raise HTTPException(400, "请输入密码库独立密码")
    blob = _load_blob()
    if not blob:
        return {"verified": True, "initialized": False}
    _decrypt_blob(blob, master_password)
    return {"verified": True, "initialized": True}


def get_status(token: Optional[str] = None) -> dict:
    unlocked = False
    entry_count = 0
    owner_id = get_user_id()
    if token:
        with _lock:
            session = _sessions.get(token)
            if (
                session
                and session.get("user_id") == owner_id
                and time.time() <= session["expires"]
            ):
                unlocked = True
                entry_count = len(session["vault"].get("entries", []))
    return {
        "initialized": is_initialized(),
        "unlocked": unlocked,
        "entry_count": entry_count,
        "session_ttl": SESSION_TTL,
    }


def setup(master_password: str) -> dict:
    if is_initialized():
        raise HTTPException(400, "密码库已初始化")
    _validate_master_password(master_password)
    salt = os.urandom(SALT_BYTES)
    key = _derive_key(master_password, salt)
    vault = {"entries": []}
    _save_blob(_encrypt_blob(vault, key, salt))
    token = _create_session(vault, key, salt)
    return {"token": token, "expires_in": SESSION_TTL}


def unlock(master_password: str) -> dict:
    blob = _load_blob()
    if not blob:
        raise HTTPException(400, "密码库尚未初始化，请先设置密码库独立密码")
    vault, key, salt = _decrypt_blob(blob, master_password)
    if "entries" not in vault:
        vault = {"entries": []}
    token = _create_session(vault, key, salt)
    return {"token": token, "expires_in": SESSION_TTL}


def lock(token: str) -> dict:
    owner_id = get_user_id()
    with _lock:
        session = _sessions.get(token)
        if session and session.get("user_id") == owner_id:
            _sessions.pop(token, None)
    return {"locked": True}


def clear_sessions_for_user(user_id: str) -> None:
    with _lock:
        tokens = [t for t, s in _sessions.items() if s.get("user_id") == user_id]
        for token in tokens:
            _sessions.pop(token, None)


def clear_all_sessions() -> None:
    owner_id = get_user_id()
    clear_sessions_for_user(owner_id)


def list_entries(token: str) -> list[dict]:
    session = _touch_session(token)
    entries = session["vault"].get("entries", [])
    normalized = [_normalize_entry(e) for e in entries]
    session["vault"]["entries"] = normalized
    return normalized


def create_entry(token: str, body: dict) -> dict:
    session = _touch_session(token)
    name = (body.get("name") or body.get("platform") or "").strip()
    if not name:
        name = _make_unique_entry_name(session)
    else:
        name = _make_unique_entry_name(session, name) if name in _entry_names(session) else name
    now = datetime.now().isoformat()
    raw_fields = body.get("fields") or _default_new_entry_fields()
    if not raw_fields:
        raw_fields = _default_new_entry_fields()
    entry = _normalize_entry({
        "id": str(uuid.uuid4()),
        "name": name,
        "notes": (body.get("notes") or "").strip(),
        "fields": raw_fields,
        "created_at": now,
        "updated_at": now,
    })
    session["vault"]["entries"].insert(0, entry)
    _persist_session(token)
    return entry


def update_entry(token: str, entry_id: str, body: dict) -> dict:
    session = _touch_session(token)
    entry = _find_entry(session, entry_id)
    if "name" in body and body["name"] is not None:
        name = body["name"].strip()
        if not name:
            raise HTTPException(400, "平台名称不能为空")
        _assert_unique_entry_name(session, name, entry_id)
        entry["name"] = name
    if "notes" in body and body["notes"] is not None:
        entry["notes"] = body["notes"].strip()
    if "fields" in body and body["fields"] is not None:
        entry["fields"] = [_normalize_field(f) for f in body["fields"]]
        if not entry["fields"]:
            entry["fields"] = [_default_field("账号"), _default_field("密码")]
    entry["updated_at"] = datetime.now().isoformat()
    normalized = _normalize_entry(entry)
    idx = next(i for i, e in enumerate(session["vault"]["entries"]) if e["id"] == entry_id)
    session["vault"]["entries"][idx] = normalized
    _persist_session(token)
    return normalized


def delete_entry(token: str, entry_id: str) -> dict:
    session = _touch_session(token)
    entries = session["vault"].get("entries", [])
    filtered = [e for e in entries if e["id"] != entry_id]
    if len(filtered) == len(entries):
        raise HTTPException(404, "条目不存在")
    session["vault"]["entries"] = filtered
    _persist_session(token)
    return {"deleted": entry_id}


def reorder_entries(token: str, entry_ids: list[str]) -> dict:
    session = _touch_session(token)
    entries = session["vault"].get("entries", [])
    by_id = {e["id"]: e for e in entries}
    if len(entry_ids) != len(entries) or set(entry_ids) != set(by_id.keys()):
        raise HTTPException(400, "条目顺序无效")
    session["vault"]["entries"] = [by_id[eid] for eid in entry_ids]
    _persist_session(token)
    return {"reordered": True, "count": len(entry_ids)}


def change_master_password(token: str, old_password: str, new_password: str) -> dict:
    session = _touch_session(token)
    _validate_master_password(new_password)
    blob = _load_blob()
    if not blob:
        raise HTTPException(400, "密码库不存在")
    try:
        _decrypt_blob(blob, old_password)
    except HTTPException:
        raise HTTPException(401, "当前密码库独立密码错误")
    salt = os.urandom(SALT_BYTES)
    key = _derive_key(new_password, salt)
    session["key"] = key
    session["salt"] = salt
    _persist_session(token)
    return {"changed": True}

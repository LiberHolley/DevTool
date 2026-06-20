"""Encrypted image gallery — global user data with independent password."""

from __future__ import annotations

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

from file_manager import IMAGE_EXTS, list_directory_entries, should_skip_file_listing
from gallery_media_meta import lookup_file_meta, media_index_summary, scan_album_media
from request_scope import get_user_data_dir, get_user_id

PBKDF2_ITERATIONS = 600000
SALT_BYTES = 16
KEY_BYTES = 32
NONCE_BYTES = 12
SESSION_TTL = 1800
MIN_PASSWORD_LEN = 6

GALLERY_MEDIA_EXTS = set(IMAGE_EXTS) | {
    ".mp4", ".webm", ".ogg", ".ogv", ".mov", ".m4v", ".mkv", ".avi",
    ".pdf",
}

_sessions: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()
_scan_lock = threading.Lock()


def _gallery_file() -> Path:
    return get_user_data_dir() / "gallery.enc"


def _derive_key(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
        dklen=KEY_BYTES,
    )


def _encrypt_blob(data: dict, key: bytes, salt: bytes) -> dict:
    nonce = os.urandom(NONCE_BYTES)
    plaintext = json.dumps(data, ensure_ascii=False).encode("utf-8")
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
        raise HTTPException(401, "图库独立密码错误")
    payload = json.loads(plaintext.decode("utf-8"))
    if "albums" not in payload:
        payload = {"albums": payload.get("galleries") or []}
    return payload, key, salt


def _load_blob() -> Optional[dict]:
    path = _gallery_file()
    if not path.exists():
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _save_blob(blob: dict) -> None:
    user_dir = get_user_data_dir()
    user_dir.mkdir(parents=True, exist_ok=True)
    with open(_gallery_file(), "w", encoding="utf-8") as f:
        json.dump(blob, f, ensure_ascii=False, indent=2)


def _persist_session(token: str) -> None:
    with _lock:
        session = _sessions.get(token)
    if not session:
        raise HTTPException(401, "会话已过期，请重新解锁")
    blob = _encrypt_blob(session["gallery"], session["key"], session["salt"])
    _save_blob(blob)


def _touch_session(token: str) -> dict:
    owner_id = get_user_id()
    with _lock:
        session = _sessions.get(token)
        if not session:
            raise HTTPException(401, "会话已过期，请重新解锁")
        if session.get("user_id") != owner_id:
            raise HTTPException(403, "无权访问该图库会话")
        if time.time() > session["expires"]:
            del _sessions[token]
            raise HTTPException(401, "会话已过期，请重新解锁")
        session["expires"] = time.time() + SESSION_TTL
        return session


def _create_session(gallery: dict, key: bytes, salt: bytes) -> str:
    token = secrets.token_urlsafe(32)
    with _lock:
        _sessions[token] = {
            "user_id": get_user_id(),
            "gallery": gallery,
            "key": key,
            "salt": salt,
            "expires": time.time() + SESSION_TTL,
        }
    return token


def _validate_master_password(password: str) -> None:
    if len(password) < MIN_PASSWORD_LEN:
        raise HTTPException(400, f"图库独立密码至少 {MIN_PASSWORD_LEN} 个字符")


def is_initialized() -> bool:
    return _gallery_file().exists()


def verify_master_password(master_password: str) -> dict:
    if not is_initialized():
        return {"verified": True, "initialized": False}
    if not (master_password or "").strip():
        raise HTTPException(400, "请输入图库独立密码")
    blob = _load_blob()
    if not blob:
        return {"verified": True, "initialized": False}
    _decrypt_blob(blob, master_password)
    return {"verified": True, "initialized": True}


def get_status(token: Optional[str] = None) -> dict:
    unlocked = False
    album_count = 0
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
                album_count = len(session["gallery"].get("albums", []))
    return {
        "initialized": is_initialized(),
        "unlocked": unlocked,
        "album_count": album_count,
        "session_ttl": SESSION_TTL,
    }


def setup(master_password: str) -> dict:
    if is_initialized():
        raise HTTPException(400, "图库已初始化")
    _validate_master_password(master_password)
    salt = os.urandom(SALT_BYTES)
    key = _derive_key(master_password, salt)
    gallery = {"albums": []}
    _save_blob(_encrypt_blob(gallery, key, salt))
    token = _create_session(gallery, key, salt)
    return {"token": token, "expires_in": SESSION_TTL}


def unlock(master_password: str) -> dict:
    blob = _load_blob()
    if not blob:
        raise HTTPException(400, "图库尚未初始化，请先设置图库独立密码")
    gallery, key, salt = _decrypt_blob(blob, master_password)
    if "albums" not in gallery:
        gallery = {"albums": []}
    token = _create_session(gallery, key, salt)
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


def change_master_password(token: str, old_password: str, new_password: str) -> dict:
    session = _touch_session(token)
    _validate_master_password(new_password)
    blob = _load_blob()
    if not blob:
        raise HTTPException(400, "图库不存在")
    try:
        _decrypt_blob(blob, old_password)
    except HTTPException:
        raise HTTPException(401, "当前图库独立密码错误")
    salt = os.urandom(SALT_BYTES)
    key = _derive_key(new_password, salt)
    session["key"] = key
    session["salt"] = salt
    _persist_session(token)
    return {"changed": True}


def _public_album(album: dict) -> dict:
    return {
        "id": album["id"],
        "name": album["name"],
        "root_path": album["root_path"],
        "created_at": album.get("created_at"),
        "updated_at": album.get("updated_at"),
        "media_index": media_index_summary(album.get("media_index")),
    }


def _start_album_media_scan(token: str, album_id: str) -> None:
    def _run() -> None:
        try:
            session = _touch_session(token)
            album = _find_album(session, album_id)
            root = Path(album["root_path"]).resolve()
            with _scan_lock:
                album["media_index"] = {
                    "scan_status": "scanning",
                    "scanned_at": album.get("media_index", {}).get("scanned_at"),
                    "files": (album.get("media_index") or {}).get("files") or {},
                }
                _persist_session(token)
            existing = (album.get("media_index") or {}).get("files") or {}
            index = scan_album_media(root, existing)
            session = _touch_session(token)
            album = _find_album(session, album_id)
            album["media_index"] = index
            album["updated_at"] = datetime.now().isoformat()
            _persist_session(token)
        except Exception:
            try:
                session = _touch_session(token)
                album = _find_album(session, album_id)
                idx = album.setdefault("media_index", {"files": {}})
                idx["scan_status"] = "error"
                _persist_session(token)
            except Exception:
                pass

    threading.Thread(
        target=_run,
        daemon=True,
        name=f"gallery-scan-{album_id[:8]}",
    ).start()


def _attach_entry_dimensions(album: dict, root: Path, entry: dict) -> dict:
    if entry.get("is_dir"):
        return entry
    path = Path(entry["path"])
    meta = lookup_file_meta(album, root, path)
    if not meta:
        return entry
    out = {**entry}
    out["width"] = int(meta.get("w") or 0)
    out["height"] = int(meta.get("h") or 0)
    return out


def _find_album(session: dict, album_id: str) -> dict:
    for album in session["gallery"].get("albums", []):
        if album["id"] == album_id:
            return album
    raise HTTPException(404, "图库不存在")


def _normalize_album(album: dict) -> dict:
    now = datetime.now().isoformat()
    root = (album.get("root_path") or "").strip()
    if not root:
        raise HTTPException(400, "请选择文件夹作为根目录")
    root_path = Path(root).resolve()
    if not root_path.exists():
        raise HTTPException(400, f"根目录不存在: {root_path}")
    if not root_path.is_dir():
        raise HTTPException(400, "根目录必须是文件夹")
    name = (album.get("name") or "").strip() or root_path.name
    return {
        "id": album.get("id") or str(uuid.uuid4()),
        "name": name[:60],
        "root_path": str(root_path),
        "created_at": album.get("created_at") or now,
        "updated_at": now,
    }


def list_albums(token: str) -> list[dict]:
    session = _touch_session(token)
    albums = session["gallery"].get("albums", [])
    return [_public_album(a) for a in albums]


def create_album(token: str, body: dict) -> dict:
    session = _touch_session(token)
    albums = session["gallery"].setdefault("albums", [])
    name = (body.get("name") or "").strip()
    for album in albums:
        if album.get("name", "").lower() == name.lower() and name:
            raise HTTPException(400, f"图库「{name}」已存在")
    entry = _normalize_album(body)
    entry["media_index"] = {"scan_status": "pending", "files": {}}
    albums.append(entry)
    _persist_session(token)
    _start_album_media_scan(token, entry["id"])
    return _public_album(entry)


def update_album(token: str, album_id: str, body: dict) -> dict:
    session = _touch_session(token)
    album = _find_album(session, album_id)
    rescan = False
    if "name" in body and body["name"] is not None:
        name = body["name"].strip()
        if not name:
            raise HTTPException(400, "名称不能为空")
        for other in session["gallery"].get("albums", []):
            if other["id"] != album_id and other.get("name", "").lower() == name.lower():
                raise HTTPException(400, f"图库「{name}」已存在")
        album["name"] = name[:60]
    if "root_path" in body and body["root_path"] is not None:
        root_path = Path(body["root_path"].strip()).resolve()
        if not root_path.exists() or not root_path.is_dir():
            raise HTTPException(400, "根目录必须是存在的文件夹")
        if str(root_path) != album.get("root_path"):
            album["root_path"] = str(root_path)
            album["media_index"] = {"scan_status": "pending", "files": {}}
            rescan = True
    album["updated_at"] = datetime.now().isoformat()
    _persist_session(token)
    if rescan:
        _start_album_media_scan(token, album_id)
    return _public_album(album)


def rescan_album(token: str, album_id: str) -> dict:
    session = _touch_session(token)
    album = _find_album(session, album_id)
    album["media_index"] = {
        "scan_status": "pending",
        "files": (album.get("media_index") or {}).get("files") or {},
    }
    album["updated_at"] = datetime.now().isoformat()
    _persist_session(token)
    _start_album_media_scan(token, album_id)
    return _public_album(album)


def delete_album(token: str, album_id: str) -> dict:
    session = _touch_session(token)
    albums = session["gallery"].get("albums", [])
    before = len(albums)
    session["gallery"]["albums"] = [a for a in albums if a["id"] != album_id]
    if len(session["gallery"]["albums"]) == before:
        raise HTTPException(404, "图库不存在")
    _persist_session(token)
    return {"deleted": album_id}


def _is_gallery_media(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in GALLERY_MEDIA_EXTS


def _resolve_album_path(album: dict, relative: str = "") -> Path:
    root = Path(album["root_path"]).resolve()
    rel = (relative or "").strip().replace("\\", "/").strip("/")
    target = (root / rel).resolve() if rel else root
    try:
        target.relative_to(root)
    except ValueError:
        raise HTTPException(403, "路径越界")
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    return target


def browse_album(token: str, album_id: str, relative: str = "") -> dict:
    session = _touch_session(token)
    album = _find_album(session, album_id)
    if not album.get("media_index"):
        album["media_index"] = {"scan_status": "pending", "files": {}}
        _persist_session(token)
        _start_album_media_scan(token, album_id)
    root = Path(album["root_path"]).resolve()
    target = _resolve_album_path(album, relative)
    if not target.is_dir():
        raise HTTPException(400, "路径不是目录")

    try:
        raw_entries = list_directory_entries(target)
    except PermissionError:
        raise HTTPException(403, f"无权限访问: {target}")

    entries: list[dict[str, Any]] = []
    meta_dirty = False
    before_count = len((album.get("media_index") or {}).get("files") or {})
    for entry in raw_entries:
        path = Path(entry["path"])
        if should_skip_file_listing(path):
            continue
        if entry["is_dir"]:
            entries.append({**entry, "kind": "dir"})
            continue
        if _is_gallery_media(path):
            ext = path.suffix.lower()
            kind = "image" if ext in IMAGE_EXTS else ("video" if ext != ".pdf" else "pdf")
            enriched = _attach_entry_dimensions(album, root, {**entry, "kind": kind})
            entries.append(enriched)

    after_count = len((album.get("media_index") or {}).get("files") or {})
    if after_count > before_count:
        meta_dirty = True
    if meta_dirty:
        album["updated_at"] = datetime.now().isoformat()
        _persist_session(token)

    rel_current = target.relative_to(root).as_posix() if target != root else ""
    parent_rel = ""
    if target != root:
        parent = target.parent
        parent_rel = parent.relative_to(root).as_posix() if parent != root else ""

    return {
        "album_id": album_id,
        "album_name": album["name"],
        "root_path": str(root),
        "path": str(target),
        "relative": rel_current,
        "parent_relative": parent_rel if target != root else None,
        "media_index": media_index_summary(album.get("media_index")),
        "entries": entries,
    }

"""Local user accounts — session-isolated data for multi-client LAN use."""

import base64
import hashlib
import json
import secrets
import shutil
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from request_scope import require_same_user

DATA_ROOT: Optional[Path] = None
USERS_ROOT: Optional[Path] = None
REGISTRY_FILE: Optional[Path] = None

LEGACY_FILES = ("projects.json", "settings.json", "notes.json", "apps.json", "vault.enc")
EXPORT_FORMAT = "devtools-user-config"
EXPORT_VERSION = 1
MIN_PASSWORD_LEN = 6
PBKDF2_ITERATIONS = 600000
SESSION_TTL = 12 * 3600  # 12 hours

_PASSWORD_PREFIX = "pbkdf2_sha256"
_session_lock = threading.Lock()
_sessions: dict[str, dict[str, Any]] = {}


def init(data_root: Path) -> None:
    global DATA_ROOT, USERS_ROOT, REGISTRY_FILE
    DATA_ROOT = data_root
    USERS_ROOT = data_root / "users"
    REGISTRY_FILE = USERS_ROOT / "registry.json"
    USERS_ROOT.mkdir(parents=True, exist_ok=True)


def _load_registry() -> dict:
    if not REGISTRY_FILE or not REGISTRY_FILE.exists():
        return {"users": []}
    with open(REGISTRY_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    if "users" not in data:
        data["users"] = []
    return data


def _save_registry(registry: dict) -> None:
    if not REGISTRY_FILE:
        raise RuntimeError("user_manager not initialized")
    USERS_ROOT.mkdir(parents=True, exist_ok=True)
    payload = {"users": registry.get("users", [])}
    with open(REGISTRY_FILE, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)


def _find_user(registry: dict, user_id: str) -> Optional[dict]:
    for user in registry.get("users", []):
        if user["id"] == user_id:
            return user
    return None


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    return f"{_PASSWORD_PREFIX}${PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    if not stored:
        return not password
    try:
        prefix, iterations, salt, digest_hex = stored.split("$", 3)
        if prefix != _PASSWORD_PREFIX:
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            int(iterations),
        )
        return digest.hex() == digest_hex
    except (ValueError, TypeError):
        return False


def _validate_new_password(password: str) -> str:
    password = password or ""
    if len(password) < MIN_PASSWORD_LEN:
        raise HTTPException(400, f"密码至少 {MIN_PASSWORD_LEN} 位")
    return password


def _public_user(user: dict) -> dict:
    return {
        "id": user["id"],
        "name": user["name"],
        "created_at": user.get("created_at"),
        "updated_at": user.get("updated_at"),
        "has_password": bool(user.get("password_hash")),
    }


def _user_dir(user_id: str) -> Path:
    return USERS_ROOT / user_id


def get_user_data_dir_by_id(user_id: str) -> Path:
    path = _user_dir(user_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _cleanup_expired_sessions() -> None:
    now = time.time()
    with _session_lock:
        expired = [t for t, s in _sessions.items() if s["expires"] <= now]
        for token in expired:
            del _sessions[token]


def create_session(user_id: str) -> tuple[str, int]:
    _cleanup_expired_sessions()
    token = secrets.token_urlsafe(48)
    with _session_lock:
        _sessions[token] = {
            "user_id": user_id,
            "expires": time.time() + SESSION_TTL,
        }
    return token, SESSION_TTL


def validate_session_token(token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    _cleanup_expired_sessions()
    with _session_lock:
        session = _sessions.get(token)
        if not session:
            return None
        if time.time() > session["expires"]:
            del _sessions[token]
            return None
        session["expires"] = time.time() + SESSION_TTL
        return session["user_id"]


def revoke_session(token: Optional[str]) -> None:
    if not token:
        return
    with _session_lock:
        _sessions.pop(token, None)


def revoke_sessions_for_user(user_id: str) -> None:
    with _session_lock:
        tokens = [t for t, s in _sessions.items() if s["user_id"] == user_id]
        for token in tokens:
            _sessions.pop(token, None)


def get_public_user_by_id(user_id: str) -> Optional[dict]:
    registry = _load_registry()
    user = _find_user(registry, user_id)
    return _public_user(user) if user else None


def migrate_legacy_data() -> None:
    registry = _load_registry()
    if registry.get("users"):
        return

    has_legacy = any((DATA_ROOT / name).exists() for name in LEGACY_FILES)
    icons_legacy = DATA_ROOT / "icons"
    if icons_legacy.exists():
        has_legacy = True

    if not has_legacy:
        return

    user_id = str(uuid.uuid4())
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)

    for name in LEGACY_FILES:
        src = DATA_ROOT / name
        if src.exists():
            shutil.move(str(src), str(user_dir / name))
    if icons_legacy.exists():
        dest_icons = user_dir / "icons"
        if dest_icons.exists():
            shutil.rmtree(dest_icons)
        shutil.move(str(icons_legacy), str(dest_icons))

    registry = {
        "users": [{
            "id": user_id,
            "name": "默认用户",
            "created_at": datetime.now().isoformat(),
        }],
    }
    _save_registry(registry)


def list_users_public() -> dict:
    registry = _load_registry()
    users = [_public_user(u) for u in registry.get("users", [])]
    return {"users": users}


def list_users_for_session(session_user_id: str) -> dict:
    registry = _load_registry()
    users = [_public_user(u) for u in registry.get("users", [])]
    active = _find_user(registry, session_user_id)
    return {
        "active_user_id": session_user_id,
        "users": users,
        "active_user": _public_user(active) if active else None,
    }


def get_user_for_session(session_user_id: str) -> dict:
    user = get_public_user_by_id(session_user_id)
    if not user:
        raise HTTPException(404, "账号不存在")
    return user


def _check_user_password(user: dict, password: str) -> None:
    stored = user.get("password_hash")
    if stored:
        if not _verify_password(password or "", stored):
            raise HTTPException(401, "密码错误")
    elif password:
        user["password_hash"] = _hash_password(password)
        user["updated_at"] = datetime.now().isoformat()


def _login_response(user: dict) -> dict:
    token, expires_in = create_session(user["id"])
    return {
        "user": _public_user(user),
        "session_token": token,
        "expires_in": expires_in,
    }


def create_user(name: str, password: str) -> dict:
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")
    if len(name) > 40:
        raise HTTPException(400, "昵称过长")

    password = _validate_new_password(password)

    registry = _load_registry()
    for u in registry.get("users", []):
        if u["name"].lower() == name.lower():
            raise HTTPException(400, "昵称已存在")

    user_id = str(uuid.uuid4())
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)

    user = {
        "id": user_id,
        "name": name,
        "password_hash": _hash_password(password),
        "created_at": datetime.now().isoformat(),
    }
    registry.setdefault("users", []).append(user)
    _save_registry(registry)
    return _login_response(user)


def login_user(user_id: str, password: str, revoke_token: Optional[str] = None) -> dict:
    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")
    if not user.get("password_hash") and password:
        _save_registry(registry)

    revoke_session(revoke_token)
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    return _login_response(user)


def logout_user(session_token: Optional[str]) -> dict:
    revoke_session(session_token)
    return {"ok": True}


def update_user(user_id: str, name: str, session_user_id: str) -> dict:
    require_same_user(session_user_id, user_id)

    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")

    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    for u in registry.get("users", []):
        if u["id"] != user_id and u["name"].lower() == name.lower():
            raise HTTPException(400, "昵称已存在")

    user["name"] = name
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    return _public_user(user)


def change_user_password(
    user_id: str,
    old_password: str,
    new_password: str,
    session_user_id: str,
) -> dict:
    require_same_user(session_user_id, user_id)

    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, old_password or "")
    new_password = _validate_new_password(new_password)
    user["password_hash"] = _hash_password(new_password)
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    revoke_sessions_for_user(user_id)
    return _public_user(user)


def delete_user(user_id: str, password: str, session_user_id: str) -> dict:
    if user_id == session_user_id:
        raise HTTPException(400, "不能删除当前登录的账号，请先退出登录")

    registry = _load_registry()
    users = registry.get("users", [])
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")

    user_dir = _user_dir(user_id)
    if user_dir.exists():
        shutil.rmtree(user_dir)

    registry["users"] = [u for u in users if u["id"] != user_id]
    _save_registry(registry)
    revoke_sessions_for_user(user_id)
    return {"deleted": user_id}


def _read_json_file(path: Path) -> Any:
    if not path.exists():
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _write_json_file(path: Path, data: Any) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _pack_user_data(user_id: str) -> dict[str, Any]:
    user_dir = _user_dir(user_id)
    files: dict[str, Any] = {}
    for name in LEGACY_FILES:
        if name.endswith(".json"):
            path = user_dir / name
            if path.exists():
                files[name] = _read_json_file(path)

    vault_path = user_dir / "vault.enc"
    vault_enc: Optional[str] = None
    if vault_path.exists():
        vault_enc = base64.b64encode(vault_path.read_bytes()).decode("ascii")

    icons: dict[str, str] = {}
    icons_dir = user_dir / "icons"
    if icons_dir.is_dir():
        for icon_file in icons_dir.iterdir():
            if icon_file.is_file():
                icons[icon_file.name] = base64.b64encode(icon_file.read_bytes()).decode("ascii")

    return {"files": files, "vault_enc": vault_enc, "icons": icons}


def export_user_config(user_id: str, password: str, session_user_id: str) -> dict:
    require_same_user(session_user_id, user_id)

    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")

    packed = _pack_user_data(user_id)
    return {
        "format": EXPORT_FORMAT,
        "version": EXPORT_VERSION,
        "exported_at": datetime.now().isoformat(),
        "user": {
            "id": user["id"],
            "name": user["name"],
            "password_hash": user.get("password_hash"),
            "created_at": user.get("created_at"),
        },
        "files": packed["files"],
        "vault_enc": packed["vault_enc"],
        "icons": packed["icons"],
    }


def _restore_user_data(user_id: str, bundle: dict) -> None:
    user_dir = _user_dir(user_id)
    if user_dir.exists():
        shutil.rmtree(user_dir)
    user_dir.mkdir(parents=True, exist_ok=True)

    files = bundle.get("files") or {}
    for name, content in files.items():
        if name.endswith(".json") and content is not None:
            _write_json_file(user_dir / name, content)

    vault_enc = bundle.get("vault_enc")
    if vault_enc:
        user_dir / "vault.enc".write_bytes(base64.b64decode(vault_enc))

    icons = bundle.get("icons") or {}
    if icons:
        icons_dir = user_dir / "icons"
        icons_dir.mkdir(parents=True, exist_ok=True)
        for filename, data in icons.items():
            if data:
                (icons_dir / filename).write_bytes(base64.b64decode(data))


def import_user_config(
    bundle: dict,
    password: str,
    replace_existing: bool = False,
    session_user_id: Optional[str] = None,
) -> dict:
    if bundle.get("format") != EXPORT_FORMAT:
        raise HTTPException(400, "无效的配置文件格式")

    bundle_user = bundle.get("user") or {}
    bundle_id = (bundle_user.get("id") or "").strip()
    bundle_name = (bundle_user.get("name") or "").strip() or "导入用户"
    bundle_hash = bundle_user.get("password_hash")

    if bundle_hash:
        if not _verify_password(password or "", bundle_hash):
            raise HTTPException(401, "密码错误，无法导入该配置")
    else:
        _validate_new_password(password)

    registry = _load_registry()
    existing = _find_user(registry, bundle_id) if bundle_id else None

    if existing and not replace_existing:
        raise HTTPException(400, "本地已存在相同 ID 的账号，请勾选覆盖或使用其他配置")

    if existing and replace_existing:
        if session_user_id and session_user_id == bundle_id:
            raise HTTPException(400, "不能覆盖当前登录的账号")
        user_dir = _user_dir(bundle_id)
        if user_dir.exists():
            shutil.rmtree(user_dir)
        registry["users"] = [u for u in registry.get("users", []) if u["id"] != bundle_id]
        revoke_sessions_for_user(bundle_id)

    user_id = bundle_id or str(uuid.uuid4())
    while _find_user(registry, user_id):
        user_id = str(uuid.uuid4())

    _restore_user_data(user_id, bundle)

    user = {
        "id": user_id,
        "name": bundle_name,
        "password_hash": _hash_password(password),
        "created_at": bundle_user.get("created_at") or datetime.now().isoformat(),
        "updated_at": datetime.now().isoformat(),
    }
    registry.setdefault("users", []).append(user)
    _save_registry(registry)
    return _login_response(user)

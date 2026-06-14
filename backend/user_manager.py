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

import data_layout
from request_scope import require_same_user

DATA_ROOT: Optional[Path] = None
USERS_ROOT: Optional[Path] = None
REGISTRY_FILE: Optional[Path] = None

LEGACY_FILES = (
    "account.json",
    "projects.json",
    "settings.json",
    "notes.json",
    "apps.json",
    "vault.enc",
    "knowledge.json",
    "ui_state.json",
    "chatgpt.json",
    "cursor.json",
)
EXPORT_FORMAT = "devtools-user-config"
EXPORT_VERSION = 1
MIN_PASSWORD_LEN = 6
PBKDF2_ITERATIONS = 600000
SESSION_TTL = 365 * 24 * 3600  # 1 year sliding — local desktop use

_PASSWORD_PREFIX = "pbkdf2_sha256"
_session_lock = threading.Lock()
_sessions: dict[str, dict[str, Any]] = {}
SESSIONS_FILE: Optional[Path] = None


def init(data_root: Path) -> None:
    global DATA_ROOT, USERS_ROOT, REGISTRY_FILE, SESSIONS_FILE
    DATA_ROOT = data_root
    USERS_ROOT = data_root / "users"
    REGISTRY_FILE = USERS_ROOT / "registry.json"
    SESSIONS_FILE = USERS_ROOT / "sessions.json"
    USERS_ROOT.mkdir(parents=True, exist_ok=True)
    _load_sessions_from_disk()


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


def _load_sessions_from_disk() -> None:
    if not SESSIONS_FILE or not SESSIONS_FILE.exists():
        return
    try:
        with open(SESSIONS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        raw = data.get("sessions", {})
        now = time.time()
        loaded: dict[str, dict[str, Any]] = {}
        for token, sess in raw.items():
            if not isinstance(sess, dict):
                continue
            expires = sess.get("expires", 0)
            if expires > now and sess.get("user_id"):
                loaded[token] = sess
        with _session_lock:
            _sessions.clear()
            _sessions.update(loaded)
    except (json.JSONDecodeError, OSError, TypeError):
        pass


def _persist_sessions() -> None:
    if not SESSIONS_FILE:
        return
    USERS_ROOT.mkdir(parents=True, exist_ok=True)
    with _session_lock:
        snapshot = dict(_sessions)
    try:
        with open(SESSIONS_FILE, "w", encoding="utf-8") as f:
            json.dump({"sessions": snapshot}, f, ensure_ascii=False, indent=2)
    except OSError:
        pass


def _cleanup_expired_sessions() -> None:
    now = time.time()
    expired: list[str] = []
    with _session_lock:
        expired = [t for t, s in _sessions.items() if s["expires"] <= now]
        for token in expired:
            del _sessions[token]
    if expired:
        _persist_sessions()


def create_session(user_id: str) -> tuple[str, int]:
    _cleanup_expired_sessions()
    token = secrets.token_urlsafe(48)
    now_iso = datetime.now().isoformat()
    with _session_lock:
        _sessions[token] = {
            "user_id": user_id,
            "expires": time.time() + SESSION_TTL,
            "created_at": now_iso,
            "last_seen_at": now_iso,
        }
    _persist_sessions()
    return token, SESSION_TTL


def _session_public_id(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()[:12]


def list_user_sessions(user_id: str, current_token: Optional[str]) -> list[dict[str, Any]]:
    _cleanup_expired_sessions()
    now = time.time()
    rows: list[dict[str, Any]] = []
    with _session_lock:
        for token, sess in _sessions.items():
            if sess.get("user_id") != user_id:
                continue
            if sess.get("expires", 0) <= now:
                continue
            rows.append({
                "id": _session_public_id(token),
                "created_at": sess.get("created_at"),
                "last_seen_at": sess.get("last_seen_at"),
                "expires_at": datetime.fromtimestamp(sess["expires"]).isoformat(),
                "current": token == current_token,
            })
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def revoke_other_sessions(user_id: str, keep_token: Optional[str]) -> int:
    removed = 0
    with _session_lock:
        tokens = [t for t, s in _sessions.items() if s.get("user_id") == user_id and t != keep_token]
        for token in tokens:
            _sessions.pop(token, None)
            removed += 1
    if removed:
        _persist_sessions()
    return removed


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
            _persist_sessions()
            return None
        session["expires"] = time.time() + SESSION_TTL
        session["last_seen_at"] = datetime.now().isoformat()
        user_id = session["user_id"]
    _persist_sessions()
    return user_id


def revoke_session(token: Optional[str]) -> None:
    if not token:
        return
    with _session_lock:
        removed = _sessions.pop(token, None)
    if removed is not None:
        _persist_sessions()


def revoke_sessions_for_user(user_id: str) -> None:
    with _session_lock:
        tokens = [t for t, s in _sessions.items() if s["user_id"] == user_id]
        for token in tokens:
            _sessions.pop(token, None)
    if tokens:
        _persist_sessions()


def get_public_user_by_id(user_id: str) -> Optional[dict]:
    registry = _load_registry()
    user = _find_user(registry, user_id)
    return _public_user(user) if user else None


def migrate_legacy_data() -> None:
    """不再自动创建默认用户；首次使用请在门控中创建或导入账号。"""
    return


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
    data_dir = get_user_data_dir_by_id(session_user_id)
    return {**user, "data_dir": str(data_dir)}


def _check_user_password(user: dict, password: str) -> None:
    stored = user.get("password_hash")
    if stored:
        if not _verify_password(password or "", stored):
            raise HTTPException(401, "密码错误")


def user_must_set_password(user_id: str) -> bool:
    user = get_public_user_by_id(user_id)
    return user is not None and not user.get("has_password")


def _login_response(user: dict) -> dict:
    token, expires_in = create_session(user["id"])
    pub = _public_user(user)
    return {
        "user": pub,
        "session_token": token,
        "expires_in": expires_in,
        "must_set_password": not pub["has_password"],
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


def login_user(
    user_id: str,
    password: str,
    revoke_token: Optional[str] = None,
    *,
    revoke_others: bool = False,
) -> dict:
    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")

    revoke_session(revoke_token)
    if revoke_others:
        revoke_other_sessions(user_id, keep_token=None)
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
    had_password = bool(user.get("password_hash"))
    user["password_hash"] = _hash_password(new_password)
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    if had_password:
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


def _pack_user_data(
    user_id: str,
    *,
    project_ids: Optional[list[str]] = None,
    include_vault: bool = False,
    include_global: bool = True,
) -> dict[str, Any]:
    user_dir = _user_dir(user_id)
    files: dict[str, Any] = (
        data_layout.pack_user_files_for_export(
            user_dir,
            project_ids=project_ids,
            include_global=include_global,
        )
        if user_dir.exists()
        else {}
    )

    # Include legacy top-level json if migration not run yet
    for name in LEGACY_FILES:
        if name.endswith(".json") and name not in files:
            path = user_dir / name
            if path.exists():
                files[name] = _read_json_file(path)

    vault_enc: Optional[str] = None
    if include_vault:
        vault_path = user_dir / "vault.enc"
        if vault_path.exists():
            vault_enc = base64.b64encode(vault_path.read_bytes()).decode("ascii")

    icons: dict[str, str] = {}
    has_projects = bool(files.get("projects_data"))
    if has_projects:
        icons_dir = user_dir / "icons"
        if icons_dir.is_dir():
            for icon_file in icons_dir.iterdir():
                if icon_file.is_file():
                    icons[icon_file.name] = base64.b64encode(icon_file.read_bytes()).decode("ascii")

    return {"files": files, "vault_enc": vault_enc, "icons": icons}


def export_user_config(
    user_id: str,
    password: str,
    session_user_id: str,
    *,
    project_ids: Optional[list[str]] = None,
    include_vault: bool = False,
    include_global: bool = True,
) -> dict:
    require_same_user(session_user_id, user_id)

    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")

    if project_ids is not None and len(project_ids) == 0 and not include_vault and not include_global:
        raise HTTPException(400, "请至少选择一项导出内容")

    packed = _pack_user_data(
        user_id,
        project_ids=project_ids,
        include_vault=include_vault,
        include_global=include_global,
    )
    if not packed["files"] and not packed.get("vault_enc"):
        raise HTTPException(400, "没有可导出的内容")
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
    data_layout.restore_user_files_from_export(files, user_dir)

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


def _merge_user_data(user_id: str, bundle: dict) -> None:
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)

    files = bundle.get("files") or {}
    if files:
        data_layout.merge_user_files_from_export(files, user_dir)

    vault_enc = bundle.get("vault_enc")
    if vault_enc:
        (user_dir / "vault.enc").write_bytes(base64.b64decode(vault_enc))

    icons = bundle.get("icons") or {}
    if icons:
        icons_dir = user_dir / "icons"
        icons_dir.mkdir(parents=True, exist_ok=True)
        for filename, data in icons.items():
            if data:
                (icons_dir / filename).write_bytes(base64.b64decode(data))


def import_config_into_current(session_user_id: str, bundle: dict, password: str) -> dict:
    if not session_user_id:
        raise HTTPException(401, "请先登录账号")

    if bundle.get("format") != EXPORT_FORMAT:
        raise HTTPException(400, "无效的配置文件格式")

    bundle_user = bundle.get("user") or {}
    bundle_hash = bundle_user.get("password_hash")
    if bundle_hash:
        if not _verify_password(password or "", bundle_hash):
            raise HTTPException(401, "密码错误，无法导入该配置")
    else:
        _validate_new_password(password)

    files = bundle.get("files") or {}
    if not files and not bundle.get("vault_enc"):
        raise HTTPException(400, "配置文件中没有可导入的数据")

    _merge_user_data(session_user_id, bundle)
    return {"ok": True, "user_id": session_user_id}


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

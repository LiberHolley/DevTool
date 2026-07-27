"""Local user accounts — session-isolated data for multi-client LAN use."""

import base64
import hashlib
import json
import re
import secrets
import shutil
import threading
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

import data_layout
import db
from locale_utils import normalize_locale
from request_scope import require_same_user
from ui_state import DEFAULT_SIDEBAR_NAV_ORDER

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
ACCOUNT_DELETION_GRACE_DAYS = 7

_PASSWORD_PREFIX = "pbkdf2_sha256"
_session_lock = threading.Lock()
_registry_lock = threading.Lock()
_sessions: dict[str, dict[str, Any]] = {}
SESSIONS_FILE: Optional[Path] = None
_deletion_scheduler_started = False


def init(data_root: Path) -> None:
    global DATA_ROOT, USERS_ROOT, REGISTRY_FILE, SESSIONS_FILE
    DATA_ROOT = data_root
    USERS_ROOT = data_root / "users"
    REGISTRY_FILE = USERS_ROOT / "registry.json"
    SESSIONS_FILE = USERS_ROOT / "sessions.json"
    USERS_ROOT.mkdir(parents=True, exist_ok=True)
    _load_sessions_from_disk()


def _parse_registry_payload(raw: str) -> dict:
    text = (raw or "").strip()
    if not text:
        return {"users": []}
    data = json.loads(text)
    if not isinstance(data, dict):
        return {"users": []}
    users = data.get("users")
    if not isinstance(users, list):
        data["users"] = []
    return data


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _load_registry_unlocked() -> dict:
    payload = db.get_document(db.GLOBAL_SCOPE, "registry", default=None)
    if isinstance(payload, dict):
        users = payload.get("users")
        if not isinstance(users, list):
            payload = {"users": []}
        return payload

    # Fallback: legacy JSON / bak (pre-migration or partial migrate).
    if REGISTRY_FILE and REGISTRY_FILE.is_file():
        try:
            data = _parse_registry_payload(REGISTRY_FILE.read_text(encoding="utf-8"))
            db.put_document(db.GLOBAL_SCOPE, "registry", {"users": data.get("users", [])})
            return data
        except (json.JSONDecodeError, OSError):
            pass
        backup = REGISTRY_FILE.with_suffix(".json.bak")
        if backup.is_file():
            try:
                data = _parse_registry_payload(backup.read_text(encoding="utf-8"))
                db.put_document(db.GLOBAL_SCOPE, "registry", {"users": data.get("users", [])})
                return data
            except (json.JSONDecodeError, OSError):
                pass
    return {"users": []}


def _load_registry() -> dict:
    with _registry_lock:
        return _load_registry_unlocked()


def _save_registry_unlocked(registry: dict) -> None:
    if not REGISTRY_FILE:
        raise RuntimeError("user_manager not initialized")
    payload = {"users": registry.get("users", [])}
    db.put_document(db.GLOBAL_SCOPE, "registry", payload)


def _save_registry(registry: dict) -> None:
    with _registry_lock:
        _save_registry_unlocked(registry)


def _find_user(registry: dict, user_id: str) -> Optional[dict]:
    for user in registry.get("users", []):
        if user["id"] == user_id:
            return user
    return None


def _is_online_account(user: dict) -> bool:
    if not user or not isinstance(user, dict):
        return False
    return user.get("account_type") == "online" or bool(user.get("central_user_id"))


def _normalize_name(name: str) -> str:
    return (name or "").strip()


def _users_with_name(registry: dict, name: str, *, exclude_id: Optional[str] = None) -> list[dict]:
    key = _normalize_name(name)
    if not key:
        return []
    matches: list[dict] = []
    for user in registry.get("users", []):
        if not isinstance(user, dict):
            continue
        if exclude_id and user.get("id") == exclude_id:
            continue
        if _normalize_name(user.get("name") or "") == key:
            matches.append(user)
    return matches


def _assert_online_nickname_available(
    registry: dict,
    name: str,
    *,
    exclude_id: Optional[str] = None,
) -> None:
    """在线账号昵称在本机须唯一，且不得与其它在线账号重名（可与离线账号重名）。"""
    matches = _users_with_name(registry, name, exclude_id=exclude_id)
    online_matches = [u for u in matches if _is_online_account(u)]
    if online_matches:
        raise HTTPException(400, "该昵称已被其他在线账号使用")


def _assert_offline_nickname_allowed(
    registry: dict,
    name: str,
    *,
    exclude_id: Optional[str] = None,
) -> None:
    """离线账号可与其它离线账号重名，但不得与在线账号昵称冲突。"""
    for user in _users_with_name(registry, name, exclude_id=exclude_id):
        if _is_online_account(user):
            raise HTTPException(400, "该昵称已被在线账号使用")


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
    deletion_at = user.get("deletion_at")
    uid = user["id"]
    email = user.get("email") or ""
    account_type = user.get("account_type") or "offline"
    return {
        "id": uid,
        "name": user["name"],
        "created_at": user.get("created_at"),
        "updated_at": user.get("updated_at"),
        "has_password": bool(user.get("password_hash")),
        "has_avatar": user_has_avatar(uid),
        "locale": _resolve_user_locale(user),
        "deletion_pending": bool(deletion_at),
        "deletion_scheduled_at": user.get("deletion_scheduled_at"),
        "deletion_at": deletion_at,
        "account_type": account_type,
        "is_online": account_type == "online",
        "is_steam": account_type == "steam",
        "steam_id_64": user.get("steam_id_64") or "",
        "email": email,
        "email_masked": _mask_email(email) if email else "",
        "central_user_id": user.get("central_user_id"),
        "central_linked": bool(user.get("central_user_id")),
        "data_dir": str(_user_dir(uid)),
    }


def _mask_email(email: str) -> str:
    email = (email or "").strip()
    if "@" not in email:
        return email
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "*"
    else:
        masked_local = local[0] + "*" * (len(local) - 2) + local[-1]
    return f"{masked_local}@{domain}"


def _read_ui_state_locale(user_id: str) -> Optional[str]:
    ui_path = _user_dir(user_id) / "ui_state.json"
    if not ui_path.is_file():
        return None
    try:
        with open(ui_path, encoding="utf-8") as f:
            data = json.load(f)
        loc = (data.get("global") or {}).get("locale")
        return loc if loc in SUPPORTED_LOCALES else None
    except (json.JSONDecodeError, OSError, TypeError):
        return None


def _sync_user_locale_to_ui_state(user_id: str, locale: str) -> None:
    ui_path = _user_dir(user_id) / "ui_state.json"
    if ui_path.is_file():
        try:
            with open(ui_path, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                data = {"version": 1, "global": {}, "projects": {}}
        except (json.JSONDecodeError, OSError, TypeError):
            data = {"version": 1, "global": {}, "projects": {}}
    else:
        data = {
            "version": 1,
            "global": {
                "sidebar_nav_order": list(DEFAULT_SIDEBAR_NAV_ORDER),
            },
            "projects": {},
        }
    data.setdefault("version", 1)
    data.setdefault("global", {})
    data.setdefault("projects", {})
    if not isinstance(data["global"], dict):
        data["global"] = {}
    data["global"]["locale"] = locale
    if "sidebar_nav_order" not in data["global"]:
        data["global"]["sidebar_nav_order"] = list(DEFAULT_SIDEBAR_NAV_ORDER)
    ui_path.parent.mkdir(parents=True, exist_ok=True)
    with open(ui_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _resolve_user_locale(user: dict) -> str:
    loc = user.get("locale")
    if loc in SUPPORTED_LOCALES:
        return loc
    uid = user.get("id")
    if uid:
        ui_loc = _read_ui_state_locale(uid)
        if ui_loc:
            return ui_loc
    return "en"


SUPPORTED_LOCALES = ("zh", "en")
AVATAR_FILENAME = "avatar.png"
MAX_AVATAR_BYTES = 2 * 1024 * 1024
BACKGROUNDS_DIR_NAME = "backgrounds"
MAX_BACKGROUND_BYTES = 8 * 1024 * 1024
_BACKGROUND_SAFE_NAME = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(png|jpg|jpeg|webp|gif)$", re.I)


def _user_dir(user_id: str) -> Path:
    return USERS_ROOT / user_id


def get_user_data_dir_by_id(user_id: str) -> Path:
    path = _user_dir(user_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _avatar_path(user_id: str) -> Path:
    return _user_dir(user_id) / AVATAR_FILENAME


def user_has_avatar(user_id: str) -> bool:
    return _avatar_path(user_id).is_file()


def get_user_avatar_path(user_id: str) -> Optional[Path]:
    path = _avatar_path(user_id)
    return path if path.is_file() else None


def _is_valid_avatar_image(raw: bytes) -> bool:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return True
    if len(raw) >= 3 and raw[:3] == b"\xff\xd8\xff":
        return True
    if raw.startswith(b"RIFF") and len(raw) >= 12 and raw[8:12] == b"WEBP":
        return True
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return True
    return False


def _online_avatar_binding(user: dict) -> tuple[str, str]:
    central_user_id = (user.get("central_user_id") or "").strip()
    email = (user.get("email") or "").strip()
    if not central_user_id or not email:
        raise HTTPException(400, "在线账号缺少中心绑定信息，无法同步头像")
    return central_user_id, email


def _write_local_avatar_cache(user_id: str, raw: bytes) -> None:
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    _avatar_path(user_id).write_bytes(raw)


def _clear_local_avatar_cache(user_id: str) -> None:
    path = _avatar_path(user_id)
    if path.is_file():
        path.unlink()


def sync_user_avatar_from_steam(user: dict, *, force: bool = False) -> None:
    """Refresh avatar from Velis-injected Steam avatar URL."""
    if not user or user.get("account_type") != "steam":
        return
    local_id = user["id"]
    path = _avatar_path(local_id)
    if path.is_file() and not force:
        return
    import steam_identity

    raw = steam_identity.fetch_avatar_bytes(steam_identity.avatar_url())
    if raw and _is_valid_avatar_image(raw):
        _write_local_avatar_cache(local_id, raw)


async def sync_user_avatar_from_center(user: dict) -> None:
    # 中心服已移除；Steam 账号走 sync_user_avatar_from_steam
    if user and user.get("account_type") == "steam":
        sync_user_avatar_from_steam(user)


async def _push_avatar_to_center(user: dict, raw: bytes) -> None:
    raise HTTPException(410, "中心服务器已移除，头像来自 Steam")


async def ensure_user_avatar_cached(user_id: str) -> Optional[Path]:
    path = _avatar_path(user_id)
    if path.is_file():
        return path
    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        return None
    if user.get("account_type") == "steam":
        sync_user_avatar_from_steam(user, force=True)
    return path if path.is_file() else None


async def sync_user_avatar_for_id(user_id: str) -> None:
    registry = _load_registry()
    user = _find_user(registry, user_id)
    if user and user.get("account_type") == "steam":
        sync_user_avatar_from_steam(user, force=True)


async def set_user_avatar(session_user_id: str, raw: bytes) -> dict:
    registry = _load_registry()
    user = _find_user(registry, session_user_id)
    if not user:
        raise HTTPException(404, "账号不存在")
    if user.get("account_type") == "steam":
        sync_user_avatar_from_steam(user, force=True)
        return _public_user(user)

    if not raw:
        raise HTTPException(400, "图片数据为空")
    if len(raw) > MAX_AVATAR_BYTES:
        raise HTTPException(400, "图片过大")
    if not _is_valid_avatar_image(raw):
        raise HTTPException(400, "无效的图片格式，请使用 PNG 或 JPEG")

    _write_local_avatar_cache(session_user_id, raw)
    return _public_user(user)


async def delete_user_avatar(session_user_id: str) -> dict:
    registry = _load_registry()
    user = _find_user(registry, session_user_id)
    if not user:
        raise HTTPException(404, "账号不存在")
    if user.get("account_type") == "steam":
        # 头像来自 Steam：删除本地缓存后重新拉取
        _clear_local_avatar_cache(session_user_id)
        sync_user_avatar_from_steam(user, force=True)
        return _public_user(user)

    _clear_local_avatar_cache(session_user_id)
    return _public_user(user)


def _pack_avatar_b64(user_dir: Path) -> Optional[str]:
    avatar_path = user_dir / AVATAR_FILENAME
    if avatar_path.is_file():
        return base64.b64encode(avatar_path.read_bytes()).decode("ascii")
    return None


def _restore_avatar_from_bundle(user_dir: Path, bundle: dict) -> None:
    avatar_b64 = bundle.get("avatar")
    if not avatar_b64:
        return
    try:
        raw = base64.b64decode(avatar_b64, validate=True)
    except (ValueError, TypeError):
        return
    if raw and _is_valid_avatar_image(raw):
        user_dir.mkdir(parents=True, exist_ok=True)
        (user_dir / AVATAR_FILENAME).write_bytes(raw)


def _backgrounds_dir(user_id: str) -> Path:
    return _user_dir(user_id) / BACKGROUNDS_DIR_NAME


def _is_valid_background_image(raw: bytes) -> bool:
    if _is_valid_avatar_image(raw):
        return True
    if len(raw) >= 12 and raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return True
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return True
    return False


def _background_extension(raw: bytes) -> str:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if len(raw) >= 3 and raw[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if len(raw) >= 12 and raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return ".webp"
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return ".gif"
    return ".png"


def _safe_background_filename(name: str) -> Optional[str]:
    name = (name or "").strip().replace("\\", "/").split("/")[-1]
    if not name or not _BACKGROUND_SAFE_NAME.match(name):
        return None
    return name


def list_user_backgrounds(user_id: str) -> dict:
    bg_dir = _backgrounds_dir(user_id)
    files: list[dict[str, str]] = []
    if bg_dir.is_dir():
        for path in sorted(bg_dir.iterdir()):
            if path.is_file() and _safe_background_filename(path.name):
                files.append({"id": path.name, "name": path.name})
    return {"files": files}


def get_user_background_path(user_id: str, filename: str) -> Optional[Path]:
    safe = _safe_background_filename(filename)
    if not safe:
        return None
    path = _backgrounds_dir(user_id) / safe
    return path if path.is_file() else None


def upload_user_background(session_user_id: str, raw: bytes) -> dict:
    if not raw:
        raise HTTPException(400, "图片数据为空")
    if len(raw) > MAX_BACKGROUND_BYTES:
        raise HTTPException(400, "图片过大")
    if not _is_valid_background_image(raw):
        raise HTTPException(400, "无效的图片格式")
    ext = _background_extension(raw)
    filename = f"bg_{uuid.uuid4().hex}{ext}"
    bg_dir = _backgrounds_dir(session_user_id)
    bg_dir.mkdir(parents=True, exist_ok=True)
    (bg_dir / filename).write_bytes(raw)
    return {"id": filename, "name": filename}


def delete_user_background(session_user_id: str, filename: str) -> dict:
    safe = _safe_background_filename(filename)
    if not safe:
        raise HTTPException(400, "无效的文件名")
    path = _backgrounds_dir(session_user_id) / safe
    if path.is_file():
        path.unlink()
    return {"ok": True, "id": safe}


def _load_sessions_from_disk() -> None:
    loaded: dict[str, dict[str, Any]] = {}
    now = time.time()

    for token, sess in db.list_documents(db.GLOBAL_SCOPE, "session"):
        if not isinstance(sess, dict):
            continue
        expires = sess.get("expires", 0)
        if expires > now and sess.get("user_id"):
            loaded[token] = sess

    # Fallback legacy JSON if DB empty.
    if not loaded and SESSIONS_FILE and SESSIONS_FILE.exists():
        try:
            with open(SESSIONS_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            raw = data.get("sessions", {})
            for token, sess in raw.items():
                if not isinstance(sess, dict):
                    continue
                expires = sess.get("expires", 0)
                if expires > now and sess.get("user_id"):
                    loaded[token] = sess
                    db.put_document(db.GLOBAL_SCOPE, "session", sess, doc_key=str(token))
        except (json.JSONDecodeError, OSError, TypeError):
            pass

    with _session_lock:
        _sessions.clear()
        _sessions.update(loaded)


def _persist_sessions() -> None:
    with _session_lock:
        snapshot = dict(_sessions)
    try:
        # Replace session documents with current in-memory map.
        existing = {token for token, _ in db.list_documents(db.GLOBAL_SCOPE, "session")}
        for token in existing - set(snapshot.keys()):
            db.delete_document(db.GLOBAL_SCOPE, "session", doc_key=token)
        for token, sess in snapshot.items():
            db.put_document(db.GLOBAL_SCOPE, "session", sess, doc_key=token)
    except Exception:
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


def list_online_presence(current_token: Optional[str]) -> dict[str, Any]:
    """All active login sessions across accounts (for dashboard presence)."""
    _cleanup_expired_sessions()
    registry = _load_registry()
    users_by_id = {
        u["id"]: u
        for u in registry.get("users", [])
        if isinstance(u, dict) and u.get("id")
    }

    current_user_id: Optional[str] = None
    now = time.time()
    sessions: list[dict[str, Any]] = []

    with _session_lock:
        if current_token:
            current_sess = _sessions.get(current_token)
            if current_sess and current_sess.get("expires", 0) > now:
                current_user_id = current_sess.get("user_id")

        for token, sess in _sessions.items():
            if sess.get("expires", 0) <= now:
                continue
            uid = sess.get("user_id")
            user = users_by_id.get(uid) if uid else None
            sessions.append({
                "session_id": _session_public_id(token),
                "user_id": uid,
                "user_name": (user.get("name") if user else None) or "未知用户",
                "created_at": sess.get("created_at"),
                "last_seen_at": sess.get("last_seen_at"),
                "is_current": token == current_token,
            })

    grouped: dict[str, dict[str, Any]] = {}
    for s in sessions:
        uid = s.get("user_id") or ""
        if uid not in grouped:
            grouped[uid] = {
                "user_id": uid,
                "user_name": s["user_name"],
                "is_self": uid == current_user_id,
                "is_online": True,
                "session_count": 0,
                "sessions": [],
            }
        grouped[uid]["sessions"].append({
            "session_id": s["session_id"],
            "created_at": s["created_at"],
            "last_seen_at": s["last_seen_at"],
            "is_current": s["is_current"],
        })

    for entry in grouped.values():
        entry["session_count"] = len(entry["sessions"])

    all_registry_users = [
        u for u in registry.get("users", [])
        if isinstance(u, dict) and u.get("id")
    ]

    users_list: list[dict[str, Any]] = []
    for user in all_registry_users:
        uid = user["id"]
        if uid in grouped:
            users_list.append(grouped[uid])
            continue
        users_list.append({
            "user_id": uid,
            "user_name": user.get("name") or "未知用户",
            "is_self": uid == current_user_id,
            "is_online": False,
            "session_count": 0,
            "sessions": [],
        })

    users_list.sort(
        key=lambda u: (
            not u.get("is_self"),
            not u.get("is_online"),
            (u.get("user_name") or "").lower(),
        ),
    )

    online_user_ids = set(grouped.keys())
    other_online_user_ids = [uid for uid in online_user_ids if uid and uid != current_user_id]

    my_other_sessions = sum(
        1 for s in sessions if s.get("user_id") == current_user_id and not s.get("is_current")
    )

    return {
        "total_sessions": len(sessions),
        "online_users_count": len(online_user_ids),
        "total_users": len(all_registry_users),
        "other_users_count": len(other_online_user_ids),
        "my_other_sessions_count": my_other_sessions,
        "current_user_id": current_user_id,
        "users": users_list,
    }


def list_active_online_central_bindings() -> list[dict[str, str]]:
    """当前有活跃会话的在线账号（按中心用户 ID 去重）。"""
    _cleanup_expired_sessions()
    registry = _load_registry()
    now = time.time()
    seen: set[str] = set()
    rows: list[dict[str, str]] = []

    with _session_lock:
        active_user_ids = {
            sess.get("user_id")
            for sess in _sessions.values()
            if sess.get("expires", 0) > now and sess.get("user_id")
        }

    for uid in active_user_ids:
        user = _find_user(registry, uid)
        if not user or not _is_online_account(user):
            continue
        central_id = (user.get("central_user_id") or "").strip()
        email = (user.get("email") or "").strip().lower()
        if not central_id or not email or central_id in seen:
            continue
        seen.add(central_id)
        rows.append({
            "central_user_id": central_id,
            "email": email,
            "local_user_id": uid,
        })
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


def verify_session_user_password(session_user_id: str, password: str) -> None:
    """Verify password for the logged-in user (for destructive actions)."""
    registry = _load_registry()
    user = _find_user(registry, session_user_id)
    if not user:
        raise HTTPException(401, "请先登录")
    _check_user_password(user, password or "")


def user_must_set_password(user_id: str) -> bool:
    user = get_public_user_by_id(user_id)
    if user is None:
        return False
    if user.get("account_type") == "steam" or user.get("is_steam"):
        return False
    return not user.get("has_password")


def ensure_steam_user(*, default_locale: str = "en") -> dict:
    """Ensure the single Steam-bound local user exists and return public user."""
    import steam_identity

    identity = steam_identity.current_identity()
    user_id = steam_identity.user_id_for_steam(identity.steam_id_64)
    locale = normalize_locale(default_locale)
    registry = _load_registry()
    user = _find_user(registry, user_id)
    now = datetime.now().isoformat()
    if user is None:
        get_user_data_dir_by_id(user_id)
        user = {
            "id": user_id,
            "name": identity.persona_name,
            "password_hash": "",
            "created_at": now,
            "updated_at": now,
            "locale": locale,
            "account_type": "steam",
            "steam_id_64": identity.steam_id_64,
        }
        registry.setdefault("users", []).append(user)
        _save_registry(registry)
        _sync_user_locale_to_ui_state(user_id, locale)
    else:
        changed = False
        if user.get("account_type") != "steam":
            user["account_type"] = "steam"
            changed = True
        if identity.persona_name and user.get("name") != identity.persona_name:
            user["name"] = identity.persona_name
            changed = True
        if user.get("steam_id_64") != identity.steam_id_64:
            user["steam_id_64"] = identity.steam_id_64
            changed = True
        if changed:
            user["updated_at"] = now
            _save_registry(registry)
    sync_user_avatar_from_steam(user, force=True)
    return _public_user(user)


def bootstrap_steam_session(*, default_locale: str = "en") -> dict:
    """Create/refresh Steam user and issue a session token."""
    from steam_entitlement import require_entitled

    require_entitled()
    pub = ensure_steam_user(default_locale=default_locale)
    token, expires_in = create_session(pub["id"])
    return {
        "user": pub,
        "session_token": token,
        "expires_in": expires_in,
        "must_set_password": False,
        "steam": True,
    }


def _login_response(user: dict) -> dict:
    token, expires_in = create_session(user["id"])
    pub = _public_user(user)
    return {
        "user": pub,
        "session_token": token,
        "expires_in": expires_in,
        "must_set_password": not pub["has_password"],
    }


def create_user(name: str, password: str, *, default_locale: str = "en") -> dict:
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")
    if len(name) > 40:
        raise HTTPException(400, "昵称过长")

    password = _validate_new_password(password)
    locale = normalize_locale(default_locale)

    registry = _load_registry()
    _assert_offline_nickname_allowed(registry, name)

    user_id = str(uuid.uuid4())
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)

    user = {
        "id": user_id,
        "name": name,
        "password_hash": _hash_password(password),
        "created_at": datetime.now().isoformat(),
        "locale": locale,
    }
    registry.setdefault("users", []).append(user)
    _save_registry(registry)
    _sync_user_locale_to_ui_state(user_id, locale)
    return _login_response(user)


def create_online_user(
    name: str,
    password: str,
    *,
    email: str,
    central_user_id: str,
    default_locale: str = "en",
) -> dict:
    """创建绑定中心服务器的在线本地账号。"""
    name = (name or "").strip()
    email = (email or "").strip().lower()
    central_user_id = (central_user_id or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")
    if not email:
        raise HTTPException(400, "邮箱不能为空")
    if not central_user_id:
        raise HTTPException(400, "中心账号无效")

    password = _validate_new_password(password)
    locale = normalize_locale(default_locale)

    registry = _load_registry()
    _assert_online_nickname_available(registry, name)
    for u in registry.get("users", []):
        if u.get("central_user_id") == central_user_id:
            raise HTTPException(400, "该中心账号已绑定本地用户")
        if (u.get("email") or "").lower() == email:
            raise HTTPException(400, "该邮箱已绑定本地用户")

    user_id = str(uuid.uuid4())
    user_dir = _user_dir(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)

    user = {
        "id": user_id,
        "name": name,
        "password_hash": _hash_password(password),
        "created_at": datetime.now().isoformat(),
        "locale": locale,
        "account_type": "online",
        "email": email,
        "central_user_id": central_user_id,
    }
    registry.setdefault("users", []).append(user)
    _save_registry(registry)
    _sync_user_locale_to_ui_state(user_id, locale)
    return _login_response(user)


def check_online_nickname_for_register(name: str, *, exclude_user_id: str = "") -> None:
    """注册/转在线前检查本机昵称是否与其它在线账号冲突。"""
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")
    registry = _load_registry()
    _assert_online_nickname_available(registry, name, exclude_id=exclude_user_id or None)


def _demote_local_user_to_offline(user: dict) -> None:
    user.pop("email", None)
    user.pop("central_user_id", None)
    user["account_type"] = "offline"
    user.pop("upgraded_to_online_at", None)
    user["updated_at"] = datetime.now().isoformat()


async def reconcile_stale_online_bindings(
    email: str,
    *,
    central_user_id: str = "",
    exclude_user_id: Optional[str] = None,
) -> None:
    """根据中心服务器实时状态，清理本机已过期的在线账号绑定。"""
    import central_client

    email = (email or "").strip().lower()
    central_user_id = (central_user_id or "").strip()
    if not email and not central_user_id:
        return

    central_owner = None
    if email:
        try:
            central_owner = await central_client.lookup_central_user(email=email)
        except Exception:
            central_owner = None

    registry = _load_registry()
    changed = False

    for user in registry.get("users", []):
        uid = user.get("id")
        if exclude_user_id and uid == exclude_user_id:
            continue

        local_email = (user.get("email") or "").lower()
        local_cid = (user.get("central_user_id") or "").strip()
        if not local_email and not local_cid:
            continue

        should_clear = False

        if email and local_email == email:
            if not central_owner:
                should_clear = True
            elif local_cid and local_cid == central_owner.get("id"):
                should_clear = False
            else:
                should_clear = True

        if not should_clear and local_cid:
            try:
                exists = await central_client.central_user_exists(local_cid)
            except Exception:
                exists = False
            if not exists:
                should_clear = True

        if should_clear:
            _demote_local_user_to_offline(user)
            changed = True

    if changed:
        _save_registry(registry)


def get_account_type(user_id: str) -> str:
    user = get_public_user_by_id(user_id)
    if not user:
        return "offline"
    return user.get("account_type") or "offline"


def require_online_user(user_id: str) -> dict:
    user = get_public_user_by_id(user_id)
    if not user:
        raise HTTPException(404, "账户不存在")
    if user.get("account_type") != "online" or not user.get("central_user_id"):
        raise HTTPException(403, "此功能需绑定邮箱的注册账户")
    return user


async def _assert_online_account_can_login(user: dict) -> None:
    """在线账号登录前向中心服务器确认未被禁用或注销。"""
    if not _is_online_account(user):
        return

    import central_client
    from central_client import CentralServerError

    central_user_id = (user.get("central_user_id") or "").strip()
    if not central_user_id:
        raise HTTPException(400, "在线账号缺少中心绑定信息")

    try:
        central_user = await central_client.lookup_central_user(user_id=central_user_id)
    except CentralServerError as exc:
        msg = exc.message or ""
        if exc.status_code == 502 or "无法连接中心服务器" in msg:
            return
        code = exc.status_code if 400 <= exc.status_code < 600 else 502
        raise HTTPException(code, msg)

    if not central_user:
        raise HTTPException(403, "中心账号不存在或已注销")
    status = central_user.get("status") or "active"
    if status in ("disabled", "frozen"):
        raise HTTPException(403, "账号已冻结")
    if status == "deleted":
        raise HTTPException(403, "账号已注销")


async def _login_or_provision_online_user(
    name: str,
    password: str,
    *,
    revoke_token: Optional[str] = None,
    revoke_others: bool = False,
    default_locale: str = "en",
) -> dict:
    """本机无对应账号时，向中心服务器验证并在本机创建/恢复在线账号绑定。"""
    import central_client
    from central_client import CentralServerError

    try:
        central_res = await central_client.login_central(nickname=name, password=password)
    except CentralServerError as exc:
        code = exc.status_code if 400 <= exc.status_code < 600 else 401
        if code == 502:
            raise HTTPException(502, exc.message)
        raise HTTPException(code, exc.message or "登录失败")

    central_user = central_res.get("user") or {}
    central_id = (central_user.get("id") or "").strip()
    email = (central_user.get("email") or "").strip().lower()
    nickname = (central_user.get("nickname") or name).strip()
    if not central_id or not email:
        raise HTTPException(502, "中心服务器未返回完整用户信息")

    await reconcile_stale_online_bindings(email, central_user_id=central_id)

    registry = _load_registry()
    existing = None
    for user in registry.get("users", []):
        if user.get("central_user_id") == central_id:
            existing = user
            break

    if existing:
        _check_user_password(existing, password or "")
        revoke_session(revoke_token)
        if revoke_others:
            revoke_other_sessions(existing["id"], keep_token=None)
        _user_dir(existing["id"]).mkdir(parents=True, exist_ok=True)
        await sync_user_avatar_from_center(existing)
        return _login_response(existing)

    return create_online_user(
        nickname,
        password,
        email=email,
        central_user_id=central_id,
        default_locale=default_locale,
    )


async def login_user(
    user_id: str,
    password: str,
    revoke_token: Optional[str] = None,
    *,
    revoke_others: bool = False,
    user_name: str = "",
    default_locale: str = "en",
) -> dict:
    registry = _load_registry()
    uid = (user_id or "").strip()
    if not uid:
        name = (user_name or "").strip()
        if not name:
            raise HTTPException(400, "请输入昵称")
        matches = [
            u for u in registry.get("users", [])
            if isinstance(u, dict) and _normalize_name(u.get("name") or "") == _normalize_name(name)
        ]
        if not matches:
            return await _login_or_provision_online_user(
                name,
                password,
                revoke_token=revoke_token,
                revoke_others=revoke_others,
                default_locale=default_locale,
            )
        online_matches = [u for u in matches if _is_online_account(u)]
        if online_matches:
            if len(online_matches) > 1:
                raise HTTPException(400, "存在多个同名在线账号")
            uid = online_matches[0]["id"]
        elif len(matches) > 1:
            raise HTTPException(400, "存在多个同名账号")
        else:
            uid = matches[0]["id"]

    user = _find_user(registry, uid)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")
    await _assert_online_account_can_login(user)

    revoke_session(revoke_token)
    if revoke_others:
        revoke_other_sessions(uid, keep_token=None)
    user_dir = _user_dir(uid)
    user_dir.mkdir(parents=True, exist_ok=True)
    await sync_user_avatar_from_center(user)
    return _login_response(user)


def logout_user(session_token: Optional[str]) -> dict:
    revoke_session(session_token)
    return {"ok": True}


async def update_user(user_id: str, name: str, session_user_id: str) -> dict:
    require_same_user(session_user_id, user_id)

    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "昵称不能为空")
    if len(name) > 40:
        raise HTTPException(400, "昵称过长")

    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    if _is_online_account(user):
        _assert_online_nickname_available(registry, name, exclude_id=user_id)
        import central_client
        from central_client import CentralServerError

        central_user_id = (user.get("central_user_id") or "").strip()
        email = (user.get("email") or "").strip()
        if not central_user_id or not email:
            raise HTTPException(400, "在线账号缺少中心绑定信息，无法同步昵称")
        try:
            await central_client.update_user_nickname(
                user_id=central_user_id,
                email=email,
                nickname=name,
            )
        except CentralServerError as exc:
            code = exc.status_code if 400 <= exc.status_code < 600 else 502
            raise HTTPException(code, exc.message)
    else:
        _assert_offline_nickname_allowed(registry, name, exclude_id=user_id)

    user["name"] = name
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    return _public_user(user)


def update_user_locale(user_id: str, locale: str, session_user_id: str) -> dict:
    require_same_user(session_user_id, user_id)

    locale = normalize_locale(locale)
    registry = _load_registry()
    user = _find_user(registry, user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    user["locale"] = locale
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    _sync_user_locale_to_ui_state(user_id, locale)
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
    _purge_user(user_id)
    return {"deleted": user_id}


def _purge_user(user_id: str) -> None:
    registry = _load_registry()
    user_dir = _user_dir(user_id)
    if user_dir.exists():
        shutil.rmtree(user_dir)

    registry["users"] = [u for u in registry.get("users", []) if u["id"] != user_id]
    _save_registry(registry)
    revoke_sessions_for_user(user_id)
    try:
        import vault_manager

        vault_manager.clear_sessions_for_user(user_id)
    except Exception:
        pass
    try:
        import gallery_manager

        gallery_manager.clear_sessions_for_user(user_id)
    except Exception:
        pass


async def delete_my_account(
    session_user_id: str,
    password: str,
    vault_password: str,
    gallery_password: str,
) -> dict:
    registry = _load_registry()
    user = _find_user(registry, session_user_id)
    if not user:
        raise HTTPException(404, "账号不存在")

    _check_user_password(user, password or "")

    import vault_manager
    import gallery_manager

    if vault_manager.is_initialized():
        if not (vault_password or "").strip():
            raise HTTPException(400, "请输入密码库独立密码")
        vault_manager.verify_master_password(vault_password)

    if gallery_manager.is_initialized():
        if not (gallery_password or "").strip():
            raise HTTPException(400, "请输入图库独立密码")
        gallery_manager.verify_master_password(gallery_password)

    if _is_online_account(user):
        email = (user.get("email") or "").strip()
        if not email:
            raise HTTPException(400, "在线账号缺少邮箱，无法注销中心账户")
        import central_client
        from central_client import CentralServerError

        try:
            await central_client.deactivate_account(email=email, password=password)
        except CentralServerError as exc:
            raise HTTPException(
                exc.status_code if 400 <= exc.status_code < 600 else 502,
                exc.message,
            )

    user_id = user["id"]
    _purge_user(user_id)
    return {"ok": True, "deleted": user_id}


def cancel_account_deletion(session_user_id: str) -> dict:
    registry = _load_registry()
    user = _find_user(registry, session_user_id)
    if not user:
        raise HTTPException(404, "账号不存在")
    if not user.get("deletion_at"):
        raise HTTPException(400, "当前账号未处于注销流程")

    user.pop("deletion_at", None)
    user.pop("deletion_scheduled_at", None)
    user["updated_at"] = datetime.now().isoformat()
    _save_registry(registry)
    return _public_user(user)


def process_pending_deletions() -> int:
    registry = _load_registry()
    now = datetime.now()
    to_purge: list[str] = []
    for user in registry.get("users", []):
        deletion_at = user.get("deletion_at")
        if not deletion_at:
            continue
        try:
            at = datetime.fromisoformat(deletion_at)
        except ValueError:
            continue
        if at <= now:
            to_purge.append(user["id"])
    for user_id in to_purge:
        _purge_user(user_id)
    return len(to_purge)


def start_deletion_scheduler(data_root: Path) -> None:
    global _deletion_scheduler_started
    if _deletion_scheduler_started:
        return
    _deletion_scheduler_started = True
    process_pending_deletions()

    def loop() -> None:
        while True:
            try:
                process_pending_deletions()
            except Exception:
                pass
            time.sleep(300)

    threading.Thread(target=loop, daemon=True).start()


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

    return {
        "files": files,
        "vault_enc": vault_enc,
        "icons": icons,
        "avatar": _pack_avatar_b64(user_dir),
    }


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
            "locale": _resolve_user_locale(user),
        },
        "files": packed["files"],
        "vault_enc": packed["vault_enc"],
        "icons": packed["icons"],
        "avatar": packed.get("avatar"),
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

    _restore_avatar_from_bundle(user_dir, bundle)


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

    _restore_avatar_from_bundle(user_dir, bundle)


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
    bundle_locale = bundle_user.get("locale")
    if bundle_locale in SUPPORTED_LOCALES:
        user["locale"] = bundle_locale
    registry.setdefault("users", []).append(user)
    _save_registry(registry)
    return _login_response(user)

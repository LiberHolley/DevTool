"""LAN access PIN and IP whitelist when server binds 0.0.0.0."""

import fnmatch
import hashlib
import json
import secrets
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

_lan_mode = False
_data_dir: Optional[Path] = None
_tokens: dict[str, float] = {}
_TOKEN_TTL = 86400 * 7
_CONFIG_NAME = "lan_access.json"


def set_lan_mode(enabled: bool, data_dir: Path) -> Optional[str]:
    """Enable LAN mode; on first run generates a 6-digit PIN and returns it for console display."""
    global _lan_mode, _data_dir
    _lan_mode = enabled
    _data_dir = data_dir
    if not enabled:
        return None
    cfg = _load_config()
    if not cfg.get("pin_hash"):
        pin = f"{secrets.randbelow(900000) + 100000:06d}"
        cfg["pin_hash"] = _hash_pin(pin)
        cfg.setdefault("allowed_ips", [])
        cfg["created_at"] = datetime.now().isoformat()
        _save_config(cfg)
        return pin
    return None


def is_lan_mode() -> bool:
    return _lan_mode


def _config_path() -> Path:
    if not _data_dir:
        raise RuntimeError("LAN access not initialized")
    return _data_dir / _CONFIG_NAME


def _normalize_pin(pin: str) -> str:
    """Strip whitespace and map fullwidth digits to ASCII."""
    pin = (pin or "").strip()
    out: list[str] = []
    for ch in pin:
        if "\uff10" <= ch <= "\uff19":
            out.append(chr(ord(ch) - 0xFEE0))
        elif not ch.isspace():
            out.append(ch)
    return "".join(out)


def _hash_pin(pin: str) -> str:
    return hashlib.sha256(_normalize_pin(pin).encode("utf-8")).hexdigest()


def _load_config() -> dict[str, Any]:
    path = _config_path()
    if not path.is_file():
        return {"pin_hash": None, "allowed_ips": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"pin_hash": None, "allowed_ips": []}
    except (json.JSONDecodeError, OSError):
        return {"pin_hash": None, "allowed_ips": []}


def _save_config(cfg: dict[str, Any]) -> None:
    _data_dir.mkdir(parents=True, exist_ok=True)
    _config_path().write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def is_loopback(host: str) -> bool:
    h = (host or "").strip().lower()
    return h in ("127.0.0.1", "::1", "localhost") or h.startswith("127.")


def _ip_allowed(host: str, patterns: list[str]) -> bool:
    if not patterns:
        return True
    for pattern in patterns:
        p = (pattern or "").strip()
        if not p:
            continue
        if fnmatch.fnmatch(host, p):
            return True
    return False


def _token_valid(token: str) -> bool:
    exp = _tokens.get(token)
    if not exp:
        return False
    if time.time() > exp:
        _tokens.pop(token, None)
        return False
    return True


def is_lan_public_api(path: str, method: str) -> bool:
    if path == "/api/health":
        return True
    if path == "/api/app-config" and method == "GET":
        return True
    if path == "/api/lan/status" and method == "GET":
        return True
    if path == "/api/locale/detect" and method == "GET":
        return True
    if path == "/api/lan/unlock" and method == "POST":
        return True
    if path == "/api/users" and method in ("GET", "POST"):
        return True
    if path == "/api/users/login" and method == "POST":
        return True
    if path == "/api/users/import" and method == "POST":
        return True
    return False


def check_client(host: str, lan_token: Optional[str], path: str, method: str) -> tuple[bool, Optional[str]]:
    if not _lan_mode:
        return True, None
    if is_loopback(host):
        return True, None
    if is_lan_public_api(path, method):
        return True, None

    cfg = _load_config()
    allowed_ips = cfg.get("allowed_ips") or []
    if allowed_ips and not _ip_allowed(host, allowed_ips):
        return False, "当前 IP 不在局域网白名单"

    if cfg.get("pin_hash"):
        if not lan_token or not _token_valid(lan_token):
            return False, "need_lan_pin"
    return True, None


def get_status() -> dict[str, Any]:
    cfg = _load_config()
    allowed = cfg.get("allowed_ips") or []
    return {
        "lan_mode": _lan_mode,
        "pin_required": bool(cfg.get("pin_hash")),
        "whitelist_enabled": bool(allowed),
        "allowed_ips": allowed,
    }


def verify_pin(pin: str) -> dict[str, Any]:
    cfg = _load_config()
    normalized = _normalize_pin(pin)
    if not normalized:
        raise HTTPException(401, "请输入 PIN")
    if not cfg.get("pin_hash"):
        token = secrets.token_urlsafe(32)
        _tokens[token] = time.time() + _TOKEN_TTL
        return {"lan_token": token, "expires_in": _TOKEN_TTL}
    if _hash_pin(normalized) != cfg["pin_hash"]:
        raise HTTPException(401, "PIN 错误")
    token = secrets.token_urlsafe(32)
    _tokens[token] = time.time() + _TOKEN_TTL
    return {"lan_token": token, "expires_in": _TOKEN_TTL}


def regenerate_pin() -> str:
    """Generate a new 6-digit PIN and invalidate existing LAN tokens."""
    pin = f"{secrets.randbelow(900000) + 100000:06d}"
    cfg = _load_config()
    cfg["pin_hash"] = _hash_pin(pin)
    cfg.setdefault("allowed_ips", [])
    cfg["updated_at"] = datetime.now().isoformat()
    _save_config(cfg)
    _tokens.clear()
    return pin


def update_config(allowed_ips: Optional[list[str]] = None, new_pin: Optional[str] = None) -> dict[str, Any]:
    cfg = _load_config()
    if allowed_ips is not None:
        cfg["allowed_ips"] = [p.strip() for p in allowed_ips if p and p.strip()]
    if new_pin is not None:
        pin = _normalize_pin(new_pin)
        if len(pin) < 4:
            raise HTTPException(400, "PIN 至少 4 位")
        cfg["pin_hash"] = _hash_pin(pin)
        _tokens.clear()
    _save_config(cfg)
    return get_status()

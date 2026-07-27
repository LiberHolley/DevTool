"""Per-user Cursor SDK integration (API key + local agent chat)."""

import base64
import contextlib
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Generator, Mapping, Optional

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from request_scope import get_user_data_dir, get_user_id

import data_layout

logger = logging.getLogger(__name__)

_CONFIG_NAME = "cursor.json"
_pepper_path: Optional[Path] = None
_pepper_lock = threading.Lock()
_active_chat_lock = threading.Lock()
_active_chats: dict[str, dict[str, Any]] = {}
_config_lock = threading.RLock()

CURSOR_API_BASE = "https://api.cursor.com"
CURSOR_HTTP_TIMEOUT = 30.0

MAX_FILE_CONTEXT_CHARS = 12000
DEFAULT_MODEL = "composer-2.5"
DEFAULT_CONTEXT_LIMIT = 200_000
SDK_BASE_SYSTEM_TOKENS = 467
SDK_TOOL_DEFINITIONS_TOKENS = 7600
SDK_SUBAGENT_TOKENS = 824
VALID_MODES = ("agent", "plan", "ask", "debug", "multitask")
SDK_MODES = frozenset({"agent", "plan"})
DEFAULT_MODE = "agent"
DEFAULT_PROXY_HOST = "127.0.0.1"
DEFAULT_PROXY_PORT = 7890

MODE_PROMPT_PREFIX: dict[str, str] = {
    "ask": (
        "[Ask mode] Read and analyze only — do not create, edit, or delete files. "
        "Answer questions about the codebase without making changes.\n\n"
    ),
    "debug": (
        "[Debug mode] Investigate bugs systematically. Gather runtime evidence, "
        "form hypotheses, and verify before fixing.\n\n"
    ),
    "multitask": (
        "[Multitask mode] Break complex work into parallel subtasks. "
        "Delegate independent pieces and synthesize results.\n\n"
    ),
}


def init(data_dir: Path) -> None:
    global _pepper_path
    _pepper_path = data_dir / ".devtool_pepper"
    with _pepper_lock:
        if not _pepper_path.exists():
            _pepper_path.write_bytes(secrets.token_bytes(32))
    _patch_cursor_sdk_bridge_on_windows()


def _patch_cursor_sdk_bridge_on_windows() -> None:
    """Windows: cursor-sdk uses selectors on pipe stderr, which fails with WinError 10038."""
    if os.name != "nt":
        return
    try:
        import cursor_sdk._bridge as bridge_module
        from cursor_sdk.errors import CursorSDKError
    except ImportError:
        return

    if getattr(bridge_module, "_devtool_read_discovery_patched", False):
        return

    def _read_discovery_threaded(process, timeout: float) -> Mapping[str, Any]:
        if process.stderr is None:
            raise CursorSDKError("Bridge process stderr is unavailable")

        deadline = time.monotonic() + timeout
        stderr_lines: list[str] = []
        discovery: Optional[Mapping[str, Any]] = None
        reader_error: Optional[BaseException] = None
        done = threading.Event()

        def reader() -> None:
            nonlocal discovery, reader_error
            try:
                while not done.is_set():
                    if time.monotonic() > deadline:
                        break
                    line = process.stderr.readline()
                    if not line:
                        if process.poll() is not None:
                            break
                        time.sleep(0.05)
                        continue
                    stderr_lines.append(line)
                    parsed = bridge_module.parse_discovery_line(line)
                    if parsed is not None:
                        discovery = parsed
                        done.set()
                        return
            except Exception as exc:
                reader_error = exc
                done.set()

        thread = threading.Thread(target=reader, daemon=True)
        thread.start()
        done.wait(timeout=max(0.0, deadline - time.monotonic()))

        if reader_error is not None:
            raise reader_error
        if discovery is not None:
            return discovery

        exit_code = process.poll()
        if exit_code is not None:
            raise CursorSDKError(
                f"Bridge exited before discovery with status {exit_code}: "
                + "".join(stderr_lines)
            )
        raise CursorSDKError("Timed out waiting for bridge discovery")

    bridge_module._read_discovery = _read_discovery_threaded
    bridge_module._devtool_read_discovery_patched = True
    logger.info("Applied Windows-safe cursor-sdk bridge discovery patch")


def _config_path() -> Path:
    return get_user_data_dir() / _CONFIG_NAME


def _user_cipher_key(user_id: str) -> bytes:
    if not _pepper_path:
        raise RuntimeError("cursor_agent not initialized")
    pepper = _pepper_path.read_bytes()
    return hashlib.sha256(user_id.encode("utf-8") + pepper).digest()


def _encrypt_secret(user_id: str, plaintext: str) -> str:
    aes = AESGCM(_user_cipher_key(user_id))
    nonce = os.urandom(12)
    blob = aes.encrypt(nonce, plaintext.encode("utf-8"), None)
    return base64.b64encode(nonce + blob).decode("ascii")


def _decrypt_secret(user_id: str, encoded: str) -> str:
    raw = base64.b64decode(encoded)
    nonce, blob = raw[:12], raw[12:]
    aes = AESGCM(_user_cipher_key(user_id))
    return aes.decrypt(nonce, blob, None).decode("utf-8")


def _key_hint(api_key: str) -> str:
    key = api_key.strip()
    if len(key) <= 8:
        return "••••"
    return f"{'•' * (len(key) - 4)}{key[-4:]}"


def _load_config(user_id: str) -> dict[str, Any]:
    import db

    with _config_lock:
        data = db.get_document(user_id, "cursor", default=None)
        if isinstance(data, dict):
            data = dict(data)
            data.pop("sessions", None)
            return data
        path = get_user_data_dir() / _CONFIG_NAME
        if not path.is_file():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return {}
            data.pop("sessions", None)
            db.put_document(user_id, "cursor", data)
            return data
        except (json.JSONDecodeError, OSError):
            return {}


def _save_config(user_id: str, data: dict[str, Any]) -> None:
    import db

    with _config_lock:
        payload = dict(data)
        payload.pop("sessions", None)
        db.put_document(user_id, "cursor", payload)


def _session_store_key(cwd: str) -> str:
    cwd_norm = str(Path(cwd).resolve())
    return hashlib.sha256(cwd_norm.encode("utf-8")).hexdigest()[:16]


def _load_sessions(project_id: Optional[str]) -> dict[str, Any]:
    if not project_id:
        return {}
    return data_layout.load_cursor_sessions(project_id).get("sessions", {})


def _save_sessions(project_id: Optional[str], sessions: dict[str, Any]) -> None:
    if not project_id:
        return
    data_layout.save_cursor_sessions(project_id, {"sessions": sessions})


def _get_api_key(user_id: str) -> Optional[str]:
    enc = _load_config(user_id).get("api_key_enc")
    if not enc:
        return None
    try:
        return _decrypt_secret(user_id, enc)
    except Exception:
        logger.warning("Failed to decrypt Cursor API key for user %s", user_id)
        return None


def _normalize_mode(mode: Optional[str]) -> str:
    raw = (mode or DEFAULT_MODE).strip().lower()
    return raw if raw in VALID_MODES else DEFAULT_MODE


def _sdk_mode(mode: str) -> str:
    return "plan" if mode == "plan" else "agent"


def _resolve_model(model: Optional[str], allowed: Optional[list[str]] = None) -> str:
    base_id = _model_base_id(model)
    if not base_id:
        return _pick_fallback_model(allowed) if allowed else DEFAULT_MODEL
    return _coerce_model_for_api(base_id, allowed)


def _pick_fallback_model(allowed: list[str]) -> str:
    if DEFAULT_MODEL in allowed:
        return DEFAULT_MODEL
    if "default" in allowed:
        return "default"
    return allowed[0] if allowed else DEFAULT_MODEL


def _coerce_model_for_api(
    model: Optional[str],
    allowed: Optional[list[str]] = None,
) -> str:
    raw = (model or "").strip()
    if "::" in raw:
        raw = raw.split("::", 1)[0].strip()
    if not raw or raw.lower() == "auto":
        return _pick_fallback_model(allowed) if allowed else DEFAULT_MODEL
    if not allowed:
        return raw
    allowed_set = set(allowed)
    if raw in allowed_set:
        return raw
    lower_map = {m.lower(): m for m in allowed}
    if raw.lower() in lower_map:
        return lower_map[raw.lower()]
    fallback = _pick_fallback_model(allowed)
    logger.warning("Cursor model %s is not available; using %s", raw, fallback)
    return fallback


def _model_is_allowed(model: str, allowed: list[str]) -> bool:
    if not model or model.lower() == "auto":
        return True
    return model in allowed or model.lower() in {m.lower() for m in allowed}


def _fetch_allowed_models(api_key: str, proxy_cfg: Mapping[str, Any]) -> list[str]:
    bases, _, _, _ = _get_model_catalog(api_key, proxy_cfg)
    return bases


def _sanitize_stored_model(
    cfg: dict[str, Any],
    valid_keys: set[str],
    allowed_bases: list[str],
    choices_by_base: dict[str, list[dict[str, Any]]],
) -> bool:
    stored = cfg.get("model")
    if not stored or str(stored).lower() == "auto":
        return False
    raw = str(stored)
    normalized = _normalize_model_key(raw, valid_keys, allowed_bases, choices_by_base)
    if normalized in valid_keys:
        if normalized != raw:
            logger.info("Normalized stored Cursor model %s -> %s", raw, normalized)
            cfg["model"] = normalized
            return True
        return False
    logger.warning("Stored Cursor model %s is unavailable; resetting to auto", raw)
    cfg["model"] = "auto"
    return True


_THINKING_VALUE_RANK: dict[str, int] = {
    "xhigh": 1000,
    "extra-high": 950,
    "extra_high": 950,
    "high": 800,
    "medium": 500,
    "low": 200,
    "minimal": 100,
    "none": 0,
}

_MODEL_TIER_RANK: tuple[tuple[str, int], ...] = (
    ("opus-4-8", 900),
    ("opus-4-7", 880),
    ("opus-4-6", 860),
    ("opus-4-5", 840),
    ("gpt-5.5", 850),
    ("gpt-5.4", 820),
    ("gpt-5.3", 800),
    ("gpt-5.2", 780),
    ("gpt-5.1", 760),
    ("composer-2.5", 750),
    ("composer-2", 700),
    ("codex-max", 700),
    ("sonnet-4-6", 650),
    ("sonnet-4-5", 630),
    ("sonnet-4", 600),
    ("gemini-3.1-pro", 620),
    ("kimi-k2.5", 610),
    ("codex", 550),
    ("grok-build", 400),
    ("haiku", 300),
    ("flash", 250),
    ("mini", 150),
    ("nano", 100),
)


def _model_family(model_id: str, label: str = "") -> str:
    text = f"{model_id} {label}".lower()
    if "gpt" in text:
        return "gpt"
    if "composer" in text:
        return "composer"
    if "flash" in text:
        return "flash"
    if "gemini" in text:
        return "gemini"
    if any(token in text for token in ("opus", "sonnet", "haiku")):
        return "claude"
    if "grok" in text:
        return "grok"
    if "codex" in text:
        return "codex"
    if "kimi" in text:
        return "kimi"
    return "other"


def _model_tier_rank(model_id: str, label: str = "") -> int:
    text = f"{model_id} {label}".lower()
    for pattern, score in _MODEL_TIER_RANK:
        if pattern in text:
            return score
    return 100


def _thinking_rank_from_params(params: list[dict[str, str]]) -> int:
    for param in params:
        if param.get("id") == "thinking":
            value = str(param.get("value", "")).lower()
            return _THINKING_VALUE_RANK.get(value, 400)
    return 0


def _thinking_rank_from_text(text: str) -> int:
    lowered = (text or "").lower()
    best = 0
    for value, rank in _THINKING_VALUE_RANK.items():
        if value == "none":
            continue
        if value in lowered:
            best = max(best, rank)
    return best


def _model_choice_rank(model_id: str, label: str, params: list[dict[str, str]]) -> int:
    thinking = _thinking_rank_from_params(params)
    if not thinking:
        thinking = _thinking_rank_from_text(f"{model_id} {label}")
    return thinking + _model_tier_rank(model_id, label)


def _title_param_value(value: str) -> str:
    return str(value or "").replace("_", " ").replace("-", " ").title()


def _choice_badge(params: list[dict[str, str]]) -> str:
    for param in params:
        param_id = str(param.get("id", "")).lower()
        value = str(param.get("value", "")).lower()
        if param_id == "thinking" and value:
            return _title_param_value(value)
        if param_id == "fast" and value == "true":
            return "Fast"
    return ""


def _strip_badge_from_label(label: str, badge: str) -> str:
    if not badge:
        return label
    raw = str(label or "").strip()
    suffixes = (
        f" · {badge}",
        f" {badge}",
        f" ({badge})",
        f" - {badge}",
    )
    lowered = raw.lower()
    for suffix in suffixes:
        if lowered.endswith(suffix.lower()):
            return raw[: -len(suffix)].strip()
    return raw


def _model_selection_key(model_id: str, params: list[dict[str, str]]) -> str:
    if not params:
        return model_id
    parts = sorted(f"{param['id']}={param['value']}" for param in params)
    return f"{model_id}::{','.join(parts)}"


def _parse_model_key(key: str) -> tuple[str, list[dict[str, str]]]:
    raw = (key or "").strip()
    if not raw or raw.lower() == "auto":
        return "auto", []
    if "::" not in raw:
        return raw, []
    model_id, param_str = raw.split("::", 1)
    params: list[dict[str, str]] = []
    for part in param_str.split(","):
        if "=" not in part:
            continue
        param_id, value = part.split("=", 1)
        params.append({"id": param_id, "value": value})
    return model_id, params


def _model_base_id(model: Optional[str]) -> str:
    model_id, _ = _parse_model_key(model or "")
    return model_id if model_id != "auto" else ""


def _make_model_choice(
    model_id: str,
    label: str,
    description: str,
    params: list[dict[str, str]],
    *,
    is_default: bool = False,
) -> dict[str, Any]:
    badge = _choice_badge(params)
    clean_label = _strip_badge_from_label(label or model_id, badge)
    return {
        "id": model_id,
        "key": _model_selection_key(model_id, params),
        "label": clean_label or model_id,
        "badge": badge,
        "description": description or "",
        "params": params,
        "rank": _model_choice_rank(model_id, f"{clean_label} {badge}", params),
        "is_default": is_default,
    }


def _sdk_model_to_choices(model: Any) -> list[dict[str, Any]]:
    base_id = str(getattr(model, "id", "") or "").strip()
    if not base_id or base_id == "default":
        return []

    display_name = str(getattr(model, "display_name", "") or base_id)
    description = str(getattr(model, "description", "") or "")
    variants = list(getattr(model, "variants", ()) or ())
    parameters = list(getattr(model, "parameters", ()) or ())
    choices: list[dict[str, Any]] = []

    if variants:
        for variant in variants:
            params = [
                {"id": param.id, "value": param.value}
                for param in list(getattr(variant, "params", ()) or ())
            ]
            label = str(getattr(variant, "display_name", "") or display_name or base_id)
            if params and not getattr(variant, "display_name", ""):
                param_bits = [f"{param['id']}={param['value']}" for param in params]
                label = f"{label} · {', '.join(param_bits)}"
            variant_desc = str(getattr(variant, "description", "") or description)
            is_default = bool(getattr(variant, "is_default", False))
            choices.append(
                _make_model_choice(
                    base_id, label, variant_desc, params, is_default=is_default,
                )
            )
        return _single_display_choice(choices)

    thinking_def = next(
        (param for param in parameters if getattr(param, "id", "") == "thinking"),
        None,
    )
    thinking_values = list(getattr(thinking_def, "values", ()) or ()) if thinking_def else []
    if thinking_values:
        for value_def in thinking_values:
            value = str(getattr(value_def, "value", "") or "")
            if not value:
                continue
            params = [{"id": "thinking", "value": value}]
            value_label = str(getattr(value_def, "display_name", "") or value)
            label = f"{display_name} · {value_label}" if display_name else f"{base_id} · {value_label}"
            choices.append(_make_model_choice(base_id, label, description, params))
        return _single_display_choice(choices)

    choices.append(_make_model_choice(base_id, display_name, description, []))
    return choices


def _bridge_proxy_url(proxy_cfg: Mapping[str, Any]) -> Optional[str]:
    return _proxy_url(proxy_cfg) if _proxy_enabled(proxy_cfg) else None


def _default_key_for_base(choices: list[dict[str, Any]]) -> str:
    for choice in choices:
        if choice.get("is_default"):
            return choice["key"]
    return choices[0]["key"]


def _single_display_choice(choices: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not choices:
        return []
    for choice in choices:
        if choice.get("is_default"):
            return [choice]
    return [max(choices, key=lambda item: item.get("rank", 0))]


def _heuristic_flat_to_model_key(
    flat_id: str,
    allowed_bases: list[str],
    choices_by_base: dict[str, list[dict[str, Any]]],
) -> str:
    rest = flat_id.strip()
    if not rest:
        return flat_id

    extra_params: list[dict[str, str]] = []
    if rest.endswith("-fast"):
        extra_params.append({"id": "fast", "value": "true"})
        rest = rest[:-5]

    if rest in choices_by_base:
        base_choices = choices_by_base[rest]
        if extra_params:
            key = _model_selection_key(rest, extra_params)
            if any(choice["key"] == key for choice in base_choices):
                return key
            return _default_key_for_base(base_choices)
        if not extra_params:
            return _default_key_for_base(base_choices)

    lower_map = {base.lower(): base for base in allowed_bases}
    if rest.lower() in lower_map:
        base = lower_map[rest.lower()]
        base_choices = choices_by_base.get(base, [])
        if extra_params:
            key = _model_selection_key(base, extra_params)
            if any(choice["key"] == key for choice in base_choices):
                return key
            if base_choices:
                return _default_key_for_base(base_choices)
        if not extra_params and base_choices:
            return _default_key_for_base(base_choices)
        return _model_selection_key(base, extra_params) if extra_params else base

    for base in sorted(allowed_bases, key=len, reverse=True):
        prefix = f"{base}-"
        if not rest.startswith(prefix):
            continue
        suffix = rest[len(prefix):]
        params = list(extra_params)
        if suffix.startswith("thinking-"):
            params.insert(0, {"id": "thinking", "value": suffix[len("thinking-"):]})
        elif suffix in _THINKING_VALUE_RANK:
            params.insert(0, {"id": "thinking", "value": suffix})
        else:
            continue
        key = _model_selection_key(base, params)
        base_choices = choices_by_base.get(base, [])
        if any(choice["key"] == key for choice in base_choices):
            return key
        if base_choices:
            return _default_key_for_base(base_choices)
        return base

    return flat_id


def _normalize_model_key(
    key: str,
    choice_keys: set[str],
    allowed_bases: list[str],
    choices_by_base: dict[str, list[dict[str, Any]]],
) -> str:
    raw = (key or "").strip()
    if not raw or raw.lower() == "auto":
        return "auto"
    if raw in choice_keys:
        return raw

    if "::" in raw:
        model_id, params = _parse_model_key(raw)
        coerced_id = _coerce_model_for_api(model_id, allowed_bases)
        normalized = _model_selection_key(coerced_id, params)
        if normalized in choice_keys:
            return normalized

    heuristic = _heuristic_flat_to_model_key(raw, allowed_bases, choices_by_base)
    if heuristic in choice_keys:
        return heuristic
    return raw


def _get_model_catalog(
    api_key: str,
    proxy_cfg: Mapping[str, Any],
) -> tuple[list[str], list[dict[str, Any]], set[str], dict[str, list[dict[str, Any]]]]:
    proxy_url = _bridge_proxy_url(proxy_cfg)
    choices: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    bases: list[str] = []
    choices_by_base: dict[str, list[dict[str, Any]]] = {}

    try:
        for sdk_model in _list_models_sdk(api_key, proxy_url):
            base_id = str(getattr(sdk_model, "id", "") or "").strip()
            if not base_id or base_id == "default":
                continue
            bases.append(base_id)
            for choice in _sdk_model_to_choices(sdk_model):
                key = choice["key"]
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                choices.append(choice)
                choices_by_base.setdefault(base_id, []).append(choice)
    except Exception as exc:
        logger.warning("Cursor SDK model list failed: %s", exc)

    unique_choices: list[dict[str, Any]] = []
    unique_by_label: dict[str, dict[str, Any]] = {}
    for choice in choices:
        label_key = str(choice.get("label") or choice.get("id") or "").strip().lower()
        if not label_key:
            continue
        existing = unique_by_label.get(label_key)
        if existing is None or choice.get("rank", 0) > existing.get("rank", 0):
            unique_by_label[label_key] = choice
    for choice in choices:
        label_key = str(choice.get("label") or choice.get("id") or "").strip().lower()
        if unique_by_label.get(label_key) is choice:
            unique_choices.append(choice)

    choices = unique_choices
    choices.sort(key=lambda item: (-item["rank"], item["label"].lower()))
    return bases, choices, {choice["key"] for choice in choices}, {
        choice["id"]: [choice] for choice in choices
    }


def _list_models_sdk(api_key: str, proxy_url: Optional[str]) -> list[Any]:
    from cursor_sdk import Cursor

    with _proxy_environment(proxy_url):
        return Cursor.models.list(api_key=api_key)


def _build_model_choices(
    api_key: str,
    proxy_cfg: Mapping[str, Any],
) -> list[dict[str, Any]]:
    _, choices, _, _ = _get_model_catalog(api_key, proxy_cfg)
    return choices


def _model_selection_for_sdk(
    model_key: Optional[str],
    allowed: Optional[list[str]] = None,
    choices_by_base: Optional[dict[str, list[dict[str, Any]]]] = None,
) -> Any:
    from cursor_sdk.types import ModelParameterValue, ModelSelection

    raw = (model_key or "").strip()
    if not raw or raw.lower() == "auto":
        return _pick_fallback_model(allowed) if allowed else DEFAULT_MODEL

    model_id, params = _parse_model_key(raw)
    if not params and choices_by_base is not None:
        heuristic = _heuristic_flat_to_model_key(raw, allowed or [], choices_by_base)
        if heuristic != raw:
            model_id, params = _parse_model_key(heuristic)

    coerced_id = _coerce_model_for_api(model_id, allowed)
    if params:
        return ModelSelection(
            id=coerced_id,
            params=tuple(
                ModelParameterValue(id=param["id"], value=param["value"])
                for param in params
            ),
        )
    return coerced_id


def _proxy_user_settings_payload(proxy_cfg: Mapping[str, Any]) -> dict[str, Any]:
    """Cursor User settings.json fields required for HTTP proxy + HTTP/1.1 (disable Http2)."""
    proxy_url = _proxy_url(proxy_cfg)
    return {
        "cursor.proxy": {
            "enabled": True,
            "host": proxy_cfg["host"],
            "port": proxy_cfg["port"],
            "type": "http",
        },
        "cursor.general.disableHttp2": True,
        "http.proxy": proxy_url,
        "http.proxySupport": "override",
        "http.proxyStrictSSL": False,
    }


def _default_proxy_config() -> dict[str, Any]:
    return {
        "enabled": False,
        "host": DEFAULT_PROXY_HOST,
        "port": DEFAULT_PROXY_PORT,
        "gpt_only": True,
    }


def _get_proxy_config(cfg: dict[str, Any]) -> dict[str, Any]:
    raw = cfg.get("proxy")
    defaults = _default_proxy_config()
    if not isinstance(raw, dict):
        return dict(defaults)
    port_raw = raw.get("port", defaults["port"])
    try:
        port = int(port_raw)
    except (TypeError, ValueError):
        port = defaults["port"]
    if port <= 0 or port > 65535:
        port = defaults["port"]
    host = str(raw.get("host") or defaults["host"]).strip() or defaults["host"]
    return {
        "enabled": bool(raw.get("enabled", defaults["enabled"])),
        "host": host,
        "port": port,
        "gpt_only": bool(raw.get("gpt_only", defaults["gpt_only"])),
    }


def _is_gpt_model(model: Optional[str]) -> bool:
    return "gpt" in (model or "").lower()


def _proxy_url(proxy_cfg: Mapping[str, Any]) -> str:
    return f"http://{proxy_cfg['host']}:{proxy_cfg['port']}"


def _proxy_enabled(proxy_cfg: Mapping[str, Any]) -> bool:
    return bool(proxy_cfg.get("enabled"))


def _should_use_proxy_for_http(
    proxy_cfg: Mapping[str, Any],
    model: Optional[str],
    *,
    for_api: bool = False,
) -> bool:
    """Whether Python httpx calls to api.cursor.com should use the proxy."""
    if not _proxy_enabled(proxy_cfg):
        return False
    if for_api:
        return True
    if not proxy_cfg.get("gpt_only"):
        return True
    return _is_gpt_model(_resolve_model(model))


def _should_use_proxy(
    proxy_cfg: Mapping[str, Any],
    model: Optional[str],
    *,
    for_api: bool = False,
) -> bool:
    return _should_use_proxy_for_http(proxy_cfg, model, for_api=for_api)


def _cursor_user_settings_path() -> Path:
    if os.name == "nt":
        appdata = os.environ.get("APPDATA", "")
        return Path(appdata) / "Cursor" / "User" / "settings.json"
    home = Path.home()
    config_path = home / ".config" / "Cursor" / "User" / "settings.json"
    if config_path.parent.is_dir():
        return config_path
    return home / "Library" / "Application Support" / "Cursor" / "User" / "settings.json"


def _read_cursor_user_settings() -> dict[str, Any]:
    path = _cursor_user_settings_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError) as exc:
        logger.warning("Failed to read Cursor user settings at %s: %s", path, exc)
        return {}


def _write_cursor_user_settings(data: dict[str, Any]) -> None:
    path = _cursor_user_settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=4), encoding="utf-8")


def _sync_cursor_user_settings_for_agent(proxy_cfg: Mapping[str, Any]) -> None:
    """Sync HTTP/1.1 + optional proxy into Cursor User settings.json for the SDK bridge."""
    settings = _read_cursor_user_settings()
    settings["cursor.general.disableHttp2"] = True
    proxy_url = _proxy_url(proxy_cfg)
    if _proxy_enabled(proxy_cfg):
        settings.update(_proxy_user_settings_payload(proxy_cfg))
    else:
        for key in ("http.proxy", "http.proxySupport", "http.proxyStrictSSL", "cursor.proxy"):
            settings.pop(key, None)
    _write_cursor_user_settings(settings)


def _sync_cursor_proxy_to_user_settings(proxy_cfg: Mapping[str, Any]) -> None:
    """Mirror DevTool proxy into %APPDATA%/Cursor/User/settings.json for the local SDK bridge."""
    _sync_cursor_user_settings_for_agent(proxy_cfg)


@contextlib.contextmanager
def _proxy_environment(proxy_url: Optional[str]):
    if not proxy_url:
        yield
        return
    env_keys = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY")
    previous = {key: os.environ.get(key) for key in env_keys}
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        os.environ[key] = proxy_url
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    try:
        yield
    finally:
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def _cursor_http_client(api_key: str, proxy_url: Optional[str] = None) -> httpx.Client:
    kwargs: dict[str, Any] = {
        "timeout": CURSOR_HTTP_TIMEOUT,
        "http2": False,
    }
    if proxy_url:
        kwargs["proxy"] = proxy_url
    return httpx.Client(**kwargs)


def _format_cursor_agent_error(exc: Any, proxy_cfg: Mapping[str, Any]) -> str:
    msg = str(exc)
    if "502" in msg or getattr(exc, "status", None) == 502:
        if _proxy_enabled(proxy_cfg):
            return (
                f"{msg}。请确认本地代理软件已运行，且主机/端口与 Cursor 设置一致"
                f"（当前为 {proxy_cfg['host']}:{proxy_cfg['port']}）。"
            )
        return (
            f"{msg}。若在国内网络环境，请在 Cursor 设置中启用代理"
            f"（默认 127.0.0.1:7890）。"
        )
    return msg


def _build_local_agent_options(
    work_path: Path,
    cfg: dict[str, Any],
    model: Optional[str],
) -> dict[str, Any]:
    proxy_cfg = _get_proxy_config(cfg)
    try:
        _sync_cursor_user_settings_for_agent(proxy_cfg)
    except OSError as exc:
        logger.warning("Failed to sync Cursor user settings: %s", exc)
    return {
        "cwd": str(work_path.resolve()),
        "settingSources": ["user"],
        "network": {"useHttp1ForAgent": True},
    }


def _stored_model_display(cfg: dict[str, Any]) -> str:
    raw = cfg.get("model")
    if not raw or str(raw).lower() == "auto":
        return "auto"
    return str(raw)


def _session_key(project_id: Optional[str], cwd: str, file_path: Optional[str] = None) -> str:
    base = _session_store_key(cwd)
    if file_path:
        fp_norm = str(Path(file_path).resolve())
        fp_hash = hashlib.sha256(fp_norm.encode("utf-8")).hexdigest()[:12]
        return f"{base}:{fp_hash}"
    return base


def get_account_status() -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    connected = bool(cfg.get("api_key_enc"))
    return {
        "connected": connected,
        "key_hint": cfg.get("key_hint") or "",
        "model": _stored_model_display(cfg),
        "mode": _normalize_mode(cfg.get("mode")),
        "proxy": _get_proxy_config(cfg),
    }


def set_proxy_config(
    enabled: Optional[bool] = None,
    host: Optional[str] = None,
    port: Optional[int] = None,
    gpt_only: Optional[bool] = None,
) -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    proxy_cfg = _get_proxy_config(cfg)
    if enabled is not None:
        proxy_cfg["enabled"] = bool(enabled)
    if host is not None:
        cleaned = host.strip()
        if not cleaned:
            raise HTTPException(400, "代理主机不能为空")
        proxy_cfg["host"] = cleaned
    if port is not None:
        if port <= 0 or port > 65535:
            raise HTTPException(400, "代理端口无效")
        proxy_cfg["port"] = int(port)
    if gpt_only is not None:
        proxy_cfg["gpt_only"] = bool(gpt_only)
    cfg["proxy"] = proxy_cfg
    _save_config(user_id, cfg)
    try:
        _sync_cursor_proxy_to_user_settings(proxy_cfg)
    except OSError as exc:
        logger.warning("Failed to sync Cursor proxy settings: %s", exc)
    return get_account_status()


def set_preferences(
    model: Optional[str] = None,
    mode: Optional[str] = None,
) -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    if mode is not None:
        cfg["mode"] = _normalize_mode(mode)
    if model is not None:
        m = (model or "").strip()
        if not m:
            raise HTTPException(400, "模型不能为空")
        if m.lower() != "auto":
            api_key = _get_api_key(user_id)
            if api_key:
                proxy_cfg = _get_proxy_config(cfg)
                bases, _, choice_keys, choices_by_base = _get_model_catalog(api_key, proxy_cfg)
                m = _normalize_model_key(m, choice_keys, bases, choices_by_base)
                if choice_keys and m not in choice_keys:
                    raise HTTPException(
                        400,
                        f"模型不可用: {m}。请从列表中选择可用模型。",
                    )
        cfg["model"] = m.lower() if m.lower() == "auto" else m
    _save_config(user_id, cfg)
    return get_account_status()


def _cursor_http_error_message(response: httpx.Response) -> str:
    try:
        data = response.json()
        if isinstance(data, dict):
            for key in ("message", "error"):
                val = data.get(key)
                if isinstance(val, str) and val.strip():
                    return val.strip()
                if isinstance(val, dict) and val.get("message"):
                    return str(val["message"])
    except (json.JSONDecodeError, ValueError):
        pass
    text = (response.text or "").strip()
    return text[:240] if text else f"HTTP {response.status_code}"


def _validate_cursor_api_key_http(api_key: str, proxy_url: Optional[str] = None) -> None:
    """Validate via Cursor Cloud API (no local Node bridge required)."""
    try:
        with _cursor_http_client(api_key, proxy_url) as client:
            response = client.get(f"{CURSOR_API_BASE}/v0/me", auth=(api_key, ""))
    except httpx.RequestError as exc:
        raise HTTPException(400, f"无法连接 Cursor API：{exc}")

    if response.status_code == 401:
        raise HTTPException(
            400,
            "API Key 无效或已过期。请在 Cursor 控制台 → API Keys 创建用户 API Key（格式通常为 crsr_…），"
            "不要使用 OpenAI 的 sk-… 密钥。",
        )
    if response.status_code == 403:
        raise HTTPException(400, f"API Key 无权限：{_cursor_http_error_message(response)}")
    if response.status_code >= 400:
        raise HTTPException(400, f"API Key 验证失败：{_cursor_http_error_message(response)}")


def _list_models_http(api_key: str, proxy_url: Optional[str] = None) -> list[str]:
    with _cursor_http_client(api_key, proxy_url) as client:
        response = client.get(f"{CURSOR_API_BASE}/v0/models", auth=(api_key, ""))
    if response.status_code == 401:
        raise HTTPException(400, "API Key 无效，请重新连接")
    if response.status_code >= 400:
        raise HTTPException(400, f"获取模型列表失败：{_cursor_http_error_message(response)}")
    data = response.json()
    models = data.get("models", [])
    if not isinstance(models, list):
        return []
    return [str(m) for m in models if m]


def set_api_key(api_key: str) -> dict[str, Any]:
    user_id = get_user_id()
    key = (api_key or "").strip()
    if not key:
        raise HTTPException(400, "API Key 不能为空")

    if key.startswith("sk-"):
        raise HTTPException(
            400,
            "这像是 OpenAI API Key（sk-…）。Cursor 页需要 Cursor 用户 API Key（crsr_…），"
            "请在 Cursor 控制台 → API Keys 创建。",
        )

    cfg = _load_config(user_id)
    proxy_cfg = _get_proxy_config(cfg)
    proxy_url = _proxy_url(proxy_cfg) if _should_use_proxy(proxy_cfg, None, for_api=True) else None
    _validate_cursor_api_key_http(key, proxy_url)

    cfg["api_key_enc"] = _encrypt_secret(user_id, key)
    cfg["key_hint"] = _key_hint(key)
    cfg.setdefault("model", "auto")
    cfg.setdefault("mode", DEFAULT_MODE)
    _save_config(user_id, cfg)
    return get_account_status()


def disconnect() -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    cfg.pop("api_key_enc", None)
    cfg.pop("key_hint", None)
    _save_config(user_id, cfg)
    return {"ok": True, "connected": False}


def clear_session(
    project_id: Optional[str],
    cwd: Optional[str],
    file_path: Optional[str] = None,
) -> dict[str, Any]:
    if not project_id:
        return {"ok": True}
    sessions = _load_sessions(project_id)
    if cwd:
        sessions.pop(_session_key(project_id, cwd, file_path), None)
    else:
        sessions.clear()
    _save_sessions(project_id, sessions)
    return {"ok": True}


def cancel_active_chat() -> dict[str, Any]:
    user_id = get_user_id()
    with _active_chat_lock:
        entry = _active_chats.get(user_id)
    if not entry:
        return {"ok": True, "cancelled": False}
    run = entry.get("run")
    if run is None:
        return {"ok": True, "cancelled": False}
    try:
        run.cancel()
        return {"ok": True, "cancelled": True}
    except Exception as exc:
        logger.warning("Failed to cancel Cursor chat for user %s: %s", user_id, exc)
        return {"ok": True, "cancelled": False}


def _register_active_run(user_id: str, run: Any) -> None:
    with _active_chat_lock:
        _active_chats[user_id] = {"run": run}


def _unregister_active_run(user_id: str, run: Any) -> None:
    with _active_chat_lock:
        current = _active_chats.get(user_id)
        if current and current.get("run") is run:
            _active_chats.pop(user_id, None)


def list_models() -> dict[str, Any]:
    user_id = get_user_id()
    api_key = _get_api_key(user_id)
    if not api_key:
        raise HTTPException(400, "未连接 Cursor API Key")

    cfg = _load_config(user_id)
    proxy_cfg = _get_proxy_config(cfg)
    bases, choices, _, _ = _get_model_catalog(api_key, proxy_cfg)
    if not choices:
        raise HTTPException(
            400,
            "无法获取 Cursor 模型列表。请确认已安装 Node.js，并在需要时启用代理后重启后端。",
        )
    models = [
        {
            "id": choice["id"],
            "key": choice["key"],
            "label": choice["label"],
            "badge": choice["badge"],
            "description": choice["description"],
            "params": choice["params"],
            "rank": choice.get("rank", 0),
            "family": _model_family(choice["id"], choice["label"]),
        }
        for choice in choices
    ]
    return {"models": models, "model_ids": bases}


def _read_file_snippet(file_path: str, max_chars: int = MAX_FILE_CONTEXT_CHARS) -> Optional[str]:
    path = Path(file_path)
    if not path.is_file():
        return None
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    if len(text) > max_chars:
        return text[:max_chars] + "\n…（已截断）"
    return text


def _estimate_tokens(text: str) -> int:
    if not text:
        return 0
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return max(0, (cjk + 1) // 2 + (other + 3) // 4)


def _context_limit_for_model(model: Optional[str]) -> int:
    resolved = _resolve_model(model)
    if resolved.startswith("composer"):
        return 200_000
    if resolved.startswith("gpt-4"):
        return 128_000
    return DEFAULT_CONTEXT_LIMIT


def _format_token_count(tokens: int) -> str:
    if tokens >= 1000:
        value = tokens / 1000
        text = f"{value:.1f}".rstrip("0").rstrip(".")
        return f"~{text}K"
    return str(tokens)


def get_context_usage(
    cwd: Optional[str],
    file_path: Optional[str],
    mode: Optional[str],
    model: Optional[str],
    pending_message: Optional[str],
    history: Optional[list[dict[str, Any]]],
) -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    chat_mode = _normalize_mode(mode or cfg.get("mode"))
    resolved_model = _resolve_model(model or cfg.get("model"))
    limit = _context_limit_for_model(resolved_model)

    prefix = MODE_PROMPT_PREFIX.get(chat_mode, "")
    system_tokens = SDK_BASE_SYSTEM_TOKENS + _estimate_tokens(prefix)
    tool_tokens = SDK_TOOL_DEFINITIONS_TOKENS
    rules_tokens = 0
    skills_tokens = 0
    mcp_tokens = 0
    subagent_tokens = SDK_SUBAGENT_TOKENS if chat_mode == "multitask" else 0
    summarized_tokens = 0

    work_cwd = (cwd or "").strip()
    workspace_lines: list[str] = []
    if work_cwd:
        workspace_lines.append(f"工作目录: {work_cwd}")
    if file_path:
        workspace_lines.append(f"当前打开的文件: {file_path}")
    snippet = _read_file_snippet(file_path) if file_path else None
    if snippet:
        workspace_lines.append(f"文件内容:\n```\n{snippet}\n```")
    workspace_tokens = _estimate_tokens("\n\n".join(workspace_lines))

    conv_parts: list[str] = []
    for item in history or []:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "user").strip()
        content = str(item.get("content") or "").strip()
        if content:
            conv_parts.append(f"{role}: {content}")
    pending = (pending_message or "").strip()
    if pending:
        conv_parts.append(f"pending: {pending}")
    conversation_tokens = _estimate_tokens("\n\n".join(conv_parts)) + workspace_tokens

    categories = [
        {"id": "system_prompt", "label": "System prompt", "tokens": system_tokens, "color": "#8b949e"},
        {"id": "tool_definitions", "label": "Tool definitions", "tokens": tool_tokens, "color": "#a371f7"},
        {"id": "rules", "label": "Rules", "tokens": rules_tokens, "color": "#3fb950"},
        {"id": "skills", "label": "Skills", "tokens": skills_tokens, "color": "#d4a72c"},
        {"id": "mcp", "label": "MCP", "tokens": mcp_tokens, "color": "#f778ba"},
        {"id": "subagent_definitions", "label": "Subagent definitions", "tokens": subagent_tokens, "color": "#539bf5"},
        {"id": "summarized_conversation", "label": "Summarized conversation", "tokens": summarized_tokens, "color": "#f85149"},
        {"id": "conversation", "label": "Conversation", "tokens": conversation_tokens, "color": "#db6d28"},
    ]

    used = sum(item["tokens"] for item in categories)
    percent = min(100, round((used / limit) * 100)) if limit else 0

    return {
        "model": resolved_model,
        "limit_tokens": limit,
        "used_tokens": used,
        "percent_full": percent,
        "used_label": _format_token_count(used),
        "limit_label": _format_token_count(limit),
        "categories": categories,
        "estimated": True,
    }


def _build_prompt(message: str, cwd: str, file_path: Optional[str], mode: str) -> str:
    parts: list[str] = []
    parts.append(f"工作目录: {cwd}")
    if file_path:
        parts.append(f"当前打开的文件: {file_path}")
        snippet = _read_file_snippet(file_path)
        if snippet:
            parts.append(f"文件内容:\n```\n{snippet}\n```")
    body = message.strip()
    prefix = MODE_PROMPT_PREFIX.get(mode, "")
    if prefix:
        body = prefix + body
    parts.append(body)
    return "\n\n".join(parts)


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _save_agent_session(user_id: str, project_id: Optional[str], session_key: str, agent_id: str) -> None:
    if not project_id:
        return
    sessions = _load_sessions(project_id)
    sessions[session_key] = {
        "agent_id": agent_id,
        "updated_at": datetime.now().isoformat(),
    }
    _save_sessions(project_id, sessions)


def stream_chat_sse(
    message: str,
    cwd: Optional[str],
    file_path: Optional[str],
    project_id: Optional[str],
    new_session: bool,
    mode: Optional[str] = None,
    model: Optional[str] = None,
) -> Generator[str, None, None]:
    user_id = get_user_id()
    text = (message or "").strip()
    if not text:
        yield _sse({"type": "error", "message": "消息不能为空"})
        return

    api_key = _get_api_key(user_id)
    if not api_key:
        yield _sse({"type": "error", "message": "未连接 Cursor，请先在对话栏配置 API Key"})
        return

    try:
        from cursor_sdk import Agent, CursorAgentError
    except ImportError:
        yield _sse({"type": "error", "message": "cursor-sdk 未安装，请运行 pip install cursor-sdk"})
        return

    work_cwd = (cwd or "").strip() or os.path.expanduser("~")
    work_path = Path(work_cwd)
    if not work_path.is_dir():
        yield _sse({"type": "error", "message": f"工作目录不存在: {work_cwd}"})
        return

    cfg = _load_config(user_id)
    chat_mode = _normalize_mode(mode or cfg.get("mode"))
    proxy_cfg = _get_proxy_config(cfg)
    bases, _, choice_keys, choices_by_base = _get_model_catalog(api_key, proxy_cfg)
    if _sanitize_stored_model(cfg, choice_keys, bases, choices_by_base):
        _save_config(user_id, cfg)

    requested_raw = (model or cfg.get("model") or "").strip()
    if requested_raw and requested_raw.lower() != "auto":
        requested = _normalize_model_key(
            requested_raw, choice_keys, bases, choices_by_base,
        )
        if requested != requested_raw:
            logger.info("Normalized Cursor model %s -> %s", requested_raw, requested)
            if not model:
                cfg["model"] = requested
                _save_config(user_id, cfg)
    else:
        requested = requested_raw or "auto"

    model_for_sdk = _model_selection_for_sdk(
        requested, bases or None, choices_by_base,
    )
    sdk_mode = _sdk_mode(chat_mode)
    session_key = _session_key(project_id, work_cwd, file_path)
    project_sessions = _load_sessions(project_id)
    agent_id = None if new_session else project_sessions.get(session_key, {}).get("agent_id")

    prompt = _build_prompt(text, str(work_path.resolve()), file_path, chat_mode)
    proxy_url = _proxy_url(proxy_cfg) if _proxy_enabled(proxy_cfg) else None

    try:
        from cursor_sdk.types import AgentOptions, SendOptions
        local_opts = _build_local_agent_options(work_path, cfg, requested)
        send_opts = SendOptions(mode=sdk_mode, model=model_for_sdk)

        with _proxy_environment(proxy_url):
            if agent_id and not new_session:
                try:
                    resume_opts = AgentOptions(api_key=api_key, local=local_opts)
                    with Agent.resume(agent_id, resume_opts) as agent:
                        yield from _stream_agent_run(agent, prompt, send_opts)
                    return
                except CursorAgentError:
                    agent_id = None

            with Agent.create(
                model=model_for_sdk,
                api_key=api_key,
                local=local_opts,
            ) as agent:
                _save_agent_session(user_id, project_id, session_key, agent.agent_id)
                yield from _stream_agent_run(agent, prompt, send_opts)
    except CursorAgentError as exc:
        yield _sse({
            "type": "error",
            "message": _format_cursor_agent_error(exc, proxy_cfg),
            "retryable": getattr(exc, "is_retryable", False),
        })
    except OSError as exc:
        winerr = getattr(exc, "winerror", None)
        if winerr == 10038:
            yield _sse({
                "type": "error",
                "message": (
                    "本地 Cursor SDK 桥接启动失败（Windows 环境）。请确认已安装 Node.js，"
                    "并尝试重启 DevTool 后端；若仍失败，请反馈给开发者。"
                ),
            })
        else:
            logger.exception("Cursor chat failed (OS error)")
            yield _sse({"type": "error", "message": str(exc)})
    except Exception as exc:
        logger.exception("Cursor chat failed")
        yield _sse({"type": "error", "message": str(exc)})


def _stream_agent_run(agent: Any, prompt: str, send_options: Any = None) -> Generator[str, None, None]:
    user_id = get_user_id()
    run = agent.send(prompt, send_options)
    _register_active_run(user_id, run)
    try:
        for chunk in run.iter_text():
            if chunk:
                yield _sse({"type": "delta", "text": chunk})
        result = run.wait()
        if result.status == "cancelled":
            yield _sse({"type": "cancelled"})
            return
        done_payload: dict[str, Any] = {
            "type": "done",
            "status": result.status,
            "agent_id": agent.agent_id,
        }
        if result.status == "error":
            detail = (result.result or "").strip()
            if detail:
                done_payload["message"] = detail
        yield _sse(done_payload)
    except GeneratorExit:
        try:
            run.cancel()
        except Exception:
            pass
        raise
    finally:
        _unregister_active_run(user_id, run)


CHAT_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024
CHAT_ATTACHMENT_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"}


def save_chat_attachment(filename: str, content: bytes, cwd: Optional[str] = None) -> dict:
    if len(content) > CHAT_ATTACHMENT_MAX_BYTES:
        raise HTTPException(400, f"附件超过 {CHAT_ATTACHMENT_MAX_BYTES // (1024 * 1024)}MB 限制")
    work = Path((cwd or "").strip() or os.path.expanduser("~")).expanduser().resolve()
    if not work.is_dir():
        raise HTTPException(400, f"工作目录不存在: {work}")
    safe_name = re.sub(r"[^\w.\- ]+", "_", (filename or "attachment").strip()) or "attachment"
    safe_name = Path(safe_name).name
    dest_dir = work / ".devtool-chat-attachments"
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{secrets.token_hex(8)}_{safe_name}"
    dest.write_bytes(content)
    ext = dest.suffix.lower()
    return {
        "path": str(dest),
        "name": safe_name,
        "is_image": ext in CHAT_ATTACHMENT_IMAGE_EXTS,
    }

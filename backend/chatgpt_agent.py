"""Per-user OpenAI ChatGPT integration (API key + streaming chat)."""

import base64
import hashlib
import json
import logging
import os
import secrets
import threading
from pathlib import Path
from typing import Any, Generator, Optional

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from request_scope import get_user_data_dir, get_user_id

logger = logging.getLogger(__name__)

_CONFIG_NAME = "chatgpt.json"
_pepper_path: Optional[Path] = None
_pepper_lock = threading.Lock()

DEFAULT_MODEL = "gpt-4o-mini"
OPENAI_BASE = "https://api.openai.com/v1"


def init(data_dir: Path) -> None:
    global _pepper_path
    _pepper_path = data_dir / ".devtool_pepper"
    with _pepper_lock:
        if not _pepper_path.exists():
            _pepper_path.write_bytes(secrets.token_bytes(32))


def _config_path() -> Path:
    return get_user_data_dir() / _CONFIG_NAME


def _user_cipher_key(user_id: str) -> bytes:
    if not _pepper_path:
        raise RuntimeError("chatgpt_agent not initialized")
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

    data = db.get_document(user_id, "chatgpt", default=None)
    if isinstance(data, dict):
        return data
    path = _config_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            db.put_document(user_id, "chatgpt", data)
            return data
        return {}
    except (json.JSONDecodeError, OSError):
        return {}


def _save_config(user_id: str, data: dict[str, Any]) -> None:
    import db

    db.put_document(user_id, "chatgpt", data)


def _get_api_key(user_id: str) -> Optional[str]:
    enc = _load_config(user_id).get("api_key_enc")
    if not enc:
        return None
    try:
        return _decrypt_secret(user_id, enc)
    except Exception:
        logger.warning("Failed to decrypt OpenAI API key for user %s", user_id)
        return None


def get_history() -> list[dict[str, Any]]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    history = cfg.get("history")
    return history if isinstance(history, list) else []


def save_history(messages: list[dict[str, Any]]) -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    trimmed = messages[-80:] if isinstance(messages, list) else []
    cfg["history"] = trimmed
    _save_config(user_id, cfg)
    return {"ok": True, "count": len(trimmed)}


def set_model(model: str) -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    cfg["model"] = (model or "").strip() or DEFAULT_MODEL
    _save_config(user_id, cfg)
    return get_account_status()


def get_account_status() -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    connected = bool(cfg.get("api_key_enc"))
    return {
        "connected": connected,
        "key_hint": cfg.get("key_hint") or "",
        "model": cfg.get("model") or DEFAULT_MODEL,
    }


def _validate_api_key(api_key: str) -> None:
    try:
        with httpx.Client(timeout=30.0) as client:
            res = client.get(
                f"{OPENAI_BASE}/models",
                headers={"Authorization": f"Bearer {api_key}"},
            )
        if res.status_code == 401:
            raise HTTPException(400, "API Key 无效或已过期")
        if res.status_code == 403:
            raise HTTPException(400, "API Key 无权限访问 OpenAI，请检查账号状态")
        if res.status_code >= 400:
            detail = (res.text or "").strip()
            raise HTTPException(400, f"API Key 验证失败: {detail[:200] or res.status_code}")
    except httpx.TimeoutException:
        raise HTTPException(400, "连接 OpenAI 超时，请检查网络或代理设置")
    except httpx.HTTPError as exc:
        raise HTTPException(400, f"无法连接 OpenAI: {exc}")


def set_api_key(api_key: str) -> dict[str, Any]:
    user_id = get_user_id()
    key = (api_key or "").strip().strip('"').strip("'")
    if key.lower().startswith("bearer "):
        key = key[7:].strip()
    if not key:
        raise HTTPException(400, "API Key 不能为空")
    if not key.startswith("sk-"):
        raise HTTPException(
            400,
            "这不像 OpenAI API Key（应以 sk- 开头）。请在 https://platform.openai.com/api-keys 创建密钥。",
        )
    _validate_api_key(key)
    cfg = _load_config(user_id)
    cfg["api_key_enc"] = _encrypt_secret(user_id, key)
    cfg["key_hint"] = _key_hint(key)
    cfg.setdefault("model", DEFAULT_MODEL)
    _save_config(user_id, cfg)
    return get_account_status()


def disconnect() -> dict[str, Any]:
    user_id = get_user_id()
    cfg = _load_config(user_id)
    cfg.pop("api_key_enc", None)
    cfg.pop("key_hint", None)
    _save_config(user_id, cfg)
    return {"ok": True, "connected": False}


def list_models() -> dict[str, Any]:
    user_id = get_user_id()
    api_key = _get_api_key(user_id)
    if not api_key:
        raise HTTPException(400, "未连接 OpenAI API Key")
    try:
        with httpx.Client(timeout=30.0) as client:
            res = client.get(
                f"{OPENAI_BASE}/models",
                headers={"Authorization": f"Bearer {api_key}"},
            )
        if res.status_code >= 400:
            raise HTTPException(400, res.text[:300])
        data = res.json()
        ids = [m.get("id") for m in data.get("data", []) if m.get("id")]
        chat_models = sorted([m for m in ids if "gpt" in m.lower() or "o1" in m.lower() or "o3" in m.lower()])
        return {"models": chat_models or ids[:50]}
    except httpx.HTTPError as exc:
        raise HTTPException(400, f"获取模型列表失败: {exc}")


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _normalize_history(history: list[dict[str, Any]]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in history or []:
        role = str(item.get("role") or "").strip()
        content = str(item.get("content") or "").strip()
        if role not in ("user", "assistant", "system") or not content:
            continue
        out.append({"role": role, "content": content})
    return out[-40:]


def stream_chat_sse(
    message: str,
    history: list[dict[str, Any]],
    model: Optional[str],
    new_session: bool,
) -> Generator[str, None, None]:
    user_id = get_user_id()
    text = (message or "").strip()
    if not text:
        yield _sse({"type": "error", "message": "消息不能为空"})
        return

    api_key = _get_api_key(user_id)
    if not api_key:
        yield _sse({"type": "error", "message": "未连接 OpenAI，请先配置 API Key"})
        return

    cfg = _load_config(user_id)
    use_model = (model or "").strip() or cfg.get("model") or DEFAULT_MODEL
    messages = [] if new_session else _normalize_history(history)
    messages.append({"role": "user", "content": text})

    payload = {
        "model": use_model,
        "messages": messages,
        "stream": True,
    }

    try:
        with httpx.Client(timeout=120.0) as client:
            with client.stream(
                "POST",
                f"{OPENAI_BASE}/chat/completions",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            ) as res:
                if res.status_code >= 400:
                    body = res.read().decode("utf-8", errors="replace")
                    yield _sse({"type": "error", "message": body[:500] or f"OpenAI 错误 {res.status_code}"})
                    return
                for line in res.iter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    chunk = line[5:].strip()
                    if chunk == "[DONE]":
                        break
                    try:
                        data = json.loads(chunk)
                    except json.JSONDecodeError:
                        continue
                    delta = (data.get("choices") or [{}])[0].get("delta", {})
                    piece = delta.get("content")
                    if piece:
                        yield _sse({"type": "delta", "text": piece})
                    err = data.get("error")
                    if err:
                        yield _sse({"type": "error", "message": err.get("message") or str(err)})
                        return
        yield _sse({"type": "done", "status": "ok", "model": use_model})
    except httpx.HTTPError as exc:
        yield _sse({"type": "error", "message": f"网络错误: {exc}"})
    except Exception as exc:
        logger.exception("ChatGPT chat failed")
        yield _sse({"type": "error", "message": str(exc)})

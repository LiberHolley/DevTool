"""Per-user Cursor SDK integration (API key + local agent chat)."""

import base64
import hashlib
import json
import logging
import os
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
    path = get_user_data_dir() / _CONFIG_NAME
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {}
        data.pop("sessions", None)
        return data
    except (json.JSONDecodeError, OSError):
        return {}


def _save_config(user_id: str, data: dict[str, Any]) -> None:
    path = get_user_data_dir() / _CONFIG_NAME
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = dict(data)
    payload.pop("sessions", None)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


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


def _resolve_model(model: Optional[str]) -> str:
    raw = (model or "").strip()
    if not raw or raw.lower() == "auto":
        return DEFAULT_MODEL
    return raw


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
    }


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


def _validate_cursor_api_key_http(api_key: str) -> None:
    """Validate via Cursor Cloud API (no local Node bridge required)."""
    try:
        with httpx.Client(timeout=CURSOR_HTTP_TIMEOUT) as client:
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


def _list_models_http(api_key: str) -> list[str]:
    with httpx.Client(timeout=CURSOR_HTTP_TIMEOUT) as client:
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

    _validate_cursor_api_key_http(key)

    cfg = _load_config(user_id)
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

    try:
        items = _list_models_http(api_key)
    except HTTPException:
        raise
    except httpx.RequestError as exc:
        raise HTTPException(400, f"无法连接 Cursor API：{exc}")
    except Exception as exc:
        raise HTTPException(400, f"获取模型列表失败: {exc}")
    return {"models": items}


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
        from cursor_sdk import Agent, CursorAgentError, LocalAgentOptions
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
    resolved_model = _resolve_model(model or cfg.get("model"))
    sdk_mode = _sdk_mode(chat_mode)
    session_key = _session_key(project_id, work_cwd, file_path)
    project_sessions = _load_sessions(project_id)
    agent_id = None if new_session else project_sessions.get(session_key, {}).get("agent_id")

    prompt = _build_prompt(text, str(work_path.resolve()), file_path, chat_mode)

    try:
        from cursor_sdk.types import AgentOptions, SendOptions
        local_opts = LocalAgentOptions(cwd=str(work_path.resolve()), setting_sources=[])
        send_opts = SendOptions(mode=sdk_mode, model=resolved_model)

        if agent_id and not new_session:
            try:
                resume_opts = AgentOptions(api_key=api_key, local=local_opts)
                with Agent.resume(agent_id, resume_opts) as agent:
                    yield from _stream_agent_run(agent, prompt, send_opts)
                return
            except CursorAgentError:
                agent_id = None

        with Agent.create(
            model=resolved_model,
            api_key=api_key,
            local=local_opts,
        ) as agent:
            _save_agent_session(user_id, project_id, session_key, agent.agent_id)
            yield from _stream_agent_run(agent, prompt, send_opts)
    except CursorAgentError as exc:
        yield _sse({
            "type": "error",
            "message": str(exc),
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
        yield _sse({
            "type": "done",
            "status": result.status,
            "agent_id": agent.agent_id,
        })
    except GeneratorExit:
        try:
            run.cancel()
        except Exception:
            pass
        raise
    finally:
        _unregister_active_run(user_id, run)

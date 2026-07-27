"""与 DevTool 中心服务器通信的 HTTP 客户端。"""

from typing import Any, Optional
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException

from central_config import CENTRAL_REQUEST_TIMEOUT, CENTRAL_SERVER_BASE_URL


class CentralServerError(Exception):
    def __init__(self, message: str, *, status_code: int = 502):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _base_url() -> str:
    return CENTRAL_SERVER_BASE_URL.rstrip("/")


async def check_health() -> dict:
    try:
        async with httpx.AsyncClient(timeout=CENTRAL_REQUEST_TIMEOUT) as client:
            res = await client.get(f"{_base_url()}/api/health")
            res.raise_for_status()
            return res.json()
    except httpx.HTTPError as exc:
        return {"ok": False, "reachable": False, "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "reachable": False, "error": str(exc)}


def _central_address_display(base_url: str) -> dict[str, Any]:
    parsed = urlparse(base_url.rstrip("/") or "")
    host = (parsed.hostname or "").strip()
    port = parsed.port
    scheme = (parsed.scheme or "http").strip()
    if not host:
        return {"host": "", "port": None, "address": base_url, "base_url": base_url.rstrip("/")}
    address = host
    if port and not ((scheme == "http" and port == 80) or (scheme == "https" and port == 443)):
        address = f"{host}:{port}"
    return {
        "host": host,
        "port": port,
        "address": address,
        "base_url": base_url.rstrip("/"),
    }


async def get_status() -> dict:
    """客户端可见的中心服务器状态（含连接地址）。"""
    base_url = _base_url()
    health = await check_health()
    reachable = bool(health.get("ok"))
    addr = _central_address_display(base_url)
    return {
        "enabled": True,
        "reachable": reachable,
        "status": "online" if reachable else "offline",
        **addr,
    }


async def _request(
    method: str,
    path: str,
    *,
    json: Optional[dict] = None,
    token: str = "",
) -> Any:
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = f"{_base_url()}{path}"
    try:
        async with httpx.AsyncClient(timeout=CENTRAL_REQUEST_TIMEOUT) as client:
            res = await client.request(method, url, json=json, headers=headers)
    except httpx.HTTPError as exc:
        raise CentralServerError(f"无法连接中心服务器: {exc}")

    try:
        data = res.json() if res.content else {}
    except ValueError:
        data = {"detail": res.text}

    if res.status_code >= 400:
        detail = data.get("detail") if isinstance(data, dict) else str(data)
        if isinstance(detail, list):
            detail = "; ".join(str(x) for x in detail)
        raise CentralServerError(detail or f"中心服务器错误 ({res.status_code})", status_code=res.status_code)
    return data


async def register_request(email: str, nickname: str, password: str) -> dict:
    return await _request(
        "POST",
        "/api/v1/auth/register/request",
        json={"email": email, "nickname": nickname, "password": password},
    )


async def register_confirm(email: str, code: str) -> dict:
    return await _request(
        "POST",
        "/api/v1/auth/register/confirm",
        json={"email": email, "code": code},
    )


async def check_nickname(nickname: str) -> dict:
    from urllib.parse import quote
    name = quote((nickname or "").strip())
    return await _request("GET", f"/api/v1/nicknames/check?nickname={name}")


async def check_email(email: str) -> dict:
    from urllib.parse import quote
    addr = quote((email or "").strip())
    return await _request("GET", f"/api/v1/emails/check?email={addr}")


async def lookup_central_user(*, email: str = "", user_id: str = "") -> Optional[dict]:
    from urllib.parse import quote
    email = (email or "").strip()
    user_id = (user_id or "").strip()
    if email:
        data = await _request("GET", f"/api/v1/users/lookup?email={quote(email)}")
    elif user_id:
        data = await _request("GET", f"/api/v1/users/lookup?user_id={quote(user_id)}")
    else:
        return None
    if not data.get("exists"):
        return None
    return data.get("user") if isinstance(data.get("user"), dict) else None


async def central_user_exists(user_id: str) -> bool:
    user_id = (user_id or "").strip()
    if not user_id:
        return False
    user = await lookup_central_user(user_id=user_id)
    return user is not None


async def update_user_nickname(*, user_id: str, email: str, nickname: str) -> dict:
    from urllib.parse import quote
    uid = quote((user_id or "").strip())
    return await _request(
        "PUT",
        f"/api/v1/users/{uid}/nickname",
        json={"email": email, "nickname": nickname},
    )


async def get_user_avatar_bytes(user_id: str) -> Optional[bytes]:
    from urllib.parse import quote
    uid = quote((user_id or "").strip())
    url = f"{_base_url()}/api/v1/users/{uid}/avatar"
    try:
        async with httpx.AsyncClient(timeout=CENTRAL_REQUEST_TIMEOUT) as client:
            res = await client.get(url)
    except httpx.HTTPError as exc:
        raise CentralServerError(f"无法连接中心服务器: {exc}")
    if res.status_code == 404:
        return None
    if res.status_code >= 400:
        raise CentralServerError(f"中心服务器错误 ({res.status_code})", status_code=res.status_code)
    return res.content or None


async def set_user_avatar(*, user_id: str, email: str, image_base64: str) -> dict:
    from urllib.parse import quote
    uid = quote((user_id or "").strip())
    return await _request(
        "PUT",
        f"/api/v1/users/{uid}/avatar",
        json={"email": email, "image_base64": image_base64},
    )


async def delete_user_avatar(*, user_id: str, email: str) -> dict:
    from urllib.parse import quote
    uid = quote((user_id or "").strip())
    return await _request(
        "DELETE",
        f"/api/v1/users/{uid}/avatar",
        json={"email": email},
    )


async def login_central(*, email: str = "", nickname: str = "", password: str = "") -> dict:
    return await _request(
        "POST",
        "/api/v1/auth/login",
        json={"email": email, "nickname": nickname, "password": password},
    )


async def deactivate_account(*, email: str = "", password: str = "") -> dict:
    login_res = await login_central(email=email, password=password)
    token = (login_res.get("token") or "").strip()
    if not token:
        raise CentralServerError("中心登录失败")
    return await _request(
        "POST",
        "/api/v1/users/deactivate",
        json={"password": password},
        token=token,
    )


async def get_notifications() -> dict:
    return await _request("GET", "/api/v1/notifications")


async def get_feedback_status(sender_id: str) -> dict:
    from urllib.parse import quote
    sid = quote((sender_id or "").strip())
    return await _request("GET", f"/api/v1/feedback/status?sender_id={sid}")


async def send_feedback(
    *,
    sender_id: str,
    sender_name: str,
    sender_email: str,
    message: str,
) -> dict:
    return await _request(
        "POST",
        "/api/v1/feedback",
        json={
            "sender_id": sender_id,
            "sender_name": sender_name,
            "sender_email": sender_email,
            "message": message,
        },
    )


async def send_presence_heartbeat(
    user_id: str,
    email: str,
    *,
    client_instance_id: str = "",
    app_version: str = "",
    interval_seconds: int = 60,
) -> dict:
    return await _request(
        "POST",
        "/api/v1/presence/heartbeat",
        json={
            "user_id": user_id,
            "email": email,
            "client_instance_id": client_instance_id,
            "app_version": app_version,
            "interval_seconds": interval_seconds,
        },
    )


async def get_presence_for_user(*, user_id: str, email: str = "") -> dict:
    from urllib.parse import urlencode

    params = {"user_id": (user_id or "").strip()}
    email = (email or "").strip()
    if email:
        params["email"] = email
    return await _request("GET", f"/api/v1/presence/me?{urlencode(params)}")


def raise_http(exc: CentralServerError) -> None:
    code = exc.status_code if 400 <= exc.status_code < 600 else 502
    raise HTTPException(code, exc.message)

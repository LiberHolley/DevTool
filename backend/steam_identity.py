"""Steam identity injected by Velis (env), single-user mode for DevTool."""

from __future__ import annotations

import base64
import os
import re
from dataclasses import dataclass
from typing import Optional
from urllib.request import Request, urlopen


@dataclass(frozen=True)
class SteamIdentity:
    steam_id_64: str
    persona_name: str
    avatar_url: str  # http(s) URL or data:image/...;base64,...


def steam_id_64() -> str:
    for key in ("VELIS_STEAM_ID_64", "DEVTOOL_STEAM_ID_64"):
        value = os.environ.get(key, "").strip()
        if value:
            return value
    return "Development"


def persona_name() -> str:
    for key in ("VELIS_STEAM_PERSONA_NAME", "DEVTOOL_STEAM_PERSONA_NAME"):
        value = os.environ.get(key, "").strip()
        if value:
            return value
    sid = steam_id_64()
    if sid == "Development":
        return "Development"
    return f"Steam {sid[-4:]}"


def avatar_url() -> str:
    for key in ("VELIS_STEAM_AVATAR_URL", "DEVTOOL_STEAM_AVATAR_URL"):
        value = os.environ.get(key, "").strip()
        if value:
            return value
    return ""


def current_identity() -> SteamIdentity:
    return SteamIdentity(
        steam_id_64=steam_id_64(),
        persona_name=persona_name(),
        avatar_url=avatar_url(),
    )


def user_id_for_steam(steam_id: Optional[str] = None) -> str:
    sid = (steam_id or steam_id_64()).strip() or "Development"
    safe = re.sub(r"[^0-9A-Za-z_-]+", "_", sid)
    return f"steam_{safe}"


def fetch_avatar_bytes(url: str) -> Optional[bytes]:
    url = (url or "").strip()
    if not url:
        return None
    try:
        if url.startswith("data:") and "," in url:
            header, payload = url.split(",", 1)
            if ";base64" in header:
                return base64.b64decode(payload)
            return payload.encode("utf-8")
        req = Request(url, headers={"User-Agent": "DevTool/Velis"})
        with urlopen(req, timeout=10) as resp:
            return resp.read()
    except Exception:
        return None

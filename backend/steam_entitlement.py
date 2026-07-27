"""Velis-written Steam DLC entitlement cache (local AppData, not cloud-synced)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from data_paths import resolve_data_dir

ENTITLEMENT_FILENAME = "steam-entitlement.json"


@dataclass(frozen=True)
class SteamEntitlementSnapshot:
    steam_id64: str
    entitled: bool
    steam_dlc_installed: bool
    local_enabled: bool
    verified_at: str
    raw: dict[str, Any]


def entitlement_path() -> Path:
    override = os.environ.get("VELIS_DEVTOOL_ENTITLEMENT_PATH", "").strip()
    if override:
        return Path(override)
    return resolve_data_dir() / ENTITLEMENT_FILENAME


def _snapshot_from_dict(data: dict[str, Any]) -> SteamEntitlementSnapshot:
    return SteamEntitlementSnapshot(
        steam_id64=str(data.get("steamId64") or data.get("steam_id64") or ""),
        entitled=bool(data.get("entitled")),
        steam_dlc_installed=bool(
            data.get("steamDlcInstalled", data.get("steam_dlc_installed"))
        ),
        local_enabled=bool(data.get("localEnabled", data.get("local_enabled"))),
        verified_at=str(data.get("verifiedAt") or data.get("verified_at") or ""),
        raw=data,
    )


def load_entitlement() -> Optional[SteamEntitlementSnapshot]:
    env_flag = os.environ.get("VELIS_DEVTOOL_ENTITLED", "").strip()
    if env_flag == "1":
        from steam_identity import steam_id_64

        return SteamEntitlementSnapshot(
            steam_id64=steam_id_64(),
            entitled=True,
            steam_dlc_installed=True,
            local_enabled=True,
            verified_at="env",
            raw={"source": "env"},
        )

    path = entitlement_path()
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    return _snapshot_from_dict(data)


def require_entitled() -> SteamEntitlementSnapshot:
    snap = load_entitlement()
    if snap is None:
        raise HTTPException(
            403,
            "未找到 Steam DLC 授权缓存。请先在 Velis 中启用 DevTool DLC 并通过 Velis 启动一次 DevTool。",
        )
    if not snap.entitled:
        detail = "DevTool DLC 未授权"
        if snap.steam_dlc_installed is False:
            detail = "当前 Steam 账号未拥有 DevTool DLC"
        raise HTTPException(403, detail)
    return snap


def seed_locale_from_velis() -> Optional[str]:
    """First-run locale seed from Velis (entitlement file or env). Returns zh/en or None."""
    from locale_utils import normalize_locale

    for key in ("VELIS_DEVTOOL_DEFAULT_LOCALE", "VELIS_LOCALE"):
        raw = os.environ.get(key, "").strip()
        if raw:
            return normalize_locale(raw)

    snap = load_entitlement()
    if snap is None:
        return None
    raw = (
        snap.raw.get("locale")
        or snap.raw.get("defaultLocale")
        or snap.raw.get("default_locale")
        or ""
    )
    raw = str(raw).strip()
    if not raw:
        return None
    return normalize_locale(raw)
"""Locale detection and normalization (zh / en only)."""

from __future__ import annotations

import ipaddress
import json
import urllib.error
import urllib.request
from typing import Optional

from starlette.requests import Request

SUPPORTED_LOCALES = ("zh", "en")
ZH_COUNTRY_CODES = frozenset({"CN", "TW", "HK", "MO"})


def normalize_locale(value: Optional[str]) -> str:
    if not value:
        return "en"
    raw = str(value).strip().lower()
    if raw.startswith("zh"):
        return "zh"
    if raw.startswith("en"):
        return "en"
    if raw in SUPPORTED_LOCALES:
        return raw
    return "en"


def locale_from_country(country_code: Optional[str]) -> str:
    code = (country_code or "").strip().upper()
    if code in ZH_COUNTRY_CODES:
        return "zh"
    return "en"


def locale_from_accept_language(header: Optional[str]) -> str:
    if not header:
        return "en"
    for part in header.split(","):
        token = part.split(";")[0].strip().lower()
        if not token:
            continue
        if token.startswith("zh"):
            return "zh"
        if token.startswith("en"):
            return "en"
    return "en"


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    return request.client.host if request.client else ""


def is_private_ip(ip: str) -> bool:
    if not ip:
        return True
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return True
    return bool(
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
    )


def _country_from_geo_ip(ip: str) -> Optional[str]:
    if not ip or is_private_ip(ip):
        return None
    url = f"http://ip-api.com/json/{ip}?fields=status,countryCode"
    try:
        with urllib.request.urlopen(url, timeout=2.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if data.get("status") == "success":
            return data.get("countryCode")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, ValueError):
        return None
    return None


def detect_locale_from_request(request: Request) -> tuple[str, str]:
    # Returning users: DevTool's own locale archive wins over Velis seed.
    try:
        import user_manager

        existing = user_manager.existing_steam_locale()
        if existing in SUPPORTED_LOCALES:
            return existing, "devtool"
    except Exception:
        pass

    # First run: seed from Velis entitlement / env written at launch.
    try:
        from steam_entitlement import seed_locale_from_velis

        seed = seed_locale_from_velis()
        if seed in SUPPORTED_LOCALES:
            return seed, "velis"
    except Exception:
        pass

    cf_country = request.headers.get("cf-ipcountry")
    if cf_country and cf_country.strip().upper() != "XX":
        return locale_from_country(cf_country), "ip"

    ip = get_client_ip(request)
    country = _country_from_geo_ip(ip)
    if country:
        return locale_from_country(country), "ip"

    accept = request.headers.get("accept-language")
    if accept:
        return locale_from_accept_language(accept), "accept-language"

    return "en", "default"

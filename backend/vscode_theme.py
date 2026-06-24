"""Sync DevTool theme / wallpaper appearance into OpenVSCode Server user settings."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Optional

import ui_state
from vscode_server import _server_data_root

THEME_TO_VSCODE = {
    "light": "DevTool Light",
    "soft": "DevTool Soft",
    "dark": "DevTool Dark",
    "slate": "DevTool Slate",
    "warm": "DevTool Warm",
    "contrast": "DevTool Contrast",
}

_SURFACE_MAP = {
    "editorBackground": "editor.background",
    "sideBarBackground": "sideBar.background",
    "activityBarBackground": "activityBar.background",
    "panelBackground": "panel.background",
    "statusBarBackground": "statusBar.background",
    "titleBarBackground": "titleBar.activeBackground",
    "tabBackground": "editorGroupHeader.tabsBackground",
}

_DERIVED_FROM_EDITOR = (
    "editorGutter.background",
    "minimap.background",
    "editorGroup.emptyBackground",
    "breadcrumb.background",
    "input.background",
)

_DERIVED_FROM_SIDEBAR = (
    "sideBarSectionHeader.background",
    "tab.inactiveBackground",
    "titleBar.inactiveBackground",
    "dropdown.background",
    "quickInput.background",
    "editorWidget.background",
    "menu.background",
    "list.hoverBackground",
    "list.inactiveSelectionBackground",
)

_DERIVED_FROM_PANEL = (
    "panelSectionHeader.background",
    "terminal.background",
)


def _settings_path() -> Path:
    path = _server_data_root() / "user-data" / "User" / "settings.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _load_settings() -> dict[str, Any]:
    path = _settings_path()
    if not path.is_file():
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def _save_settings(data: dict[str, Any]) -> None:
    path = _settings_path()
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _parse_css_color(value: str) -> Optional[tuple[int, int, int, float]]:
    if not value:
        return None
    value = value.strip()
    if value.startswith("#"):
        hexv = value[1:]
        if len(hexv) == 6:
            return int(hexv[0:2], 16), int(hexv[2:4], 16), int(hexv[4:6], 16), 1.0
        if len(hexv) == 8:
            r = int(hexv[0:2], 16)
            g = int(hexv[2:4], 16)
            b = int(hexv[4:6], 16)
            a = int(hexv[6:8], 16) / 255.0
            return r, g, b, a
        return None
    m = re.match(
        r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)",
        value,
    )
    if m:
        a = float(m.group(4)) if m.group(4) is not None else 1.0
        return int(float(m.group(1))), int(float(m.group(2))), int(float(m.group(3))), a
    m = re.match(
        r"color\s*\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*/\s*([\d.]+))?\s*\)",
        value,
        re.IGNORECASE,
    )
    if m:
        r = round(float(m.group(1)) * 255)
        g = round(float(m.group(2)) * 255)
        b = round(float(m.group(3)) * 255)
        a = float(m.group(4)) if m.group(4) is not None else 1.0
        return r, g, b, a
    return None


def _opacity_percent(payload: dict[str, Any], key: str, fallback: int) -> int:
    raw = payload.get(key)
    if raw is None:
        return fallback
    try:
        return max(35, min(100, int(raw)))
    except (TypeError, ValueError):
        return fallback


def _alpha_byte(payload: dict[str, Any], *, role: str = "surface") -> int:
    surface = _opacity_percent(payload, "surfaceOpacity", 92)
    glass = _opacity_percent(payload, "glassOpacity", max(35, surface - 6))
    pct = glass if role == "editor" else surface
    return max(0, min(255, round(pct / 100 * 255)))


def _to_vscode_color(
    value: str,
    *,
    wallpaper: bool,
    payload: dict[str, Any],
    role: str = "surface",
) -> Optional[str]:
    parsed = _parse_css_color(value)
    if not parsed:
        return None
    r, g, b, src_alpha = parsed
    if not wallpaper:
        return f"#{r:02x}{g:02x}{b:02x}"
    alpha = _alpha_byte(payload, role=role)
    if role == "editor" and src_alpha < 0.35:
        alpha = min(alpha, max(0, round(src_alpha * 255)))
    return f"#{r:02x}{g:02x}{b:02x}{alpha:02x}"


def _safe_ui_global() -> dict[str, Any]:
    try:
        state = ui_state.get_state()
    except Exception:
        return {}
    global_data = state.get("global") if isinstance(state, dict) else {}
    return global_data if isinstance(global_data, dict) else {}


def _theme_from_ui_state() -> str:
    theme = str(_safe_ui_global().get("theme") or "dark").strip().lower()
    return theme if theme in THEME_TO_VSCODE else "dark"


def _background_from_ui_state() -> dict[str, Any]:
    bg = _safe_ui_global().get("background")
    return bg if isinstance(bg, dict) else {"type": "none"}


def build_settings_patch(payload: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    payload = payload or {}
    theme_id = str(payload.get("theme") or _theme_from_ui_state()).strip().lower()
    if theme_id not in THEME_TO_VSCODE:
        theme_id = "dark"
    color_theme = THEME_TO_VSCODE[theme_id]

    bg_state = _background_from_ui_state()
    wallpaper = bool(payload.get("wallpaper"))
    if not payload and isinstance(bg_state, dict):
        wallpaper = bg_state.get("type") not in (None, "", "none")
    if theme_id == "contrast":
        wallpaper = False

    colors_in = payload.get("colors") if isinstance(payload.get("colors"), dict) else {}
    custom: dict[str, str] = {}

    for src, dst in _SURFACE_MAP.items():
        raw = colors_in.get(src)
        if not raw:
            continue
        role = "editor" if src == "editorBackground" else "surface"
        color = _to_vscode_color(str(raw), wallpaper=wallpaper, payload=payload, role=role)
        if color:
            custom[dst] = color

    editor = custom.get("editor.background")
    if editor:
        for key in _DERIVED_FROM_EDITOR:
            custom[key] = editor
        custom["tab.activeBackground"] = editor

    sidebar = custom.get("sideBar.background")
    if sidebar:
        for key in _DERIVED_FROM_SIDEBAR:
            custom[key] = sidebar
        border_raw = colors_in.get("border") or colors_in.get("sideBarBackground")
        if border_raw:
            border = _to_vscode_color(str(border_raw), wallpaper=wallpaper, payload=payload, role="surface")
            if border:
                custom["sideBar.border"] = border
                custom["panel.border"] = border
                custom["tab.border"] = border

    panel = custom.get("panel.background")
    if panel:
        for key in _DERIVED_FROM_PANEL:
            custom[key] = panel

    tab = custom.get("editorGroupHeader.tabsBackground")
    if tab and not custom.get("tab.inactiveBackground"):
        custom["tab.inactiveBackground"] = tab

    if wallpaper and custom:
        custom["focusBorder"] = custom.get("sideBar.border") or custom.get("editor.background") or "#58a6ff88"

    font_size = payload.get("fontSize")
    font_family = payload.get("fontFamily")

    patch: dict[str, Any] = {
        "workbench.colorTheme": color_theme,
        "window.autoDetectColorScheme": False,
        "workbench.reduceMotion": "on",
    }
    if custom:
        patch["workbench.colorCustomizations"] = {
            "*": custom,
            f"[{color_theme}]": custom,
        }
    if font_size:
        patch["editor.fontSize"] = max(10, min(24, int(font_size)))
    if font_family:
        patch["editor.fontFamily"] = str(font_family)
        patch["terminal.integrated.fontFamily"] = str(font_family)

    return patch


def sync_appearance(payload: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    patch = build_settings_patch(payload)
    current = _load_settings()
    current.update({k: v for k, v in patch.items() if k != "workbench.colorCustomizations"})
    if "workbench.colorCustomizations" in patch:
        allowed_themes = {f"[{name}]" for name in THEME_TO_VSCODE.values()}
        merged: dict[str, Any] = {}
        for key, value in (current.get("workbench.colorCustomizations") or {}).items():
            if key == "*" or key in allowed_themes:
                merged[key] = value
        merged.update(patch["workbench.colorCustomizations"])
        current["workbench.colorCustomizations"] = merged
    _save_settings(current)
    return {
        "ok": True,
        "settings_path": str(_settings_path()),
        "color_theme": patch.get("workbench.colorTheme"),
        "wallpaper": bool((payload or {}).get("wallpaper")),
    }

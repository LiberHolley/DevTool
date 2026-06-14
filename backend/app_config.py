"""Load project defaults from root app_config.json for API and about page."""

import json
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT_DIR / "app_config.json"

# 字段顺序与中文标签；about 页面按此展示
FIELD_META: list[tuple[str, str, bool]] = [
    ("app_name", "应用名称", False),
    ("version", "版本", False),
    ("description", "简介", False),
    ("author", "作者", False),
    ("homepage", "主页", True),
    ("repository", "仓库", True),
    ("license", "许可证", False),
    ("data_dir", "数据目录", True),
]

_cache: dict[str, Any] | None = None


def _read_file() -> dict[str, Any]:
    if not CONFIG_PATH.is_file():
        return {}
    with open(CONFIG_PATH, encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, dict) else {}


def load_config() -> dict[str, Any]:
    global _cache
    if _cache is None:
        _cache = _read_file()
    return _cache


def reload_config() -> dict[str, Any]:
    global _cache
    _cache = None
    return load_config()


def get_version() -> str:
    return str(load_config().get("version") or "0.0.0")


def get_app_name() -> str:
    return str(load_config().get("app_name") or "DevTool")


def get_public_about() -> dict[str, Any]:
    cfg = load_config()
    items: list[dict[str, Any]] = []
    for key, label, mono in FIELD_META:
        if key.startswith("_"):
            continue
        raw = cfg.get(key, "")
        value = raw.strip() if isinstance(raw, str) else raw
        if value == "" or value is None:
            display_value = None
        else:
            display_value = value
        items.append({
            "key": key,
            "label": label,
            "value": display_value,
            "mono": mono,
        })
    return {
        "source_file": "app_config.json",
        "app_name": get_app_name(),
        "version": get_version(),
        "items": items,
    }

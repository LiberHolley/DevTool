"""Per-user UI state persisted in data/users/{id}/ui_state.json."""

import copy
import json
from pathlib import Path
from typing import Any, Optional

from request_scope import get_user_data_dir

_STATE_VERSION = 1
_STATE_NAME = "ui_state.json"

# Default main-nav order for new users (liber account layout).
DEFAULT_SIDEBAR_NAV_ORDER = [
    "apps",
    "boards",
    "notes",
    "files",
    "code",
    "repos",
    "terminal",
]


def _state_path() -> Path:
    return get_user_data_dir() / _STATE_NAME


def _default_state() -> dict[str, Any]:
    return {
        "version": _STATE_VERSION,
        "global": {
            "sidebar_nav_order": list(DEFAULT_SIDEBAR_NAV_ORDER),
        },
        "projects": {},
    }


def _load_raw() -> dict[str, Any]:
    path = _state_path()
    if not path.is_file():
        return _default_state()
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return _default_state()
        data.setdefault("version", _STATE_VERSION)
        data.setdefault("global", {})
        data.setdefault("projects", {})
        if not isinstance(data["global"], dict):
            data["global"] = {}
        if not isinstance(data["projects"], dict):
            data["projects"] = {}
        return data
    except (json.JSONDecodeError, OSError):
        return _default_state()


def _save_raw(data: dict[str, Any]) -> None:
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    for key, value in patch.items():
        if key in base and isinstance(base[key], dict) and isinstance(value, dict):
            _deep_merge(base[key], value)
        else:
            base[key] = copy.deepcopy(value)
    return base


def get_state() -> dict[str, Any]:
    return _load_raw()


def merge_state(patch: Optional[dict[str, Any]]) -> dict[str, Any]:
    if not patch or not isinstance(patch, dict):
        return get_state()
    data = _load_raw()
    if "global" in patch and isinstance(patch["global"], dict):
        _deep_merge(data["global"], patch["global"])
    if "projects" in patch and isinstance(patch["projects"], dict):
        for project_id, project_patch in patch["projects"].items():
            if not isinstance(project_patch, dict):
                continue
            bucket = data["projects"].setdefault(project_id, {})
            _deep_merge(bucket, project_patch)
    _save_raw(data)
    return data

"""Per-user UI state persisted in SQLite (legacy ui_state.json migrated)."""

import copy
from typing import Any, Optional

from request_scope import get_user_id

import db

_STATE_VERSION = 1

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


def _default_state() -> dict[str, Any]:
    return {
        "version": _STATE_VERSION,
        "global": {
            "sidebar_nav_order": list(DEFAULT_SIDEBAR_NAV_ORDER),
        },
        "projects": {},
    }


def _load_raw() -> dict[str, Any]:
    data = db.get_document(get_user_id(), "ui_state", default=None)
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


def _save_raw(data: dict[str, Any]) -> None:
    db.put_document(get_user_id(), "ui_state", data)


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

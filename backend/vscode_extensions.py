"""Install bundled VS Code theme extensions into OpenVSCode Server extensions dir."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from central_config import ROOT_DIR
from vscode_server import _server_data_root

_BUNDLED_ROOT = ROOT_DIR / "resources" / "vscode-bundled-extensions"
_OPTIONAL_ROOT = ROOT_DIR / "resources" / "vscode-optional-extensions"
_MARKER_NAME = ".devtool-bundled-extensions.json"


def _bundled_extensions() -> list[Path]:
    out: list[Path] = []
    for root in (_BUNDLED_ROOT, _OPTIONAL_ROOT):
        if not root.is_dir():
            continue
        for path in sorted(root.iterdir()):
            if path.is_dir() and (path / "package.json").is_file():
                out.append(path)
    return out


def _installed_marker_path() -> Path:
    return _server_data_root() / "extensions" / _MARKER_NAME


def _load_installed_versions() -> dict[str, str]:
    path = _installed_marker_path()
    if not path.is_file():
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def _save_installed_versions(data: dict[str, str]) -> None:
    path = _installed_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _extension_id(path: Path) -> str:
    try:
        with open(path / "package.json", encoding="utf-8") as f:
            meta = json.load(f)
        publisher = str(meta.get("publisher") or "unknown").strip()
        name = str(meta.get("name") or path.name).strip()
        version = str(meta.get("version") or "0.0.0").strip()
        return f"{publisher}.{name}@{version}"
    except (json.JSONDecodeError, OSError):
        return path.name


def ensure_bundled_extensions() -> dict[str, object]:
    """Copy bundled unpacked extensions into the OpenVSCode extensions directory."""
    dst_root = _server_data_root() / "extensions"
    dst_root.mkdir(parents=True, exist_ok=True)
    installed = _load_installed_versions()
    copied: list[str] = []
    skipped: list[str] = []

    for src in _bundled_extensions():
        ext_id = _extension_id(src)
        folder_name = src.name
        dst = dst_root / folder_name
        if dst.exists() and installed.get(folder_name) == ext_id:
            skipped.append(folder_name)
            continue
        if dst.exists():
            shutil.rmtree(dst, ignore_errors=True)
        shutil.copytree(src, dst)
        installed[folder_name] = ext_id
        copied.append(folder_name)

    if copied or not _installed_marker_path().is_file():
        _save_installed_versions(installed)

    return {
        "ok": True,
        "copied": copied,
        "skipped": skipped,
        "extensions_dir": str(dst_root),
    }

"""Shared user fonts with Velis — same `fonts/` folder next to the Velis install/repo."""

from __future__ import annotations

import os
import re
import sys
import time
from pathlib import Path
from typing import Any

from central_config import ROOT_DIR

FONTS_DIR_NAME = "fonts"
BUILTIN_DIR_NAME = "builtin-fonts"
DEFAULT_FONT_ID = "default"
DEFAULT_FONT_LABEL = "Default"
ALLOWED_EXT = {".ttf", ".otf", ".woff", ".woff2"}
MAX_FONT_BYTES = 64 * 1024 * 1024


def _normalize_font_id(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9_-]+", "-", value.strip().lower())
    return "-".join(part for part in cleaned.split("-") if part)


def _font_family_name(file_name: str) -> str:
    stem = Path(file_name).stem.strip()
    return stem or file_name


def _validate_font_extension(path: Path) -> bool:
    return path.suffix.lower() in ALLOWED_EXT


def _velis_root_candidates() -> list[Path]:
    """Locate Velis install/repo root so DevTool can share fonts/ + builtin-fonts/."""
    candidates: list[Path] = []
    env_root = (
        os.environ.get("VELIS_ROOT", "").strip()
        or os.environ.get("VELIS_APP_ROOT", "").strip()
        or os.environ.get("VELIS_FONTS_DIR", "").strip()
    )
    if env_root:
        p = Path(env_root)
        # Allow pointing directly at fonts dir or Velis root
        if p.name.lower() == FONTS_DIR_NAME:
            candidates.append(p.parent)
        else:
            candidates.append(p)

    # DevTool lives at <Velis>/dev-tool → parent is Velis root
    candidates.append(ROOT_DIR.parent)
    # Sibling layout: <Install>/DevTool next to <Install>/fonts
    candidates.append(ROOT_DIR)
    candidates.append(Path.cwd())
    try:
        exe = Path(os.path.abspath(sys.executable))
        if exe.parent:
            candidates.append(exe.parent)
            candidates.append(exe.parent.parent)
    except Exception:
        pass

    out: list[Path] = []
    seen: set[str] = set()
    for raw in candidates:
        try:
            key = str(raw.resolve()).lower()
        except OSError:
            key = str(raw).lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(raw)
    return out


def fonts_dir() -> Path:
    """Primary write target — shared Velis `fonts/` folder."""
    env_fonts = os.environ.get("VELIS_FONTS_DIR", "").strip()
    if env_fonts:
        path = Path(env_fonts)
        if path.name.lower() != FONTS_DIR_NAME:
            path = path / FONTS_DIR_NAME
        path.mkdir(parents=True, exist_ok=True)
        return path

    for root in _velis_root_candidates():
        # Prefer an existing shared fonts folder
        candidate = root / FONTS_DIR_NAME
        if candidate.is_dir():
            return candidate
        # Prefer Velis root that also has builtin-fonts / src-tauri (dev tree)
        if (root / BUILTIN_DIR_NAME).exists() or (root / "src-tauri").is_dir():
            candidate.mkdir(parents=True, exist_ok=True)
            return candidate

    # Fallback: create next to DevTool root's parent (Velis/)
    path = ROOT_DIR.parent / FONTS_DIR_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def font_candidates() -> list[Path]:
    dirs: list[Path] = []
    try:
        dirs.append(fonts_dir())
    except OSError:
        pass
    for root in _velis_root_candidates():
        dirs.append(root / FONTS_DIR_NAME)
        dirs.append(root / "resources" / FONTS_DIR_NAME)
    dirs.append(Path.cwd() / FONTS_DIR_NAME)
    dirs.append(ROOT_DIR / FONTS_DIR_NAME)

    out: list[Path] = []
    seen: set[str] = set()
    for d in dirs:
        try:
            key = str(d.resolve()).lower()
        except OSError:
            key = str(d).lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(d)
    return out


def builtin_dir_candidates() -> list[Path]:
    dirs: list[Path] = []
    for root in _velis_root_candidates():
        dirs.append(root / BUILTIN_DIR_NAME)
        dirs.append(root / "resources" / BUILTIN_DIR_NAME)
    dirs.append(ROOT_DIR.parent / BUILTIN_DIR_NAME)
    dirs.append(ROOT_DIR / BUILTIN_DIR_NAME)

    out: list[Path] = []
    seen: set[str] = set()
    for d in dirs:
        try:
            key = str(d.resolve()).lower()
        except OSError:
            key = str(d).lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(d)
    return out


def _read_default_builtin_file_name(builtin_dir: Path) -> str | None:
    config = builtin_dir / "default.txt"
    if not config.is_file():
        return None
    try:
        text = config.read_text(encoding="utf-8")
    except OSError:
        return None
    for line in text.splitlines():
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("#"):
            continue
        name = Path(trimmed).name.strip()
        if name and _validate_font_extension(Path(name)):
            return name
    return None


def _append_builtin_fonts(items: list[dict[str, Any]], seen_ids: set[str]) -> None:
    for builtin_dir in builtin_dir_candidates():
        if not builtin_dir.is_dir():
            continue
        files = [
            p for p in builtin_dir.iterdir()
            if p.is_file() and _validate_font_extension(p)
        ]
        if not files:
            continue
        default_name = _read_default_builtin_file_name(builtin_dir)
        default_path = None
        if default_name:
            for p in files:
                if p.name.lower() == default_name.lower():
                    default_path = p
                    break
        if default_path is None:
            default_path = files[0]

        for path in sorted(files, key=lambda p: p.name.lower()):
            file_name = path.name
            is_default = path.resolve() == default_path.resolve()
            font_id = DEFAULT_FONT_ID if is_default else file_name.lower()
            if font_id in seen_ids:
                continue
            seen_ids.add(font_id)
            items.append({
                "id": font_id,
                "familyName": DEFAULT_FONT_LABEL if is_default else file_name,
                "fileName": file_name,
                "storedPath": str(path.resolve()),
                "source": "builtin",
            })
        # Only use the first found builtin-fonts directory
        return


def _strip_registry_font_suffix(name: str) -> str:
    value = name.strip()
    for suffix in (
        " (TrueType)", " (OpenType)", " (Type 1)", " (Raster)", " (All res)",
    ):
        if value.endswith(suffix):
            value = value[: -len(suffix)].strip()
            break
    if " & " in value:
        value = value.split(" & ", 1)[0].strip()
    for suffix in (
        " Bold Italic", " Bold Oblique", " SemiBold Italic", " Semibold Italic",
        " Semi Bold Italic", " Black Italic", " Light Italic", " Regular", " Bold",
        " Italic", " Oblique", " SemiBold", " Semibold", " Semi Bold", " Black",
        " Light", " Medium",
    ):
        if value.endswith(suffix):
            value = value[: -len(suffix)].strip()
            break
    return value


def _windows_fonts_dir() -> Path:
    base = os.environ.get("WINDIR") or os.environ.get("SystemRoot") or r"C:\Windows"
    return Path(base) / "Fonts"


def _resolve_system_font_path(value: str) -> str:
    trimmed = value.strip().strip("\0").strip()
    if not trimmed:
        return ""
    path = Path(os.path.expandvars(trimmed))
    absolute = path if path.is_absolute() else _windows_fonts_dir() / path
    return str(absolute) if absolute.is_file() else ""


def _append_system_fonts(items: list[dict[str, Any]], seen_ids: set[str]) -> None:
    if os.name != "nt":
        return
    try:
        import winreg
    except ImportError:
        return

    roots = (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE)
    key_path = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
    for root in roots:
        try:
            key = winreg.OpenKey(root, key_path)
        except OSError:
            continue
        try:
            index = 0
            while True:
                try:
                    name, data, _ = winreg.EnumValue(key, index)
                except OSError:
                    break
                index += 1
                family_name = _strip_registry_font_suffix(str(name))
                if not family_name:
                    continue
                font_id = f"system:{_normalize_font_id(family_name)}"
                if font_id in seen_ids:
                    continue
                seen_ids.add(font_id)
                stored = _resolve_system_font_path(str(data)) if isinstance(data, str) else ""
                items.append({
                    "id": font_id,
                    "familyName": family_name,
                    "fileName": family_name,
                    "storedPath": stored,
                    "source": "system",
                })
        finally:
            winreg.CloseKey(key)


def _append_user_fonts(items: list[dict[str, Any]], seen_ids: set[str]) -> None:
    seen_dirs: set[str] = set()
    for directory in font_candidates():
        try:
            key = str(directory.resolve()).lower()
        except OSError:
            key = str(directory).lower()
        if key in seen_dirs or not directory.is_dir():
            continue
        seen_dirs.add(key)
        try:
            entries = list(directory.iterdir())
        except OSError:
            continue
        for path in entries:
            if not path.is_file() or not _validate_font_extension(path):
                continue
            file_name = path.name
            font_id = file_name.lower()
            if font_id in seen_ids:
                continue
            seen_ids.add(font_id)
            items.append({
                "id": font_id,
                "familyName": _font_family_name(file_name),
                "fileName": file_name,
                "storedPath": str(path.resolve()),
                "source": "app",
            })


def _source_rank(source: str) -> int:
    return {"builtin": 0, "app": 1, "system": 2}.get(source, 3)


def list_fonts() -> list[dict[str, Any]]:
    seen_ids: set[str] = set()
    items: list[dict[str, Any]] = []
    _append_builtin_fonts(items, seen_ids)
    _append_user_fonts(items, seen_ids)
    _append_system_fonts(items, seen_ids)
    items.sort(
        key=lambda item: (
            _source_rank(item["source"]),
            0 if item["id"] == DEFAULT_FONT_ID else 1,
            item["familyName"].lower(),
            item["fileName"].lower(),
        )
    )
    return items


def find_font(font_id: str) -> dict[str, Any] | None:
    target = (font_id or "").strip().lower()
    if not target:
        return None
    for item in list_fonts():
        if item["id"].lower() == target:
            return item
    return None


def _unique_font_dest(directory: Path, file_name: str) -> Path:
    dest = directory / file_name
    if not dest.exists():
        return dest
    stem = Path(file_name).stem or "font"
    ext = Path(file_name).suffix.lstrip(".") or "ttf"
    for index in range(1, 10_000):
        candidate = directory / f"{stem}_{index}.{ext}"
        if not candidate.exists():
            return candidate
    return directory / f"{stem}_{int(time.time() * 1000)}.{ext}"


def import_user_font_bytes(file_name: str, data: bytes) -> dict[str, Any]:
    name = Path(file_name or "font.ttf").name
    if not _validate_font_extension(Path(name)):
        raise ValueError("仅支持 ttf / otf / woff / woff2 字体文件")
    if len(data) > MAX_FONT_BYTES:
        raise ValueError("字体文件不能超过 64 MB")
    if not data:
        raise ValueError("字体文件为空")

    directory = fonts_dir()
    dest = _unique_font_dest(directory, name)
    dest.write_bytes(data)
    stored_name = dest.name
    return {
        "id": stored_name.lower(),
        "familyName": _font_family_name(stored_name),
        "fileName": stored_name,
        "storedPath": str(dest.resolve()),
        "source": "app",
    }


def _is_under_user_fonts_dir(path: Path) -> bool:
    try:
        canonical = path.resolve()
    except OSError:
        return False
    parent = canonical.parent
    for directory in font_candidates():
        try:
            if parent == directory.resolve():
                return True
        except OSError:
            continue
    return False


def delete_user_font(font_id: str) -> None:
    item = find_font(font_id)
    if not item or item.get("source") != "app":
        raise ValueError("只能删除自定义字体")
    path = Path(item["storedPath"])
    if not path.is_file() or not _validate_font_extension(path):
        raise ValueError("找不到可删除的字体文件")
    if not _is_under_user_fonts_dir(path):
        raise ValueError("只能删除自定义字体")
    path.unlink()


def resolve_font_file(font_id: str) -> Path:
    item = find_font(font_id)
    if not item:
        raise FileNotFoundError("字体不存在")
    path = Path(item.get("storedPath") or "")
    if not path.is_file():
        raise FileNotFoundError("字体文件不可用")
    source = item.get("source")
    if source == "app" and not _is_under_user_fonts_dir(path):
        raise PermissionError("无效的字体路径")
    if source == "builtin":
        allowed = False
        for directory in builtin_dir_candidates():
            try:
                if path.parent.resolve() == directory.resolve():
                    allowed = True
                    break
            except OSError:
                continue
        if not allowed:
            raise PermissionError("无效的内置字体路径")
    if source == "system":
        fonts_root = _windows_fonts_dir().resolve()
        try:
            path.resolve().relative_to(fonts_root)
        except ValueError as exc:
            raise PermissionError("无效的系统字体路径") from exc
    return path.resolve()

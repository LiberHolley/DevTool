"""Scan gallery media files and read dimensions for masonry pre-layout."""

from __future__ import annotations

import shutil
import struct
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from file_manager import IMAGE_EXTS, should_skip_file_listing

GALLERY_MEDIA_EXTS = set(IMAGE_EXTS) | {
    ".mp4", ".webm", ".ogg", ".ogv", ".mov", ".m4v", ".mkv", ".avi",
    ".pdf",
}

_DEFAULT_VIDEO_RATIO = (16, 9)
_DEFAULT_PDF_RATIO = (3, 4)
_DEFAULT_IMAGE_RATIO = (4, 3)


def _ratio_dims(ratio: tuple[int, int], base: int = 1200) -> tuple[int, int]:
    w, h = ratio
    if w <= 0 or h <= 0:
        return (base, int(base * 3 / 4))
    if w >= h:
        return (base, max(1, int(round(base * h / w))))
    return (max(1, int(round(base * w / h))), base)


def _read_png_dimensions(path: Path) -> Optional[tuple[int, int]]:
    with open(path, "rb") as f:
        header = f.read(24)
    if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", header[16:24])
    return (w, h) if w > 0 and h > 0 else None


def _read_gif_dimensions(path: Path) -> Optional[tuple[int, int]]:
    with open(path, "rb") as f:
        header = f.read(10)
    if len(header) < 10 or header[:6] not in (b"GIF87a", b"GIF89a"):
        return None
    w, h = struct.unpack("<HH", header[6:10])
    return (w, h) if w > 0 and h > 0 else None


def _read_bmp_dimensions(path: Path) -> Optional[tuple[int, int]]:
    with open(path, "rb") as f:
        header = f.read(26)
    if len(header) < 26 or header[:2] != b"BM":
        return None
    w, h = struct.unpack("<ii", header[18:26])
    w, h = abs(w), abs(h)
    return (w, h) if w > 0 and h > 0 else None


def _read_jpeg_dimensions(path: Path) -> Optional[tuple[int, int]]:
    with open(path, "rb") as f:
        data = f.read(512 * 1024)
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 9 < len(data):
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            h, w = struct.unpack(">HH", data[i + 5 : i + 9])
            return (w, h) if w > 0 and h > 0 else None
        if marker in (0xD8, 0xD9):
            break
        if i + 3 >= len(data):
            break
        seg_len = struct.unpack(">H", data[i + 2 : i + 4])[0]
        if seg_len < 2:
            break
        i += 2 + seg_len
    return None


def _read_webp_dimensions(path: Path) -> Optional[tuple[int, int]]:
    with open(path, "rb") as f:
        data = f.read(32)
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    chunk = data[12:16]
    if chunk == b"VP8X" and len(data) >= 30:
        w = 1 + struct.unpack("<I", b"\x00" + data[24:27])[0]
        h = 1 + struct.unpack("<I", b"\x00" + data[27:30])[0]
        return (w, h) if w > 0 and h > 0 else None
    if chunk == b"VP8 " and len(data) >= 30:
        w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
        h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
        return (w, h) if w > 0 and h > 0 else None
    return None


def _read_image_dimensions(path: Path) -> Optional[tuple[int, int]]:
    ext = path.suffix.lower()
    readers = {
        ".png": _read_png_dimensions,
        ".jpg": _read_jpeg_dimensions,
        ".jpeg": _read_jpeg_dimensions,
        ".gif": _read_gif_dimensions,
        ".bmp": _read_bmp_dimensions,
        ".webp": _read_webp_dimensions,
    }
    reader = readers.get(ext)
    if reader:
        dims = reader(path)
        if dims:
            return dims
    if ext in IMAGE_EXTS:
        for fn in (_read_jpeg_dimensions, _read_png_dimensions, _read_gif_dimensions, _read_webp_dimensions, _read_bmp_dimensions):
            dims = fn(path)
            if dims:
                return dims
    return None


def _read_video_dimensions(path: Path) -> Optional[tuple[int, int]]:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return _ratio_dims(_DEFAULT_VIDEO_RATIO)
    try:
        result = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=p=0:s=x",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        line = (result.stdout or "").strip().splitlines()[0] if result.stdout else ""
        if "x" in line:
            w_s, h_s = line.split("x", 1)
            w, h = int(w_s), int(h_s)
            if w > 0 and h > 0:
                return (w, h)
    except Exception:
        pass
    return _ratio_dims(_DEFAULT_VIDEO_RATIO)


def _media_kind(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext == ".pdf":
        return "pdf"
    return "video"


def read_media_dimensions(path: Path) -> Optional[tuple[int, int]]:
    if not path.is_file():
        return None
    kind = _media_kind(path)
    if kind == "image":
        dims = _read_image_dimensions(path)
        return dims or _ratio_dims(_DEFAULT_IMAGE_RATIO)
    if kind == "video":
        return _read_video_dimensions(path)
    if kind == "pdf":
        return _ratio_dims(_DEFAULT_PDF_RATIO)
    return None


def _meta_entry(path: Path) -> Optional[dict[str, Any]]:
    dims = read_media_dimensions(path)
    if not dims:
        return None
    w, h = dims
    try:
        mtime = path.stat().st_mtime
    except OSError:
        mtime = 0.0
    return {
        "w": int(w),
        "h": int(h),
        "mtime": mtime,
        "kind": _media_kind(path),
    }


def scan_album_media(root: Path, existing_files: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Walk album root and collect per-file dimensions keyed by relative posix path."""
    existing_files = existing_files or {}
    files: dict[str, Any] = {}
    if not root.is_dir():
        return {
            "scan_status": "error",
            "scanned_at": datetime.now().isoformat(),
            "files": files,
        }

    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if should_skip_file_listing(path):
            continue
        if path.suffix.lower() not in GALLERY_MEDIA_EXTS:
            continue
        rel = path.relative_to(root).as_posix()
        try:
            mtime = path.stat().st_mtime
        except OSError:
            continue
        cached = existing_files.get(rel)
        if (
            isinstance(cached, dict)
            and cached.get("mtime") == mtime
            and int(cached.get("w") or 0) > 0
            and int(cached.get("h") or 0) > 0
        ):
            files[rel] = cached
            continue
        meta = _meta_entry(path)
        if meta:
            files[rel] = meta

    return {
        "scan_status": "complete",
        "scanned_at": datetime.now().isoformat(),
        "files": files,
    }


def lookup_file_meta(album: dict, root: Path, file_path: Path) -> Optional[dict[str, Any]]:
    """Return cached or freshly read metadata for a file under album root."""
    try:
        rel = file_path.relative_to(root).as_posix()
    except ValueError:
        return None
    index = album.setdefault("media_index", {"files": {}, "scan_status": "complete"})
    files = index.setdefault("files", {})
    try:
        mtime = file_path.stat().st_mtime
    except OSError:
        return None
    cached = files.get(rel)
    if (
        isinstance(cached, dict)
        and cached.get("mtime") == mtime
        and int(cached.get("w") or 0) > 0
        and int(cached.get("h") or 0) > 0
    ):
        return cached
    meta = _meta_entry(file_path)
    if meta:
        files[rel] = meta
        return meta
    return cached if isinstance(cached, dict) else None


def media_index_summary(media_index: Optional[dict[str, Any]]) -> dict[str, Any]:
    idx = media_index if isinstance(media_index, dict) else {}
    files = idx.get("files") if isinstance(idx.get("files"), dict) else {}
    return {
        "scan_status": idx.get("scan_status") or "pending",
        "scanned_at": idx.get("scanned_at"),
        "file_count": len(files),
    }

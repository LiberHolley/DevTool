"""Extract and cache application icons (Windows)."""

import hashlib
import subprocess
import sys
from pathlib import Path
from typing import Optional

from request_scope import get_user_data_dir

ICON_SIZE = 48


def _icons_dir() -> Path:
    path = get_user_data_dir() / "icons"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _cache_key(path: str) -> str:
    normalized = str(Path(path).resolve()).lower()
    return hashlib.md5(normalized.encode("utf-8")).hexdigest()


def _cache_path(path: str) -> Path:
    return _icons_dir() / f"{_cache_key(path)}.png"


def _resolve_icon_source(path: Path) -> Path:
    """Pick the best path to extract an icon from."""
    if path.suffix.lower() == ".lnk" and sys.platform == "win32":
        target = _resolve_lnk_target(path)
        if target and target.exists():
            return target
    return path


def _resolve_lnk_target(lnk_path: Path) -> Optional[Path]:
    try:
        result = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                (
                    f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{str(lnk_path)}'); "
                    "Write-Output $s.TargetPath"
                ),
            ],
            capture_output=True,
            text=True,
            timeout=10,
            encoding="utf-8",
            errors="replace",
        )
        target = result.stdout.strip()
        if target:
            return Path(target)
    except Exception:
        pass
    return None


def _extract_windows(path: Path, out: Path) -> bool:
    ps_path = str(path).replace("'", "''")
    ps_out = str(out).replace("'", "''")
    script = (
        "Add-Type -AssemblyName System.Drawing; "
        f"$p='{ps_path}'; "
        f"$o='{ps_out}'; "
        f"$sz={ICON_SIZE}; "
        "if (Test-Path -LiteralPath $p) { "
        "  $icon=[System.Drawing.Icon]::ExtractAssociatedIcon($p); "
        "  if ($icon) { "
        "    $bmp=New-Object System.Drawing.Bitmap $sz,$sz; "
        "    $g=[System.Drawing.Graphics]::FromImage($bmp); "
        "    $g.Clear([System.Drawing.Color]::Transparent); "
        "    $g.DrawIcon($icon,(($sz-$icon.Width)/2),(($sz-$icon.Height)/2)); "
        "    $g.Dispose(); "
        "    $bmp.Save($o,[System.Drawing.Imaging.ImageFormat]::Png); "
        "    $bmp.Dispose(); $icon.Dispose() "
        "  } "
        "}"
    )
    try:
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            timeout=15,
            check=False,
        )
        return out.is_file() and out.stat().st_size > 0
    except Exception:
        return False


def get_icon_file(path: str) -> Optional[Path]:
    """Return cached PNG path, extracting icon if needed."""
    source = Path(path)
    if not source.exists():
        return None

    cached = _cache_path(path)
    if cached.is_file() and cached.stat().st_size > 0:
        return cached

    icon_source = _resolve_icon_source(source.resolve())
    if sys.platform == "win32":
        if _extract_windows(icon_source, cached):
            return cached

    return None


def get_icon_bytes(path: str) -> Optional[bytes]:
    icon_file = get_icon_file(path)
    if not icon_file:
        return None
    return icon_file.read_bytes()

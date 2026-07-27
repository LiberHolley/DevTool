"""Extract and cache application icons (Windows)."""

import hashlib
import shutil
import subprocess

import win_process
import sys
from pathlib import Path
from typing import Optional

from request_scope import get_user_data_dir

ICON_SIZE = 48
IMAGE_THUMB_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".ico", ".tif", ".tiff", ".avif",
}
VIDEO_THUMB_EXTS = {
    ".mp4", ".webm", ".ogg", ".ogv", ".mov", ".m4v", ".avi", ".mkv", ".wmv",
    ".flv", ".mpeg", ".mpg", ".3gp", ".mts", ".m2ts",
}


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
        result = win_process.run(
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


def _extract_windows(path: Path, out: Path, size: int = ICON_SIZE) -> bool:
    ps_path = str(path).replace("'", "''")
    ps_out = str(out).replace("'", "''")
    script = (
        "Add-Type -AssemblyName System.Drawing; "
        f"$p='{ps_path}'; "
        f"$o='{ps_out}'; "
        f"$sz={size}; "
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
        win_process.run(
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


def _thumb_cache_path(path: str, size: int) -> Path:
    return _icons_dir() / f"thumb_ar2_{size}_{_cache_key(path)}.png"


def _resize_image_file_to_fit(path: Path, out: Path, max_size: int) -> bool:
    """Resize an image file to fit within max_size box, preserving aspect ratio."""
    ps_path = str(path).replace("'", "''")
    ps_out = str(out).replace("'", "''")
    script = (
        "Add-Type -AssemblyName System.Drawing; "
        f"$p='{ps_path}'; $o='{ps_out}'; $max={max_size}; "
        "if (Test-Path -LiteralPath $p) { "
        "  $img=[System.Drawing.Image]::FromFile($p); "
        "  $w=$img.Width; $h=$img.Height; "
        "  if ($w -gt 0 -and $h -gt 0) { "
        "    $scale=[Math]::Min($max/$w, $max/$h); "
        "    if ($scale -gt 1) { $scale=1 }; "
        "    $nw=[int][Math]::Max(1,[Math]::Round($w*$scale)); "
        "    $nh=[int][Math]::Max(1,[Math]::Round($h*$scale)); "
        "    $bmp=New-Object System.Drawing.Bitmap $nw,$nh; "
        "    $g=[System.Drawing.Graphics]::FromImage($bmp); "
        "    $g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; "
        "    $g.PixelOffsetMode=[System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality; "
        "    $g.CompositingQuality=[System.Drawing.Drawing2D.CompositingQuality]::HighQuality; "
        "    $g.Clear([System.Drawing.Color]::Transparent); "
        "    $g.DrawImage($img,0,0,$nw,$nh); "
        "    $g.Dispose(); "
        "    $bmp.Save($o,[System.Drawing.Imaging.ImageFormat]::Png); "
        "    $bmp.Dispose() "
        "  }; "
        "  $img.Dispose() "
        "}"
    )
    try:
        win_process.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            timeout=20,
            check=False,
        )
        return out.is_file() and out.stat().st_size > 0
    except Exception:
        return False


def _extract_image_thumbnail_windows(path: Path, out: Path, size: int) -> bool:
    return _resize_image_file_to_fit(path, out, size)


def _extract_video_thumbnail_ffmpeg(path: Path, out: Path, size: int) -> bool:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return False
    try:
        result = win_process.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-ss",
                "00:00:01",
                "-i",
                str(path),
                "-vframes",
                "1",
                "-vf",
                f"scale={size}:{size}:force_original_aspect_ratio=decrease",
                str(out),
            ],
            capture_output=True,
            timeout=60,
            check=False,
        )
        return result.returncode == 0 and out.is_file() and out.stat().st_size > 0
    except Exception:
        return False


def _extract_shell_item_thumbnail_windows(path: Path, out: Path, size: int) -> bool:
    """Extract shell thumbnail (video/document preview on Windows)."""
    ps_path = str(path).replace("'", "''")
    ps_out = str(out).replace("'", "''")
    script = f"""$ErrorActionPreference='SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$path='{ps_path}'
$out='{ps_out}'
$size={size}
$code=@'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
[ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59dc23cbcc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemImageFactory {{
    void GetImage([In, MarshalAs(UnmanagedType.Struct)] SIZE size, [In] int flags, out IntPtr phbm);
}}
[StructLayout(LayoutKind.Sequential)]
public struct SIZE {{ public int Width; public int Height; }}
public static class ShellThumb {{
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    public static extern void SHCreateItemFromParsingName(
        [MarshalAs(UnmanagedType.LPWStr)] string name,
        IntPtr pgBindCtx,
        [In] ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory item);
    public static void Save(string path, string outPath, int size) {{
        IShellItemImageFactory factory;
        var guid = typeof(IShellItemImageFactory).GUID;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref guid, out factory);
        IntPtr hBitmap;
        SIZE s = new SIZE {{ Width = size, Height = size }};
        factory.GetImage(s, 0x9, out hBitmap);
        using (var bmp = Image.FromHbitmap(hBitmap)) {{
            bmp.Save(outPath, System.Drawing.Imaging.ImageFormat.Png);
        }}
        DeleteObject(hBitmap);
    }}
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr hObject);
}}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
[ShellThumb]::Save($path, $out, $size)
"""
    try:
        win_process.run(
            ["powershell", "-NoProfile", "-Command", script],
            capture_output=True,
            timeout=45,
            check=False,
        )
        if not out.is_file() or out.stat().st_size <= 0:
            return False
        fitted = out.with_name(f"{out.stem}.fit{out.suffix}")
        try:
            if _resize_image_file_to_fit(out, fitted, size):
                fitted.replace(out)
            return out.is_file() and out.stat().st_size > 0
        finally:
            if fitted.is_file():
                fitted.unlink(missing_ok=True)
    except Exception:
        return False


def get_thumbnail_bytes(path: str, size: int = 96) -> Optional[bytes]:
    """Return PNG thumbnail bytes for file/folder (Windows shell style)."""
    source = Path(path)
    if not source.exists():
        return None

    resolved = str(source.resolve())
    cached = _thumb_cache_path(resolved, size)
    if cached.is_file() and cached.stat().st_size > 0:
        return cached.read_bytes()

    if sys.platform == "win32":
        p = Path(resolved)
        if p.is_file() and p.suffix.lower() in IMAGE_THUMB_EXTS:
            if _extract_image_thumbnail_windows(p, cached, size):
                return cached.read_bytes()
        if p.is_file() and p.suffix.lower() in VIDEO_THUMB_EXTS:
            if sys.platform == "win32" and _extract_shell_item_thumbnail_windows(p, cached, size):
                return cached.read_bytes()
            if _extract_video_thumbnail_ffmpeg(p, cached, size):
                return cached.read_bytes()
        icon_source = _resolve_icon_source(p)
        if _extract_windows(icon_source, cached, size):
            return cached.read_bytes()

    icon = get_icon_bytes(resolved)
    return icon

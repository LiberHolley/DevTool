"""Software launcher: scan installed apps, save shortcuts, launch (per project)."""

import json
import os
import re
import shlex
import subprocess

import win_process
import sys
import threading
import uuid
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException

import data_layout

_installed_cache: Optional[list[dict]] = None
_installed_cache_at: float = 0
_CACHE_TTL = 300  # seconds
_pick_dialog_lock = threading.Lock()


def _load_apps(project_id: str) -> list[dict]:
    return data_layout.load_project_apps(project_id)


def _save_apps(project_id: str, apps: list[dict]) -> None:
    data_layout.save_project_apps(project_id, apps)


def list_saved_apps(project_id: str) -> list[dict]:
    return _load_apps(project_id)


def add_app(project_id: str, name: str, path: str, source: str = "manual") -> dict:
    resolved = Path(path)
    if not resolved.exists():
        raise HTTPException(400, f"路径不存在: {path}")
    if not name.strip():
        name = resolved.stem

    apps = _load_apps(project_id)
    norm = str(resolved.resolve()).lower()
    for app in apps:
        if str(Path(app["path"]).resolve()).lower() == norm:
            raise HTTPException(400, "该软件已在列表中")

    entry = {
        "id": str(uuid.uuid4()),
        "name": name.strip(),
        "path": str(resolved.resolve()),
        "source": source,
        "added_at": datetime.now().isoformat(),
    }
    apps.append(entry)
    _save_apps(project_id, apps)
    return entry


def reorder_apps(project_id: str, app_ids: list[str]) -> dict:
    apps = _load_apps(project_id)
    by_id = {a["id"]: a for a in apps}
    ordered: list[dict] = []
    seen: set[str] = set()
    for app_id in app_ids:
        app = by_id.get(app_id)
        if not app or app_id in seen:
            continue
        ordered.append(app)
        seen.add(app_id)
    for app in apps:
        if app["id"] not in seen:
            ordered.append(app)
    _save_apps(project_id, ordered)
    return {"ok": True, "count": len(ordered)}


def remove_app(project_id: str, app_id: str) -> dict:
    apps = _load_apps(project_id)
    filtered = [a for a in apps if a["id"] != app_id]
    if len(filtered) == len(apps):
        raise HTTPException(404, "软件不存在")
    _save_apps(project_id, filtered)
    return {"ok": True}


def launch_app(project_id: str, app_id: str) -> dict:
    apps = _load_apps(project_id)
    for app in apps:
        if app["id"] == app_id:
            _launch_path(app["path"])
            return {"ok": True, "path": app["path"]}
    raise HTTPException(404, "软件不存在")


def launch_path(path: str) -> dict:
    if not Path(path).exists():
        raise HTTPException(400, f"路径不存在: {path}")
    _launch_path(path)
    return {"ok": True, "path": path}


def launch_script(
    path: str,
    script_kind: str,
    cwd: Optional[str] = None,
    args: Optional[str] = None,
    close_previous: bool = False,
) -> dict:
    script = Path(path).expanduser()
    if not script.is_file():
        raise HTTPException(400, f"脚本不存在: {path}")
    script = script.resolve()
    ext = script.suffix.lower()
    if script_kind == "ps1":
        if ext != ".ps1":
            raise HTTPException(400, "请选择 PowerShell 脚本 (.ps1)")
    elif script_kind == "bat":
        if ext not in (".bat", ".cmd"):
            raise HTTPException(400, "请选择批处理脚本 (.bat / .cmd)")
    else:
        raise HTTPException(400, "不支持的脚本类型")

    work_cwd = script.parent.resolve()
    if cwd and str(cwd).strip():
        candidate = Path(cwd).expanduser()
        if candidate.is_dir():
            work_cwd = candidate.resolve()

    closed_previous = False
    if close_previous:
        closed_previous = _close_previous_script_run(script)

    proc, argv = _run_script_in_console(script, script_kind, str(work_cwd), args)
    _remember_script_run(script, proc)
    return {
        "ok": True,
        "path": str(script),
        "args": (args or "").strip() or None,
        "argv": argv,
        "closed_previous": closed_previous,
    }


_script_runs: dict[str, subprocess.Popen] = {}
_script_runs_lock = threading.Lock()


def _script_run_key(script: Path) -> str:
    return str(script.resolve()).casefold()


def _terminate_script_run(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    try:
        if sys.platform == "win32":
            win_process.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                capture_output=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
            )
        else:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
    except OSError:
        try:
            proc.kill()
        except OSError:
            pass


def _close_previous_script_run(script: Path) -> bool:
    key = _script_run_key(script)
    with _script_runs_lock:
        proc = _script_runs.get(key)
        if not proc:
            return False
        if proc.poll() is not None:
            _script_runs.pop(key, None)
            return False
        _terminate_script_run(proc)
        _script_runs.pop(key, None)
        return True


def _remember_script_run(script: Path, proc: subprocess.Popen) -> None:
    key = _script_run_key(script)
    with _script_runs_lock:
        _script_runs[key] = proc


def _split_script_args(args: Optional[str]) -> list[str]:
    raw = (args or "").strip()
    if not raw:
        return []
    if sys.platform == "win32":
        return shlex.split(raw, posix=False)
    return shlex.split(raw, posix=True)


def _detached_popen(cmd: list[str], *, cwd: str) -> subprocess.Popen:
    """Launch a console app detached from DevTool so backend exit does not kill it."""
    try:
        if sys.platform == "win32":
            create_new_console = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
            breakaway = getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0x01000000)
            return subprocess.Popen(
                cmd,
                cwd=cwd,
                creationflags=create_new_console | breakaway,
            )
        return subprocess.Popen(cmd, cwd=cwd, start_new_session=True)
    except OSError as e:
        raise HTTPException(400, f"无法启动脚本: {e}")


def _run_script_in_console(script: Path, script_kind: str, cwd: str, args: Optional[str] = None) -> tuple[subprocess.Popen, list[str]]:
    script_str = str(script)
    extra = _split_script_args(args)
    if script_kind == "ps1":
        if sys.platform == "win32":
            cmd = [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                script_str,
                *extra,
            ]
        else:
            cmd = ["pwsh", "-NoProfile", "-File", script_str, *extra]
    else:
        if sys.platform == "win32":
            cmd = ["cmd.exe", "/c", script_str, *extra]
        else:
            cmd = ["/bin/sh", script_str, *extra]
    proc = _detached_popen(cmd, cwd=cwd)
    return proc, extra


def normalize_url(url: str) -> str:
    u = (url or "").strip()
    if not u:
        raise HTTPException(400, "缺少网址")
    if not re.match(r"^https?://", u, re.I):
        u = f"https://{u}"
    parsed = urlparse(u)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(400, "无效的网址")
    return u


def open_url(url: str) -> dict:
    u = normalize_url(url)
    try:
        if sys.platform == "win32":
            os.startfile(u)  # type: ignore[attr-defined]
        elif not webbrowser.open(u, new=2):
            raise HTTPException(400, "无法打开浏览器")
    except HTTPException:
        raise
    except OSError as e:
        raise HTTPException(400, f"无法打开网址: {e}")
    return {"ok": True, "url": u}


def _launch_path(path: str) -> None:
    try:
        os.startfile(path)  # type: ignore[attr-defined]
    except AttributeError:
        p = Path(path)
        if p.is_dir():
            subprocess.Popen(["xdg-open", path])
        else:
            subprocess.Popen([path], shell=True)
    except OSError as e:
        raise HTTPException(400, f"无法启动: {e}")


def _scan_start_menu() -> list[dict]:
    items: list[dict] = []
    roots = [
        Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
        Path(os.environ.get("ProgramData", "")) / "Microsoft/Windows/Start Menu/Programs",
    ]
    for root in roots:
        if not root.is_dir():
            continue
        try:
            for lnk in root.rglob("*.lnk"):
                try:
                    items.append({
                        "name": lnk.stem,
                        "path": str(lnk.resolve()),
                        "source": "startmenu",
                    })
                except OSError:
                    continue
        except PermissionError:
            continue
    return items


def _reg_read(key, name: str) -> Optional[str]:
    try:
        import winreg
        val, _ = winreg.QueryValueEx(key, name)
        if isinstance(val, str) and val.strip():
            return val.strip()
    except OSError:
        pass
    return None


def _scan_registry() -> list[dict]:
    if sys.platform != "win32":
        return []
    try:
        import winreg
    except ImportError:
        return []

    items: list[dict] = []
    roots = [
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ]

    for hive, subpath in roots:
        try:
            with winreg.OpenKey(hive, subpath) as root_key:
                count = winreg.QueryInfoKey(root_key)[0]
                for i in range(count):
                    try:
                        subname = winreg.EnumKey(root_key, i)
                        with winreg.OpenKey(root_key, subname) as sub:
                            name = _reg_read(sub, "DisplayName")
                            if not name:
                                continue
                            path = _reg_read(sub, "InstallLocation") or ""
                            icon = _reg_read(sub, "DisplayIcon") or ""
                            if icon:
                                path = icon.split(",")[0].strip('"')
                            if path and Path(path).exists():
                                items.append({
                                    "name": name,
                                    "path": str(Path(path).resolve()),
                                    "source": "registry",
                                })
                    except OSError:
                        continue
        except OSError:
            continue
    return items


def _dedupe_installed(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    result: list[dict] = []
    for item in sorted(items, key=lambda x: x["name"].lower()):
        key = item["name"].lower()
        path_key = str(Path(item["path"]).resolve()).lower() if Path(item["path"]).exists() else item["path"].lower()
        dedupe = f"{key}|{path_key}"
        if dedupe in seen:
            continue
        seen.add(dedupe)
        result.append(item)
    return result


def scan_installed(force: bool = False) -> list[dict]:
    global _installed_cache, _installed_cache_at
    now = datetime.now().timestamp()
    if not force and _installed_cache and (now - _installed_cache_at) < _CACHE_TTL:
        return _installed_cache

    combined = _scan_start_menu() + _scan_registry()
    _installed_cache = _dedupe_installed(combined)
    _installed_cache_at = now
    return _installed_cache


def search_installed(query: str = "", limit: int = 200) -> list[dict]:
    items = scan_installed()
    if not query.strip():
        return items[:limit]
    q = query.strip().lower()
    filtered = [
        item for item in items
        if q in item["name"].lower() or q in item["path"].lower()
    ]
    return filtered[:limit]


_FOLDER_PICKER_PS1 = r"""
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ModernFolderPicker
{
    [ComImport]
    [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialogRCW { }

    [ComImport]
    [Guid("42f85136-db7e-439e-b175-8006d0f72f50")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName(out IntPtr pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
        void AddPlace(IShellItem psi, int fdap);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        void Close(int hr);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr pFilter);
    }

    [ComImport]
    [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, out IntPtr ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [DllImport("ole32.dll")]
    private static extern void CoTaskMemFree(IntPtr pv);

    private const uint FOS_PICKFOLDERS = 0x00000020;
    private const uint FOS_FORCEFILESYSTEM = 0x00000040;
    private const uint SIGDN_FILESYSPATH = 0x80058000;

    public static string Select(string title)
    {
        var dialog = (IFileDialog)new FileOpenDialogRCW();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM);
        if (!string.IsNullOrEmpty(title))
        {
            dialog.SetTitle(title);
        }
        if (dialog.Show(IntPtr.Zero) != 0)
        {
            return "";
        }
        IShellItem item;
        dialog.GetResult(out item);
        IntPtr psz;
        item.GetDisplayName(SIGDN_FILESYSPATH, out psz);
        string path = Marshal.PtrToStringUni(psz);
        CoTaskMemFree(psz);
        return path ?? "";
    }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = [ModernFolderPicker]::Select('选择文件夹')
if ($path) { Write-Output $path }
"""


# WinForms dialogs need a topmost owner so they appear above WebView2.
_FILE_PICKER_OWNER_PS = (
    "$owner = New-Object System.Windows.Forms.Form; "
    "$owner.TopMost = $true; "
    "$owner.ShowInTaskbar = $false; "
    "$owner.FormBorderStyle = 'FixedToolWindow'; "
    "$owner.StartPosition = 'Manual'; "
    "$owner.Location = New-Object System.Drawing.Point(-32000, -32000); "
    "$owner.Size = New-Object System.Drawing.Size(1, 1); "
    "$owner.Show(); $owner.Hide(); "
)

_PATH_PICKER_PS1 = r"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ModernFolderPicker
{
    [ComImport]
    [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialogRCW { }

    [ComImport]
    [Guid("42f85136-db7e-439e-b175-8006d0f72f50")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName(out IntPtr pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
        void AddPlace(IShellItem psi, int fdap);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        void Close(int hr);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr pFilter);
    }

    [ComImport]
    [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, out IntPtr ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [DllImport("ole32.dll")]
    private static extern void CoTaskMemFree(IntPtr pv);

    private const uint FOS_PICKFOLDERS = 0x00000020;
    private const uint FOS_FORCEFILESYSTEM = 0x00000040;
    private const uint SIGDN_FILESYSPATH = 0x80058000;

    public static string Select(string title)
    {
        var dialog = (IFileDialog)new FileOpenDialogRCW();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM);
        if (!string.IsNullOrEmpty(title))
        {
            dialog.SetTitle(title);
        }
        if (dialog.Show(IntPtr.Zero) != 0)
        {
            return "";
        }
        IShellItem item;
        dialog.GetResult(out item);
        IntPtr psz;
        item.GetDisplayName(SIGDN_FILESYSPATH, out psz);
        string path = Marshal.PtrToStringUni(psz);
        CoTaskMemFree(psz);
        return path ?? "";
    }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'FixedToolWindow'
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show(); $owner.Hide()
$choice = [System.Windows.Forms.MessageBox]::Show(
  $owner,
  "是 = 选择程序文件`n否 = 选择文件夹",
  "启动程序 / 打开文件夹",
  [System.Windows.Forms.MessageBoxButtons]::YesNoCancel,
  [System.Windows.Forms.MessageBoxIcon]::Question
)
if ($choice -eq [System.Windows.Forms.DialogResult]::Cancel) { exit 0 }
if ($choice -eq [System.Windows.Forms.DialogResult]::Yes) {
  $d = New-Object System.Windows.Forms.OpenFileDialog
  $d.Filter = '程序|*.exe;*.lnk|所有文件|*.*'
  $d.Multiselect = $false
  $d.Title = '选择程序'
  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $d.FileName
  }
} else {
  $path = [ModernFolderPicker]::Select('选择文件夹')
  if ($path) { Write-Output $path }
}
"""


def _run_picker_powershell(cmd: list[str]) -> subprocess.CompletedProcess:
    """Run a picker PowerShell process with a visible UI (no -WindowStyle Hidden)."""
    try:
        return win_process.run(
            cmd,
            ui=True,
            capture_output=True,
            text=True,
            timeout=120,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(408, "选择对话框超时")
    except Exception as e:
        raise HTTPException(500, f"无法打开选择对话框: {e}")


def _pick_folder_windows() -> subprocess.CompletedProcess:
    """Vista+ folder picker; fall back to FolderBrowserDialog."""
    import tempfile

    ps_path = None
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            suffix=".ps1",
            delete=False,
            encoding="utf-8-sig",
        ) as tmp:
            tmp.write(_FOLDER_PICKER_PS1)
            ps_path = tmp.name
        result = _run_picker_powershell(
            [
                "powershell",
                "-NoProfile",
                "-Sta",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                ps_path,
            ]
        )
    finally:
        if ps_path:
            try:
                Path(ps_path).unlink(missing_ok=True)
            except OSError:
                pass

    modern_out = (result.stdout or "").strip()
    modern_err = (result.stderr or "").strip()
    if result.returncode != 0 and not modern_out:
        ps = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            + _FILE_PICKER_OWNER_PS
            + "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$d.Description = '选择文件夹'; "
            "try { $d.AutoUpgradeEnabled = $true } catch {}; "
            "try { $d.UseDescriptionForTitle = $true } catch {}; "
            "$d.ShowNewFolderButton = $true; "
            "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { "
            "  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
            "  Write-Output $d.SelectedPath "
            "}"
        )
        result = _run_picker_powershell(
            ["powershell", "-NoProfile", "-Sta", "-Command", ps]
        )
        if result.returncode != 0 and not (result.stdout or "").strip() and modern_err:
            raise HTTPException(500, modern_err)
    return result


def _pick_open_file_windows(filter_spec: str, title: str = "") -> subprocess.CompletedProcess:
    title_ps = f"$d.Title = '{title}'; " if title else ""
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        + _FILE_PICKER_OWNER_PS
        + "$d = New-Object System.Windows.Forms.OpenFileDialog; "
        f"$d.Filter = '{filter_spec}'; "
        "$d.Multiselect = $false; "
        + title_ps
        + "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { "
        "  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "  Write-Output $d.FileName "
        "}"
    )
    return _run_picker_powershell(
        ["powershell", "-NoProfile", "-Sta", "-Command", ps]
    )


def _pick_path_or_file_windows() -> subprocess.CompletedProcess:
    """Ask file vs folder, then open the matching native dialog."""
    import tempfile

    ps_path = None
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            suffix=".ps1",
            delete=False,
            encoding="utf-8-sig",
        ) as tmp:
            tmp.write(_PATH_PICKER_PS1)
            ps_path = tmp.name
        return _run_picker_powershell(
            [
                "powershell",
                "-NoProfile",
                "-Sta",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                ps_path,
            ]
        )
    finally:
        if ps_path:
            try:
                Path(ps_path).unlink(missing_ok=True)
            except OSError:
                pass


def _finalize_pick_result(result: subprocess.CompletedProcess) -> dict:
    if result.returncode != 0 and result.stderr:
        err = result.stderr.strip()
        if err:
            raise HTTPException(500, err)

    path = (result.stdout or "").strip()
    if not path:
        return {"path": None, "cancelled": True}

    if not Path(path).exists():
        raise HTTPException(400, f"路径不存在: {path}")

    return {"path": path, "cancelled": False}


def _pick_path_dialog_windows(kind: str) -> dict:
    """Windows 原生对话框（便携版嵌入式 Python 无 tkinter）。

    文件夹选择使用 Vista+ IFileOpenDialog（带左侧导航栏），
    与资源管理器「打开」对话框同一套现代 UI。
    """
    if kind == "folder":
        result = _pick_folder_windows()
    elif kind == "path":
        result = _pick_path_or_file_windows()
    elif kind == "file":
        result = _pick_open_file_windows("所有文件|*.*", "选择文件")
    else:
        result = _pick_open_file_windows(
            "可执行文件|*.exe|快捷方式|*.lnk|所有文件|*.*",
            "选择程序",
        )
    return _finalize_pick_result(result)


def _pick_path_dialog_tkinter(kind: str) -> dict:
    """非 Windows 或开发环境：tkinter 文件/文件夹选择。"""
    if kind == "folder":
        script = (
            "import tkinter as tk; from tkinter import filedialog, messagebox; "
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
            "p=filedialog.askdirectory(); print(p or '')"
        )
    elif kind == "path":
        script = (
            "import tkinter as tk; from tkinter import filedialog, messagebox; "
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
            "c=messagebox.askyesnocancel('启动程序 / 打开文件夹', "
            "'是 = 选择程序文件\\n否 = 选择文件夹'); "
            "p='' if c is None else ("
            "filedialog.askopenfilename(filetypes=[('程序','*.exe *.lnk'),('所有文件','*.*')]) "
            "if c else filedialog.askdirectory()"
            "); print(p or '')"
        )
    elif kind == "file":
        script = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
            "p=filedialog.askopenfilename("
            "filetypes=[('所有文件','*.*')]"
            "); print(p or '')"
        )
    else:
        script = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); "
            "p=filedialog.askopenfilename("
            "filetypes=[('可执行文件','*.exe'),('快捷方式','*.lnk'),('所有文件','*.*')]"
            "); print(p or '')"
        )

    try:
        result = win_process.run(
            [sys.executable, "-c", script],
            ui=True,
            capture_output=True,
            text=True,
            timeout=120,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(408, "选择对话框超时")
    except Exception as e:
        raise HTTPException(500, f"无法打开选择对话框: {e}")

    return _finalize_pick_result(result)


def pick_path_dialog(kind: str = "exe") -> dict:
    """Open native file/folder picker (Windows: PowerShell; others: tkinter)."""
    if not _pick_dialog_lock.acquire(blocking=False):
        return {"path": None, "cancelled": True, "busy": True}

    try:
        if sys.platform == "win32":
            return _pick_path_dialog_windows(kind)
        return _pick_path_dialog_tkinter(kind)
    finally:
        _pick_dialog_lock.release()

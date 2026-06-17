"""Windows-style task manager data for the DevTool host."""

from __future__ import annotations

import platform
import sys
import time
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import HTTPException

try:
    import psutil
except ImportError:
    psutil = None  # type: ignore[assignment]

from system_stats import (
    _cpu_counts,
    _cpu_model,
    _cpu_usage_percent,
    _disk_stats,
    _memory_stats,
    _merge_gpu_info,
    _run_ps,
)

_PROCESS_METRIC_FIELDS = (
    "pid",
    "name",
    "username",
    "status",
    "cpu_percent",
    "memory_info",
    "memory_percent",
    "num_threads",
    "create_time",
    "exe",
    "cmdline",
    "ppid",
    "nice",
)


def _require_psutil() -> Any:
    if psutil is None:
        raise HTTPException(503, "任务管理器需要安装 psutil")
    return psutil


def _safe_username(proc: Any) -> Optional[str]:
    try:
        return proc.username()
    except (psutil.AccessDenied, psutil.NoSuchProcess):
        return None


def _safe_proc_info(proc: Any, attrs: tuple[str, ...]) -> dict[str, Any]:
    try:
        return proc.as_dict(attrs=attrs)
    except (psutil.NoSuchProcess, psutil.ZombieProcess):
        return {}
    except psutil.AccessDenied:
        try:
            return {"pid": proc.pid, "name": proc.name(), "status": "access_denied"}
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return {"pid": getattr(proc, "pid", None)}


def _window_pids() -> set[int]:
    if sys.platform != "win32":
        return set()
    raw = _run_ps(
        "Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty Id | ConvertTo-Json -Compress",
        timeout=8,
    )
    if not raw:
        return set()
    try:
        import json

        data = json.loads(raw)
        if isinstance(data, int):
            return {data}
        if isinstance(data, list):
            return {int(x) for x in data if x is not None}
    except (TypeError, ValueError, json.JSONDecodeError):
        pass
    return set()


def _normalize_process_row(info: dict[str, Any], *, has_window: bool) -> dict[str, Any]:
    mem = info.get("memory_info")
    rss = getattr(mem, "rss", None) if mem else None
    vms = getattr(mem, "vms", None) if mem else None
    exe = info.get("exe")
    username = info.get("username")
    category = _classify_process(
        name=str(info.get("name") or ""),
        username=str(username or ""),
        exe=str(exe or ""),
        has_window=has_window,
    )
    cmdline = info.get("cmdline") or []
    if isinstance(cmdline, list):
        cmdline_text = " ".join(str(x) for x in cmdline)
    else:
        cmdline_text = str(cmdline)
    create_time = info.get("create_time")
    started = None
    if create_time:
        try:
            started = datetime.fromtimestamp(float(create_time), tz=timezone.utc).astimezone().isoformat(
                timespec="seconds"
            )
        except (OSError, ValueError, TypeError):
            started = None
    return {
        "pid": info.get("pid"),
        "name": info.get("name") or "—",
        "username": username,
        "status": info.get("status") or "unknown",
        "cpu_percent": round(float(info.get("cpu_percent") or 0.0), 1),
        "memory_bytes": int(rss) if rss is not None else None,
        "memory_percent": round(float(info.get("memory_percent") or 0.0), 1),
        "memory_virtual_bytes": int(vms) if vms is not None else None,
        "threads": info.get("num_threads"),
        "started": started,
        "exe": exe,
        "cmdline": cmdline_text[:2000] if cmdline_text else None,
        "ppid": info.get("ppid"),
        "priority": info.get("nice"),
        "category": category,
        "has_window": has_window,
    }


def _classify_process(*, name: str, username: str, exe: str, has_window: bool) -> str:
    name_l = name.lower()
    user_l = username.lower()
    exe_l = exe.lower()
    if has_window:
        return "apps"
    if any(token in user_l for token in ("nt authority\\system", "\\system", "local service", "network service")):
        return "windows"
    if "\\windows\\" in exe_l or exe_l.endswith("\\sihost.exe") or exe_l.endswith("\\svchost.exe"):
        return "windows"
    if name_l in {
        "system",
        "registry",
        "smss.exe",
        "csrss.exe",
        "wininit.exe",
        "services.exe",
        "lsass.exe",
        "winlogon.exe",
        "dwm.exe",
        "fontdrvhost.exe",
    }:
        return "windows"
    if "\\users\\" in user_l or user_l.startswith("azuread\\") or "\\" in user_l:
        return "background"
    return "windows"


def _collect_process_rows() -> list[dict[str, Any]]:
    ps = _require_psutil()
    window_pids = _window_pids()
    procs = list(ps.process_iter(_PROCESS_METRIC_FIELDS))
    for proc in procs:
        try:
            proc.cpu_percent(None)
        except (psutil.Error, OSError):
            pass
    time.sleep(0.15)
    rows: list[dict[str, Any]] = []
    for proc in procs:
        info = _safe_proc_info(proc, _PROCESS_METRIC_FIELDS)
        pid = info.get("pid")
        if pid is None:
            continue
        try:
            info["cpu_percent"] = proc.cpu_percent()
            info["memory_percent"] = proc.memory_percent()
        except (psutil.Error, OSError):
            info["cpu_percent"] = 0.0
            info["memory_percent"] = 0.0
        rows.append(_normalize_process_row(info, has_window=int(pid) in window_pids))
    return rows


def list_processes(*, sort: str = "cpu") -> dict[str, Any]:
    rows = _collect_process_rows()
    key_map = {
        "cpu": lambda r: (r.get("cpu_percent") or 0, r.get("memory_bytes") or 0),
        "memory": lambda r: (r.get("memory_bytes") or 0, r.get("cpu_percent") or 0),
        "name": lambda r: (str(r.get("name") or "").lower(), r.get("pid") or 0),
        "pid": lambda r: r.get("pid") or 0,
    }
    rows.sort(key=key_map.get(sort, key_map["cpu"]), reverse=sort != "name")
    grouped = {
        "apps": [r for r in rows if r["category"] == "apps"],
        "background": [r for r in rows if r["category"] == "background"],
        "windows": [r for r in rows if r["category"] == "windows"],
    }
    totals = {
        "cpu_percent": round(sum(r.get("cpu_percent") or 0 for r in rows), 1),
        "memory_bytes": sum(r.get("memory_bytes") or 0 for r in rows),
        "count": len(rows),
    }
    return {
        "processes": rows,
        "groups": grouped,
        "totals": totals,
        "sort": sort,
        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def get_performance() -> dict[str, Any]:
    ps = _require_psutil()
    net_before = ps.net_io_counters(pernic=True)
    time.sleep(0.2)
    net_after = ps.net_io_counters(pernic=True)
    net_nics: list[dict[str, Any]] = []
    for name, after in (net_after or {}).items():
        before = (net_before or {}).get(name)
        if not before:
            continue
        dt = 0.2
        sent_rate = max(0, after.bytes_sent - before.bytes_sent) / dt
        recv_rate = max(0, after.bytes_recv - before.bytes_recv) / dt
        net_nics.append(
            {
                "name": name,
                "bytes_sent": after.bytes_sent,
                "bytes_recv": after.bytes_recv,
                "send_rate_bps": int(sent_rate * 8),
                "recv_rate_bps": int(recv_rate * 8),
            }
        )
    boot = datetime.fromtimestamp(ps.boot_time(), tz=timezone.utc).astimezone().isoformat(timespec="seconds")
    return {
        "cpu": {
            "model": _cpu_model(),
            "usage_percent": _cpu_usage_percent(),
            "cores": _cpu_counts(),
        },
        "memory": _memory_stats(),
        "disks": _disk_stats(),
        "gpus": _merge_gpu_info(),
        "network": {
            "total": {
                "bytes_sent": ps.net_io_counters().bytes_sent,
                "bytes_recv": ps.net_io_counters().bytes_recv,
            },
            "nics": sorted(net_nics, key=lambda n: n["name"]),
        },
        "uptime": boot,
        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def list_services(*, limit: int = 500) -> dict[str, Any]:
    if sys.platform != "win32":
        raise HTTPException(400, "服务列表仅支持 Windows")
    raw = _run_ps(
        "Get-CimInstance Win32_Service | "
        "Select-Object Name, DisplayName, State, StartMode, ProcessId | "
        "ConvertTo-Json -Compress",
        timeout=20,
    )
    if not raw:
        return {"services": [], "count": 0}
    import json

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return {"services": [], "count": 0}
    if isinstance(data, dict):
        data = [data]
    services = []
    for item in data[: max(1, min(limit, 2000))]:
        services.append(
            {
                "name": item.get("Name"),
                "display_name": item.get("DisplayName"),
                "status": item.get("State"),
                "start_type": item.get("StartMode"),
                "pid": item.get("ProcessId") or None,
            }
        )
    services.sort(key=lambda s: (str(s.get("display_name") or s.get("name") or "").lower()))
    return {"services": services, "count": len(services)}


def list_startup_items(*, limit: int = 300) -> dict[str, Any]:
    if sys.platform != "win32":
        raise HTTPException(400, "启动项仅支持 Windows")
    raw = _run_ps(
        "Get-CimInstance Win32_StartupCommand | "
        "Select-Object Name, Command, Location, User | "
        "ConvertTo-Json -Compress",
        timeout=20,
    )
    if not raw:
        return {"items": [], "count": 0}
    import json

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return {"items": [], "count": 0}
    if isinstance(data, dict):
        data = [data]
    items = []
    for item in data[: max(1, min(limit, 1000))]:
        items.append(
            {
                "name": item.get("Name"),
                "command": item.get("Command"),
                "location": item.get("Location"),
                "user": item.get("User"),
            }
        )
    items.sort(key=lambda s: (str(s.get("name") or "").lower()))
    return {"items": items, "count": len(items)}


def list_users() -> dict[str, Any]:
    if sys.platform != "win32":
        return {"users": [{"username": "current", "sessions": 1}]}
    raw = _run_ps(
        "Get-CimInstance Win32_LogonSession | "
        "ForEach-Object { "
        "  $u = (Get-CimAssociatedInstance -InputObject $_ -ResultClassName Win32_LoggedOnUser -ErrorAction SilentlyContinue | "
        "    Select-Object -First 1 -ExpandProperty Antecedent); "
        "  [PSCustomObject]@{ LogonId = $_.LogonId; AuthenticationPackage = $_.AuthenticationPackage; StartTime = $_.StartTime; User = if ($u) { $u.Name } else { $null } } "
        "} | ConvertTo-Json -Compress",
        timeout=20,
    )
    sessions: list[dict[str, Any]] = []
    if raw:
        import json

        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                data = [data]
            for item in data:
                sessions.append(
                    {
                        "user": item.get("User"),
                        "logon_id": item.get("LogonId"),
                        "auth_package": item.get("AuthenticationPackage"),
                        "started": item.get("StartTime"),
                    }
                )
        except json.JSONDecodeError:
            pass
    if not sessions:
        sessions = [{"user": platform.node(), "logon_id": None, "auth_package": None, "started": None}]
    return {"sessions": sessions, "count": len(sessions)}


def terminate_process(pid: int, *, force: bool = False) -> dict[str, Any]:
    ps = _require_psutil()
    if pid <= 0:
        raise HTTPException(400, "无效 PID")
    try:
        proc = ps.Process(pid)
        name = proc.name()
    except psutil.NoSuchProcess:
        raise HTTPException(404, f"进程 {pid} 不存在")
    except psutil.AccessDenied:
        raise HTTPException(403, f"无权限访问进程 {pid}")
    try:
        if force:
            proc.kill()
        else:
            proc.terminate()
        gone, alive = ps.wait_procs([proc], timeout=3)
        if alive:
            proc.kill()
    except psutil.AccessDenied:
        raise HTTPException(403, f"无权限结束进程 {pid}（{name}）")
    except psutil.NoSuchProcess:
        pass
    return {"ok": True, "pid": pid, "name": name, "force": force}


def get_overview() -> dict[str, Any]:
    ps = _require_psutil()
    rows = _collect_process_rows()
    mem = _memory_stats()
    return {
        "hostname": platform.node(),
        "platform": sys.platform,
        "process_count": len(rows),
        "cpu_usage_percent": _cpu_usage_percent(),
        "memory": mem,
        "uptime": datetime.fromtimestamp(ps.boot_time(), tz=timezone.utc).astimezone().isoformat(timespec="seconds"),
        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }

"""Host hardware info and resource usage for the dashboard."""

import platform
import shutil
import subprocess

import win_process
import sys
from typing import Any, Optional

try:
    import psutil
except ImportError:
    psutil = None


def _run_ps(command: str, timeout: int = 12) -> str:
    try:
        result = win_process.run(
            ["powershell", "-NoProfile", "-Command", command],
            capture_output=True,
            text=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
        )
        if result.returncode == 0:
            return result.stdout.strip()
    except Exception:
        pass
    return ""


def _cpu_model() -> str:
    if sys.platform == "win32":
        name = _run_ps(
            "(Get-CimInstance Win32_Processor | Select-Object -First 1).Name"
        )
        if name:
            return name
    proc = platform.processor()
    return proc if proc and proc.strip() else "未知"


def _win32_video_controllers() -> list[dict[str, Any]]:
    if sys.platform != "win32":
        return []
    raw = _run_ps(
        "Get-CimInstance Win32_VideoController | "
        "Select-Object Name, AdapterRAM, DriverVersion | "
        "ConvertTo-Json -Compress"
    )
    if not raw:
        return []
    try:
        import json
        data = json.loads(raw)
        if isinstance(data, dict):
            data = [data]
        gpus = []
        for item in data:
            name = (item.get("Name") or "").strip()
            if not name:
                continue
            ram = item.get("AdapterRAM")
            mem_total = int(ram) if isinstance(ram, int) and ram > 0 else None
            gpus.append({
                "name": name,
                "driver_version": (item.get("DriverVersion") or "").strip() or None,
                "memory_total_bytes": mem_total,
            })
        return gpus
    except Exception:
        return []


def _nvidia_gpu_stats() -> list[dict[str, Any]]:
    if not shutil.which("nvidia-smi"):
        return []
    try:
        result = win_process.run(
            [
                "nvidia-smi",
                "--query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=8,
            encoding="utf-8",
            errors="replace",
        )
        if result.returncode != 0:
            return []
        gpus = []
        for line in result.stdout.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 6:
                continue
            name = parts[0]
            try:
                usage = float(parts[1])
                mem_usage = float(parts[2])
                mem_used_mb = float(parts[3])
                mem_total_mb = float(parts[4])
                temp = float(parts[5]) if parts[5] not in ("", "N/A") else None
            except ValueError:
                continue
            gpus.append({
                "name": name,
                "usage_percent": usage,
                "memory_usage_percent": mem_usage,
                "memory_used_bytes": int(mem_used_mb * 1024 * 1024),
                "memory_total_bytes": int(mem_total_mb * 1024 * 1024),
                "temperature_c": temp,
                "source": "nvidia-smi",
            })
        return gpus
    except Exception:
        return []


def _windows_gpu_usage_percent() -> Optional[float]:
    if sys.platform != "win32":
        return None
    raw = _run_ps(
        "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples "
        "| Where-Object { $_.InstanceName -match 'engtype_3D' } "
        "| Measure-Object -Maximum CookedValue | Select-Object -ExpandProperty Maximum"
    )
    if not raw:
        return None
    try:
        value = float(raw)
        if value < 0:
            return None
        return round(min(value, 100.0), 1)
    except ValueError:
        return None


def _merge_gpu_info() -> list[dict[str, Any]]:
    nvidia = _nvidia_gpu_stats()
    if nvidia:
        return nvidia

    controllers = _win32_video_controllers()
    usage = _windows_gpu_usage_percent()
    if not controllers:
        if usage is not None:
            return [{
                "name": "GPU",
                "usage_percent": usage,
                "source": "windows-counter",
            }]
        return []

    merged = []
    for ctrl in controllers:
        entry = {
            "name": ctrl["name"],
            "driver_version": ctrl.get("driver_version"),
            "memory_total_bytes": ctrl.get("memory_total_bytes"),
            "usage_percent": usage,
            "source": "windows-counter" if usage is not None else "name-only",
        }
        merged.append(entry)
    return merged


def _memory_stats() -> dict[str, Any]:
    if psutil:
        vm = psutil.virtual_memory()
        return {
            "total_bytes": vm.total,
            "used_bytes": vm.used,
            "available_bytes": vm.available,
            "percent": round(vm.percent, 1),
        }
    if sys.platform == "win32":
        raw = _run_ps(
            "$os = Get-CimInstance Win32_OperatingSystem; "
            "@{Total=$os.TotalVisibleMemorySize; Free=$os.FreePhysicalMemory} | ConvertTo-Json -Compress"
        )
        try:
            import json
            data = json.loads(raw)
            total_kb = int(data.get("Total", 0))
            free_kb = int(data.get("Free", 0))
            if total_kb <= 0:
                return {}
            used_kb = total_kb - free_kb
            percent = round(used_kb / total_kb * 100, 1)
            return {
                "total_bytes": total_kb * 1024,
                "used_bytes": used_kb * 1024,
                "available_bytes": free_kb * 1024,
                "percent": percent,
            }
        except Exception:
            pass
    return {}


def _cpu_usage_percent() -> Optional[float]:
    if psutil:
        return round(psutil.cpu_percent(interval=0.2), 1)
    return None


def _cpu_counts() -> dict[str, int]:
    if psutil:
        return {
            "physical": psutil.cpu_count(logical=False) or 0,
            "logical": psutil.cpu_count(logical=True) or 0,
        }
    if sys.platform == "win32":
        phys = _run_ps("(Get-CimInstance Win32_Processor).NumberOfCores")
        log = _run_ps("(Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors")
        try:
            return {
                "physical": int(phys) if phys else 0,
                "logical": int(log) if log else 0,
            }
        except ValueError:
            pass
    return {"physical": 0, "logical": 0}


def _normalize_mount(mount: str) -> str:
    m = (mount or "").strip()
    if len(m) >= 2 and m[1] == ":":
        return m[0].upper() + ":\\"
    return m


def _windows_bitlocker_locked_mounts() -> set[str]:
    """BitLocker volumes reported as Locked (no disk_usage needed)."""
    if sys.platform != "win32":
        return set()
    raw = _run_ps(
        "Get-BitLockerVolume -ErrorAction SilentlyContinue | "
        "Where-Object { $_.MountPoint -and $_.LockStatus -eq 'Locked' } | "
        "Select-Object -ExpandProperty MountPoint"
    )
    locked: set[str] = set()
    for line in (raw or "").splitlines():
        mp = line.strip()
        if mp:
            locked.add(_normalize_mount(mp))
    return locked


def _is_windows_locked_partition(part: Any) -> bool:
    """Fixed volumes with no accessible filesystem (typical BitLocker locked letter)."""
    opts = (part.opts or "").lower()
    if "fixed" not in opts or "removable" in opts or "cdrom" in opts:
        return False
    fstype = (part.fstype or "").strip()
    if not fstype:
        return True
    return "rw" not in opts


def _locked_disk_entry(mount: str) -> dict[str, Any]:
    return {
        "mount": mount,
        "bitlocker_locked": True,
    }


def _usage_disk_entry(mount: str, usage: Any) -> dict[str, Any]:
    return {
        "mount": mount,
        "bitlocker_locked": False,
        "total_bytes": usage.total,
        "used_bytes": usage.used,
        "free_bytes": usage.free,
        "percent": round(usage.percent, 1),
    }


def _safe_disk_usage(mountpoint: str) -> Optional[Any]:
    """Return psutil disk usage, or None if the volume is locked / inaccessible."""
    if not psutil:
        return None
    try:
        return psutil.disk_usage(mountpoint)
    except (PermissionError, OSError):
        return None


def _disk_stats() -> list[dict[str, Any]]:
    disks: list[dict[str, Any]] = []
    if psutil:
        bitlocker_locked = _windows_bitlocker_locked_mounts() if sys.platform == "win32" else set()
        for part in psutil.disk_partitions(all=False):
            opts = (part.opts or "").lower()
            if "cdrom" in opts:
                continue
            mount = _normalize_mount(part.mountpoint)
            if sys.platform == "win32" and (
                mount in bitlocker_locked or _is_windows_locked_partition(part)
            ):
                disks.append(_locked_disk_entry(mount))
                continue
            usage = _safe_disk_usage(part.mountpoint)
            if usage is None:
                continue
            disks.append(_usage_disk_entry(mount, usage))
        disks.sort(key=lambda d: d.get("mount", ""))
        return disks

    if sys.platform == "win32":
        bitlocker_locked = _windows_bitlocker_locked_mounts()
        raw = _run_ps(
            "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | "
            "Select-Object DeviceID, Size, FreeSpace | ConvertTo-Json -Compress"
        )
        try:
            import json
            data = json.loads(raw)
            if isinstance(data, dict):
                data = [data]
            for item in data:
                device = _normalize_mount((item.get("DeviceID") or "").strip())
                if not device:
                    continue
                if device in bitlocker_locked:
                    disks.append(_locked_disk_entry(device))
                    continue
                total = int(item.get("Size") or 0)
                free = int(item.get("FreeSpace") or 0)
                if total <= 0:
                    disks.append(_locked_disk_entry(device))
                    continue
                used = total - free
                disks.append({
                    "mount": device,
                    "bitlocker_locked": False,
                    "total_bytes": total,
                    "used_bytes": used,
                    "free_bytes": free,
                    "percent": round(used / total * 100, 1),
                })
        except Exception:
            pass
        disks.sort(key=lambda d: d.get("mount", ""))
    return disks


def get_system_stats() -> dict[str, Any]:
    uname = platform.uname()
    if sys.platform == "win32":
        ver = platform.win32_ver()
        os_name = f"Windows {ver[0]}" if ver and ver[0] else "Windows"
    else:
        os_name = f"{uname.system} {uname.release}"

    counts = _cpu_counts()
    memory = _memory_stats()
    gpus = _merge_gpu_info()

    return {
        "hostname": uname.node or platform.node(),
        "os": os_name,
        "platform": sys.platform,
        "python_version": sys.version.split()[0],
        "cpu": {
            "model": _cpu_model(),
            "cores_physical": counts.get("physical", 0),
            "cores_logical": counts.get("logical", 0),
            "usage_percent": _cpu_usage_percent(),
        },
        "memory": memory,
        "gpus": gpus,
        "disks": _disk_stats(),
        "psutil_available": psutil is not None,
    }

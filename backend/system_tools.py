"""System tools: environment variables and LAN device discovery."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess

import win_process
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Optional

try:
    import psutil
except ImportError:
    psutil = None

ENV_SCOPES = ("process", "user", "machine")
_ENV_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _run_ps(command: str, timeout: int = 30) -> str:
    try:
        proc = win_process.run(
            ["powershell", "-NoProfile", "-Command", command],
            capture_output=True,
            text=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode == 0:
            return (proc.stdout or "").strip()
        raise RuntimeError((proc.stderr or proc.stdout or "PowerShell 失败").strip())
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("操作超时") from exc


def _validate_env_name(name: str) -> str:
    key = (name or "").strip()
    if not key or not _ENV_NAME_RE.match(key):
        raise ValueError("无效的环境变量名")
    return key


def _scope_label(scope: str) -> str:
    if scope not in ENV_SCOPES:
        raise ValueError(f"无效作用域: {scope}")
    return scope


def list_env_vars(scope: str = "user") -> dict[str, Any]:
    scope = _scope_label(scope)
    if sys.platform == "win32":
        vars_map = _list_env_windows(scope)
    else:
        vars_map = _list_env_posix(scope)
    items = [{"name": k, "value": v} for k, v in sorted(vars_map.items(), key=lambda x: x[0].lower())]
    return {"scope": scope, "items": items, "count": len(items)}


def _list_env_windows(scope: str) -> dict[str, str]:
    if scope == "process":
        return {k: str(v) for k, v in os.environ.items()}
    ps_scope = {"user": "User", "machine": "Machine"}[scope]
    raw = _run_ps(
        f"[Environment]::GetEnvironmentVariables('{ps_scope}') | ConvertTo-Json -Compress"
    )
    if not raw:
        return {}
    data = json.loads(raw)
    if isinstance(data, dict):
        return {str(k): str(v) for k, v in data.items()}
    return {}


def _list_env_posix(scope: str) -> dict[str, str]:
    if scope == "process":
        return {k: str(v) for k, v in os.environ.items()}
    if scope == "user":
        home = os.path.expanduser("~")
        merged: dict[str, str] = {}
        for fname in (".profile", ".bashrc", ".zshrc"):
            path = os.path.join(home, fname)
            if os.path.isfile(path):
                merged.update(_parse_export_file(path))
        return merged
    # machine
    merged = {}
    for path in ("/etc/environment", "/etc/profile"):
        if os.path.isfile(path):
            merged.update(_parse_export_file(path))
    return merged


def _parse_export_file(path: str) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        text = open(path, encoding="utf-8", errors="replace").read()
    except OSError:
        return out
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = re.match(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if not m:
            continue
        name, raw_val = m.group(1), m.group(2).strip()
        if (raw_val.startswith('"') and raw_val.endswith('"')) or (
            raw_val.startswith("'") and raw_val.endswith("'")
        ):
            raw_val = raw_val[1:-1]
        out[name] = raw_val
    return out


def set_env_var(scope: str, name: str, value: str) -> dict[str, Any]:
    scope = _scope_label(scope)
    key = _validate_env_name(name)
    val = "" if value is None else str(value)

    if scope == "process":
        os.environ[key] = val
        return {"ok": True, "scope": scope, "name": key, "value": val}

    if sys.platform == "win32":
        ps_scope = {"user": "User", "machine": "Machine"}[scope]
        escaped_name = key.replace("'", "''")
        escaped_val = val.replace("'", "''")
        _run_ps(
            f"[Environment]::SetEnvironmentVariable('{escaped_name}', '{escaped_val}', '{ps_scope}')"
        )
        return {"ok": True, "scope": scope, "name": key, "value": val}

    if scope == "user":
        raise RuntimeError("Linux/macOS 暂不支持写入用户环境变量，请手动编辑 ~/.profile")
    raise RuntimeError("Linux/macOS 暂不支持写入系统环境变量")


def delete_env_var(scope: str, name: str) -> dict[str, Any]:
    scope = _scope_label(scope)
    key = _validate_env_name(name)

    if scope == "process":
        os.environ.pop(key, None)
        return {"ok": True, "scope": scope, "name": key}

    if sys.platform == "win32":
        ps_scope = {"user": "User", "machine": "Machine"}[scope]
        escaped_name = key.replace("'", "''")
        _run_ps(
            f"[Environment]::SetEnvironmentVariable('{escaped_name}', $null, '{ps_scope}')"
        )
        return {"ok": True, "scope": scope, "name": key}

    raise RuntimeError("Linux/macOS 暂不支持删除持久环境变量")


def _local_ipv4_networks() -> list[ipaddress.IPv4Network]:
    nets: list[ipaddress.IPv4Network] = []
    if not psutil:
        return nets
    for addrs in psutil.net_if_addrs().values():
        for addr in addrs:
            if addr.family != socket.AF_INET:
                continue
            ip = (addr.address or "").strip()
            mask = (addr.netmask or "").strip()
            if not ip or ip.startswith("127."):
                continue
            try:
                if mask:
                    nets.append(ipaddress.ip_network(f"{ip}/{mask}", strict=False))
                else:
                    nets.append(ipaddress.ip_network(f"{ip}/24", strict=False))
            except ValueError:
                continue
    # dedupe
    unique: list[ipaddress.IPv4Network] = []
    seen = set()
    for net in nets:
        key = str(net)
        if key in seen:
            continue
        seen.add(key)
        unique.append(net)
    return unique


def _ping_host(ip: str, timeout_ms: int = 400) -> bool:
    if sys.platform == "win32":
        cmd = ["ping", "-n", "1", "-w", str(timeout_ms), ip]
    else:
        sec = max(1, int(timeout_ms / 1000))
        cmd = ["ping", "-c", "1", "-W", str(sec), ip]
    try:
        proc = win_process.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=max(2, timeout_ms / 1000 + 1),
            encoding="utf-8",
            errors="replace",
        )
        return proc.returncode == 0
    except (subprocess.TimeoutExpired, OSError):
        return False


def _parse_arp_table() -> dict[str, dict[str, str]]:
    entries: dict[str, dict[str, str]] = {}
    try:
        proc = win_process.run(
            ["arp", "-a"],
            capture_output=True,
            text=True,
            timeout=15,
            encoding="utf-8",
            errors="replace",
        )
    except (subprocess.TimeoutExpired, OSError):
        return entries
    for line in (proc.stdout or "").splitlines():
        line = line.strip()
        if not line or line.startswith("Interface:"):
            continue
        # Windows: 192.168.1.1   xx-xx-xx-xx-xx-xx   dynamic
        m = re.match(
            r"^(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F-]{12,17})\s+(\w+)?",
            line,
        )
        if m:
            ip, mac, state = m.group(1), m.group(2).replace("-", ":").lower(), m.group(3) or ""
            entries[ip] = {"ip": ip, "mac": mac, "state": state, "source": "arp"}
            continue
        # Linux: hostname (192.168.1.1) at aa:bb:...
        m = re.search(
            r"\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-fA-F:]{11,17})",
            line,
        )
        if m:
            ip, mac = m.group(1), m.group(2).lower()
            entries[ip] = {"ip": ip, "mac": mac, "state": "", "source": "arp"}
    return entries


def _net_neighbors_windows() -> list[dict[str, Any]]:
    if sys.platform != "win32":
        return []
    raw = _run_ps(
        "Get-NetNeighbor -AddressFamily IPv4 -ErrorAction SilentlyContinue | "
        "Where-Object { $_.IPAddress -and $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } | "
        "Select-Object IPAddress, LinkLayerAddress, State, InterfaceAlias | "
        "ConvertTo-Json -Compress",
        timeout=20,
    )
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if isinstance(data, dict):
        data = [data]
    rows = []
    for item in data:
        ip = (item.get("IPAddress") or "").strip()
        if not ip:
            continue
        mac = (item.get("LinkLayerAddress") or "").strip().replace("-", ":").lower()
        rows.append(
            {
                "ip": ip,
                "mac": mac or "—",
                "state": str(item.get("State") or ""),
                "interface": str(item.get("InterfaceAlias") or ""),
                "source": "neighbor",
            }
        )
    return rows


def _resolve_hostname(ip: str) -> str:
    try:
        name, _, _ = socket.gethostbyaddr(ip)
        return name or ""
    except (socket.herror, socket.gaierror, OSError):
        return ""


def discover_lan_devices(
    ping_sweep: bool = True,
    max_hosts: int = 254,
    resolve_names: bool = False,
) -> dict[str, Any]:
    started = time.perf_counter()
    max_hosts = max(16, min(max_hosts, 512))

    interfaces: list[dict[str, Any]] = []
    if psutil:
        stats = psutil.net_if_stats()
        for name, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if addr.family != socket.AF_INET:
                    continue
                ip = addr.address
                if not ip or ip.startswith("127."):
                    continue
                st = stats.get(name)
                interfaces.append(
                    {
                        "name": name,
                        "ip": ip,
                        "netmask": addr.netmask or "",
                        "broadcast": addr.broadcast or "",
                        "is_up": bool(st.isup) if st else None,
                    }
                )

    devices: dict[str, dict[str, Any]] = {}

    for row in _net_neighbors_windows():
        devices[row["ip"]] = row

    for ip, row in _parse_arp_table().items():
        if ip in devices:
            if row.get("mac") and devices[ip].get("mac") in ("—", "", None):
                devices[ip]["mac"] = row["mac"]
            devices[ip]["source"] = "arp+neighbor" if devices[ip].get("source") == "neighbor" else "arp"
        else:
            devices[ip] = {
                "ip": ip,
                "mac": row.get("mac") or "—",
                "state": row.get("state") or "",
                "interface": "",
                "source": "arp",
            }

    if ping_sweep:
        targets: list[str] = []
        for net in _local_ipv4_networks():
            if net.num_addresses > max_hosts + 2:
                continue
            for host in net.hosts():
                ip = str(host)
                if ip.endswith(".255") or ip.endswith(".0"):
                    continue
                targets.append(ip)
        targets = targets[:max_hosts]

        if targets:
            with ThreadPoolExecutor(max_workers=min(64, len(targets))) as pool:
                futures = {pool.submit(_ping_host, ip): ip for ip in targets}
                for fut in as_completed(futures):
                    ip = futures[fut]
                    try:
                        if fut.result() and ip not in devices:
                            devices[ip] = {
                                "ip": ip,
                                "mac": "—",
                                "state": "Reachable",
                                "interface": "",
                                "source": "ping",
                            }
                    except Exception:
                        pass
            # refresh arp after sweep
            for ip, row in _parse_arp_table().items():
                if ip not in devices:
                    devices[ip] = {
                        "ip": ip,
                        "mac": row.get("mac") or "—",
                        "state": row.get("state") or "",
                        "interface": "",
                        "source": "arp",
                    }
                elif row.get("mac"):
                    devices[ip]["mac"] = row["mac"]

    result = list(devices.values())
    if resolve_names:
        old_timeout = socket.getdefaulttimeout()
        socket.setdefaulttimeout(0.8)
        try:
            for row in result:
                if not row.get("hostname"):
                    row["hostname"] = _resolve_hostname(row["ip"]) or "—"
        finally:
            socket.setdefaulttimeout(old_timeout)
    else:
        for row in result:
            row.setdefault("hostname", "—")

    result.sort(key=lambda r: tuple(int(x) for x in r["ip"].split(".")))

    ms = round((time.perf_counter() - started) * 1000, 1)
    return {
        "interfaces": interfaces,
        "devices": result,
        "count": len(result),
        "duration_ms": ms,
        "ping_sweep": ping_sweep,
    }


def hosts_file_path() -> Path:
    if sys.platform == "win32":
        root = os.environ.get("SystemRoot", r"C:\Windows")
        return Path(root) / "System32" / "drivers" / "etc" / "hosts"
    return Path("/etc/hosts")


def read_hosts_file() -> dict[str, Any]:
    path = hosts_file_path()
    if not path.is_file():
        raise RuntimeError(f"hosts 文件不存在: {path}")
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        raise RuntimeError(f"无法读取 hosts 文件: {exc}") from exc
    stat = path.stat()
    return {
        "path": str(path),
        "content": content,
        "size": stat.st_size,
        "modified": stat.st_mtime,
    }


def write_hosts_file(content: str) -> dict[str, Any]:
    path = hosts_file_path()
    if not path.is_file():
        raise RuntimeError(f"hosts 文件不存在: {path}")
    text = "" if content is None else str(content)
    backup = path.with_name(path.name + ".devtool.bak")
    try:
        backup.write_text(path.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
    except OSError as exc:
        raise RuntimeError(f"无法备份 hosts 文件: {exc}") from exc
    newline = "\r\n" if sys.platform == "win32" else "\n"
    try:
        path.write_text(text, encoding="utf-8", newline=newline)
    except OSError as exc:
        raise RuntimeError(f"无法写入 hosts 文件（可能需要管理员权限）: {exc}") from exc
    stat = path.stat()
    return {
        "ok": True,
        "path": str(path),
        "backup": str(backup),
        "size": stat.st_size,
        "modified": stat.st_mtime,
    }

"""Scheduled backup of data/users to a local directory."""

import json
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

_CONFIG_NAME = "backup_config.json"
_lock = threading.Lock()
_scheduler_started = False


def _config_path(data_dir: Path) -> Path:
    return data_dir / _CONFIG_NAME


def _default_config() -> dict[str, Any]:
    return {
        "enabled": False,
        "destination": "",
        "interval_hours": 24,
        "keep_count": 7,
        "last_run_at": None,
        "last_status": None,
    }


def get_config(data_dir: Path) -> dict[str, Any]:
    path = _config_path(data_dir)
    if not path.is_file():
        return _default_config()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        base = _default_config()
        if isinstance(data, dict):
            base.update(data)
        return base
    except (json.JSONDecodeError, OSError):
        return _default_config()


def save_config(data_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    cfg = get_config(data_dir)
    if "enabled" in body:
        cfg["enabled"] = bool(body["enabled"])
    if "destination" in body and body["destination"] is not None:
        cfg["destination"] = str(body["destination"]).strip()
    if "interval_hours" in body and body["interval_hours"] is not None:
        hours = int(body["interval_hours"])
        cfg["interval_hours"] = max(1, min(hours, 168))
    if "keep_count" in body and body["keep_count"] is not None:
        cfg["keep_count"] = max(1, min(int(body["keep_count"]), 100))
    _config_path(data_dir).write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    return cfg


def run_backup(data_dir: Path) -> dict[str, Any]:
    cfg = get_config(data_dir)
    dest_root = (cfg.get("destination") or "").strip()
    if not dest_root:
        raise HTTPException(400, "请先设置备份目录")

    users_src = data_dir / "users"
    if not users_src.is_dir():
        raise HTTPException(400, "用户数据目录不存在")

    dest_base = Path(dest_root).expanduser().resolve()
    dest_base.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    target = dest_base / f"devtool_backup_{stamp}"
    registry = data_dir / "users" / "registry.json"

    with _lock:
        shutil.copytree(users_src, target / "users")
        if registry.is_file():
            target.mkdir(parents=True, exist_ok=True)
            shutil.copy2(registry, target / "users" / "registry.json")
        _prune_old(dest_base, cfg.get("keep_count") or 7)
        cfg["last_run_at"] = datetime.now().isoformat()
        cfg["last_status"] = f"ok:{target.name}"
        _config_path(data_dir).write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")

    return {"ok": True, "path": str(target), "name": target.name}


def _prune_old(dest_base: Path, keep: int) -> None:
    backups = sorted(
        [p for p in dest_base.iterdir() if p.is_dir() and p.name.startswith("devtool_backup_")],
        key=lambda p: p.name,
        reverse=True,
    )
    for old in backups[keep:]:
        shutil.rmtree(old, ignore_errors=True)


def _should_run(cfg: dict[str, Any]) -> bool:
    if not cfg.get("enabled"):
        return False
    if not (cfg.get("destination") or "").strip():
        return False
    last = cfg.get("last_run_at")
    if not last:
        return True
    try:
        last_dt = datetime.fromisoformat(last)
        hours = float(cfg.get("interval_hours") or 24)
        return (datetime.now() - last_dt).total_seconds() >= hours * 3600
    except ValueError:
        return True


def start_scheduler(data_dir: Path) -> None:
    global _scheduler_started
    if _scheduler_started:
        return
    _scheduler_started = True

    def loop() -> None:
        while True:
            try:
                cfg = get_config(data_dir)
                if _should_run(cfg):
                    run_backup(data_dir)
            except Exception:
                pass
            time.sleep(300)

    threading.Thread(target=loop, daemon=True).start()

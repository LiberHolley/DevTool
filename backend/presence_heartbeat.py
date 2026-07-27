"""向中心服务器上报在线心跳（默认每 60 秒）。"""

import asyncio
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Optional

import app_config

_CLIENT_ID_NAME = ".client_instance_id"
_scheduler_started = False
_HEARTBEAT_INTERVAL_SECONDS = 60


def _client_instance_id(data_dir: Path) -> str:
    path = data_dir / _CLIENT_ID_NAME
    if path.is_file():
        try:
            value = path.read_text(encoding="utf-8").strip()
            if value:
                return value
        except OSError:
            pass
    value = str(uuid.uuid4())
    try:
        path.write_text(value, encoding="utf-8")
    except OSError:
        pass
    return value


def list_active_online_central_bindings(data_dir: Path) -> list[dict[str, str]]:
    import user_manager

    rows = user_manager.list_active_online_central_bindings()
    if not rows:
        return []
    client_id = _client_instance_id(data_dir)
    version = app_config.get_version()
    return [
        {
            **row,
            "client_instance_id": client_id,
            "app_version": version,
            "interval_seconds": _HEARTBEAT_INTERVAL_SECONDS,
        }
        for row in rows
    ]


async def _send_one(binding: dict[str, Any]) -> None:
    import central_client

    await central_client.send_presence_heartbeat(
        binding["central_user_id"],
        binding["email"],
        client_instance_id=binding.get("client_instance_id", ""),
        app_version=binding.get("app_version", ""),
        interval_seconds=int(binding.get("interval_seconds") or _HEARTBEAT_INTERVAL_SECONDS),
    )


async def send_heartbeats_for_data_dir(data_dir: Path) -> int:
    bindings = list_active_online_central_bindings(data_dir)
    if not bindings:
        return 0
    sent = 0
    for binding in bindings:
        try:
            await _send_one(binding)
            sent += 1
        except Exception:
            pass
    return sent


def run_heartbeat_sync(data_dir: Path) -> int:
    try:
        return asyncio.run(send_heartbeats_for_data_dir(data_dir))
    except RuntimeError:
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(send_heartbeats_for_data_dir(data_dir))
        finally:
            loop.close()


def start_scheduler(data_dir: Path, *, interval_seconds: int = _HEARTBEAT_INTERVAL_SECONDS) -> None:
    global _scheduler_started
    if _scheduler_started:
        return
    _scheduler_started = True

    def loop() -> None:
        while True:
            try:
                run_heartbeat_sync(data_dir)
            except Exception:
                pass
            time.sleep(max(15, int(interval_seconds)))

    threading.Thread(target=loop, daemon=True, name="devtool-presence-heartbeat").start()

"""中心服务器 JSON 存储（原子写入）。"""

import json
import shutil
import threading
from pathlib import Path
from typing import Any, Callable, Optional

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _file_lock(path: Path) -> threading.Lock:
    key = str(path.resolve())
    with _locks_guard:
        if key not in _locks:
            _locks[key] = threading.Lock()
        return _locks[key]


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def load_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        backup = path.with_suffix(path.suffix + ".bak")
        if backup.is_file():
            try:
                data = json.loads(backup.read_text(encoding="utf-8"))
                atomic_write_json(path, data)
                return data
            except (json.JSONDecodeError, OSError):
                pass
        return default


def update_json(path: Path, default: Any, mutator: Callable[[Any], Any]) -> Any:
    lock = _file_lock(path)
    with lock:
        data = load_json(path, default)
        if path.is_file():
            try:
                shutil.copy2(path, path.with_suffix(path.suffix + ".bak"))
            except OSError:
                pass
        updated = mutator(data)
        atomic_write_json(path, updated)
        return updated

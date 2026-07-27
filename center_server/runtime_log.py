"""中心服务器运行时日志：按启动时间写入 log 目录，可选同步到控制台。"""

from __future__ import annotations

import sys
from datetime import datetime
from pathlib import Path
from typing import Optional, TextIO

from config import LOG_DIR

_LOG_FILE: Optional[TextIO] = None
_LOG_PATH: Optional[Path] = None


class _TimestampTee:
    """将 stdout/stderr 按行写入日志文件，可选镜像到控制台。"""

    def __init__(self, file: TextIO, console: Optional[TextIO], *, level: str) -> None:
        self._file = file
        self._console = console
        self._level = level
        self._buffer = ""

    def write(self, data: str) -> int:
        if not data:
            return 0
        self._buffer += data.replace("\r\n", "\n").replace("\r", "\n")
        while "\n" in self._buffer:
            line, self._buffer = self._buffer.split("\n", 1)
            self._emit_line(line)
        return len(data)

    def flush(self) -> None:
        if self._buffer:
            self._emit_line(self._buffer)
            self._buffer = ""
        self._file.flush()
        if self._console:
            self._console.flush()

    def isatty(self) -> bool:
        return bool(self._console and getattr(self._console, "isatty", lambda: False)())

    def fileno(self) -> int:
        if self._console and hasattr(self._console, "fileno"):
            return self._console.fileno()
        raise OSError("no console stream")

    def _emit_line(self, line: str) -> None:
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        formatted = f"{ts} [{self._level}] {line}\n"
        self._file.write(formatted)
        self._file.flush()
        if self._console:
            self._console.write(line + "\n")
            self._console.flush()


def init_runtime_logging(*, console: bool = False) -> Path:
    """初始化日志文件并重定向 stdout/stderr。返回当前日志文件路径。"""
    global _LOG_FILE, _LOG_PATH

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    started = datetime.now()
    log_path = LOG_DIR / f"center-{started.strftime('%Y-%m-%d_%H%M%S')}.log"

    log_file = open(log_path, "a", encoding="utf-8", buffering=1)
    _LOG_FILE = log_file
    _LOG_PATH = log_path

    console_out = sys.__stdout__ if console else None
    console_err = sys.__stderr__ if console else None

    sys.stdout = _TimestampTee(log_file, console_out, level="INFO")
    sys.stderr = _TimestampTee(log_file, console_err, level="ERROR")

    print(f"Center server log started (console={'yes' if console else 'no'})")
    print(f"Log file: {log_path}")
    print(f"Log dir: {LOG_DIR}")
    return log_path


def current_log_path() -> Optional[Path]:
    return _LOG_PATH

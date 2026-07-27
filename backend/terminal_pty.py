"""Interactive PTY terminals (VS Code / Cursor style) over WebSocket."""

import asyncio
import base64
import logging
import os
import queue
import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

from shell_exec import describe_shell, _windows_powershell

logger = logging.getLogger(__name__)

_PTY_BACKEND: Optional[str] = None


def _detect_backend() -> str:
    global _PTY_BACKEND
    if _PTY_BACKEND is not None:
        return _PTY_BACKEND
    if sys.platform == "win32":
        try:
            import winpty  # noqa: F401 — pywinpty 3.x

            _PTY_BACKEND = "winpty"
            return _PTY_BACKEND
        except ImportError:
            try:
                import pywinpty  # noqa: F401

                _PTY_BACKEND = "pywinpty"
                return _PTY_BACKEND
            except ImportError:
                _PTY_BACKEND = "missing"
                return _PTY_BACKEND
    try:
        import pty  # noqa: F401

        _PTY_BACKEND = "posix"
        return _PTY_BACKEND
    except ImportError:
        _PTY_BACKEND = "missing"
        return _PTY_BACKEND


def backend_status() -> dict[str, Any]:
    backend = _detect_backend()
    return {
        "available": backend != "missing",
        "backend": backend,
        "shell": describe_shell(),
    }


def _default_shell_argv() -> list[str]:
    if sys.platform == "win32":
        ps = _windows_powershell()
        if ps:
            base = os.path.basename(ps).lower()
            if base.startswith("pwsh"):
                return [ps, "-NoLogo"]
            return [ps, "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass"]
        return ["cmd.exe"]
    shell = os.environ.get("SHELL") or shutil.which("bash") or "/bin/bash"
    return [shell, "-i"]


class PtySession:
    """One interactive shell session."""

    def __init__(self, cwd: str, cols: int, rows: int) -> None:
        self.cwd = cwd
        self.cols = max(cols, 2)
        self.rows = max(rows, 2)
        self._backend = _detect_backend()
        self._proc: Any = None
        self._master_fd: Optional[int] = None
        self._reader_stop = threading.Event()
        self._write_stop = threading.Event()
        self._output_queue: queue.Queue[bytes] = queue.Queue()
        self._reader_thread: Optional[threading.Thread] = None
        self._write_queue: queue.Queue[bytes | None] = queue.Queue()
        self._write_thread: Optional[threading.Thread] = None
        self._async_loop: Optional[asyncio.AbstractEventLoop] = None
        self._async_queue: Optional[asyncio.Queue] = None
        self._spawn()
        self._start_write_thread()
        self._start_reader_thread()

    def bind_async_pump(
        self,
        loop: asyncio.AbstractEventLoop,
        aio_queue: asyncio.Queue,
    ) -> None:
        self._async_loop = loop
        self._async_queue = aio_queue

    def _spawn(self) -> None:
        cwd = self.cwd
        if not os.path.isdir(cwd):
            cwd = str(Path.home())
        self.cwd = cwd

        if self._backend in ("winpty", "pywinpty"):
            if self._backend == "winpty":
                from winpty import Backend, PtyProcess
                backend = Backend.WinPTY
            else:
                from pywinpty import PtyProcess
                backend = None

            argv = _default_shell_argv()
            spawn_kwargs: dict[str, Any] = {
                "cwd": cwd,
                "dimensions": (self.rows, self.cols),
            }
            if backend is not None:
                spawn_kwargs["backend"] = backend
            self._proc = PtyProcess.spawn(argv, **spawn_kwargs)
            if hasattr(self._proc, "read_blocking"):
                self._proc.read_blocking = False
            return

        if self._backend == "posix":
            import pty
            import subprocess

            argv = _default_shell_argv()
            master, slave = pty.openpty()
            self._proc = subprocess.Popen(
                argv,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                cwd=cwd,
                close_fds=True,
                start_new_session=True,
            )
            os.close(slave)
            self._master_fd = master
            return

        raise RuntimeError(
            "交互式终端需要安装 pywinpty（Windows: pip install pywinpty）"
        )

    def _push_output(self, chunk: bytes) -> None:
        if not chunk:
            return
        self._output_queue.put(chunk)
        loop = self._async_loop
        aio_queue = self._async_queue
        if loop is not None and aio_queue is not None:
            loop.call_soon_threadsafe(aio_queue.put_nowait, chunk)

    def _start_reader_thread(self) -> None:
        def _reader() -> None:
            while not self._reader_stop.is_set():
                if not self.isalive():
                    break
                chunk = self._read_once(16384)
                if not chunk:
                    time.sleep(0.002)
                    continue
                self._push_output(chunk)
                # PSReadLine emits many small ANSI chunks on backspace — read burst without sleeping.
                for _ in range(48):
                    more = self._read_once(16384)
                    if not more:
                        break
                    self._push_output(more)

            self._signal_pump_end()

        self._reader_thread = threading.Thread(target=_reader, daemon=True)
        self._reader_thread.start()

    def _signal_pump_end(self) -> None:
        loop = self._async_loop
        aio_queue = self._async_queue
        if loop is not None and aio_queue is not None:
            loop.call_soon_threadsafe(aio_queue.put_nowait, None)

    def _start_write_thread(self) -> None:
        def _writer() -> None:
            while not self._write_stop.is_set():
                try:
                    data = self._write_queue.get(timeout=0.05)
                except queue.Empty:
                    continue
                if data is None:
                    break
                parts = [data]
                while True:
                    try:
                        more = self._write_queue.get_nowait()
                    except queue.Empty:
                        break
                    if more is None:
                        self._write_sync(b"".join(parts))
                        return
                    parts.append(more)
                self._write_sync(b"".join(parts))

        self._write_thread = threading.Thread(target=_writer, daemon=True)
        self._write_thread.start()

    def isalive(self) -> bool:
        if self._backend in ("winpty", "pywinpty") and self._proc is not None:
            return self._proc.isalive()
        if self._backend == "posix" and self._proc is not None:
            return self._proc.poll() is None
        return False

    def write(self, data: bytes) -> None:
        if not data:
            return
        self._write_queue.put(data)

    def _write_sync(self, data: bytes) -> None:
        if not data:
            return
        if self._backend in ("winpty", "pywinpty") and self._proc is not None:
            payload: Any = data
            if self._backend == "winpty":
                payload = data.decode("utf-8", errors="replace")
            self._proc.write(payload)
            return
        if self._backend == "posix" and self._master_fd is not None:
            os.write(self._master_fd, data)

    def _read_once(self, size: int = 4096) -> bytes:
        if self._backend in ("winpty", "pywinpty") and self._proc is not None:
            try:
                chunk = self._proc.read(size)
                if isinstance(chunk, str):
                    chunk = chunk.replace("0011Ignore", "")
                    return chunk.encode("utf-8", errors="replace")
                return chunk or b""
            except EOFError:
                return b""
        if self._backend == "posix" and self._master_fd is not None:
            try:
                return os.read(self._master_fd, size)
            except OSError:
                return b""
        return b""

    def drain_output(self, max_wait: float = 0.02) -> bytes:
        """Collect output bytes already read by the background thread."""
        parts: list[bytes] = []
        deadline = time.monotonic() + max_wait
        while True:
            try:
                if parts:
                    timeout = max(0.0, deadline - time.monotonic())
                    if timeout <= 0:
                        break
                    chunk = self._output_queue.get(timeout=timeout)
                else:
                    chunk = self._output_queue.get(timeout=max_wait)
                parts.append(chunk)
            except queue.Empty:
                break
        return b"".join(parts)

    def resize(self, cols: int, rows: int) -> None:
        self.cols = max(cols, 2)
        self.rows = max(rows, 2)
        if self._backend in ("winpty", "pywinpty") and self._proc is not None:
            try:
                self._proc.setwinsize(self.rows, self.cols)
            except Exception:
                logger.debug("PTY resize failed", exc_info=True)

    def close(self) -> None:
        self._reader_stop.set()
        self._write_stop.set()
        self._write_queue.put(None)
        if self._backend in ("winpty", "pywinpty") and self._proc is not None:
            try:
                if self._proc.isalive():
                    self._proc.kill()
            except Exception:
                pass
            self._proc = None
        if self._backend == "posix":
            if self._proc is not None:
                try:
                    self._proc.terminate()
                except Exception:
                    pass
                self._proc = None
            if self._master_fd is not None:
                try:
                    os.close(self._master_fd)
                except OSError:
                    pass
                self._master_fd = None


async def pump_pty_output(
    pty: PtySession,
    send_bytes,
    send_json,
) -> None:
    """Forward PTY output to websocket (binary frames, coalesced for smooth redraw)."""
    loop = asyncio.get_running_loop()
    aio_queue: asyncio.Queue[Optional[bytes]] = asyncio.Queue()
    pty.bind_async_pump(loop, aio_queue)

    backlog = pty.drain_output(0)
    if backlog:
        await send_bytes(backlog)

    coalesce_s = 0.012
    ended = False

    while not ended:
        batch = bytearray()
        try:
            chunk = await asyncio.wait_for(aio_queue.get(), timeout=coalesce_s)
        except asyncio.TimeoutError:
            if not pty.isalive():
                leftover = pty.drain_output(0)
                if leftover:
                    await send_bytes(leftover)
                ended = True
            continue

        if chunk is None:
            leftover = pty.drain_output(0)
            if leftover:
                await send_bytes(leftover)
            ended = True
            continue

        batch.extend(chunk)
        while True:
            try:
                more = aio_queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            if more is None:
                ended = True
                break
            batch.extend(more)

        if batch:
            await send_bytes(bytes(batch))

    await send_json({"type": "exit"})


def decode_input_payload(data: str) -> bytes:
    if not data:
        return b""
    try:
        return base64.b64decode(data)
    except Exception:
        return data.encode("utf-8", errors="replace")


def encode_input_text(text: str) -> bytes:
    return (text or "").encode("utf-8", errors="replace")

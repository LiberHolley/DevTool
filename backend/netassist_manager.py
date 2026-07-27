"""TCP/UDP network debug assistant (NetAssist-style)."""

from __future__ import annotations

import re
import socket
import struct
import threading
import uuid
from datetime import datetime
from typing import Any, Callable, Optional

MAX_RECV_CHUNK = 65536
MAX_SEND_SIZE = 1024 * 1024


def parse_payload(text: str, fmt: str) -> bytes:
    if fmt == "hex":
        cleaned = re.sub(r"[^0-9a-fA-F]", "", text or "")
        if len(cleaned) % 2:
            raise ValueError("十六进制数据长度必须为偶数")
        if not cleaned:
            return b""
        return bytes.fromhex(cleaned)
    return (text or "").encode("utf-8")


def format_payload(data: bytes, fmt: str) -> str:
    if fmt == "hex":
        return " ".join(f"{b:02X}" for b in data)
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return " ".join(f"{b:02X}" for b in data)


def append_checksum(data: bytes, kind: str) -> bytes:
    if not kind or kind == "none":
        return data
    if kind == "sum":
        return data + bytes([sum(data) & 0xFF])
    if kind == "xor":
        x = 0
        for b in data:
            x ^= b
        return data + bytes([x & 0xFF])
    if kind == "crc16_modbus":
        return data + struct.pack("<H", _crc16_modbus(data))
    raise ValueError(f"不支持的校验类型: {kind}")


def _crc16_modbus(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xA001
            else:
                crc >>= 1
    return crc & 0xFFFF


class NetAssistSession:
    """One socket debug session bound to a websocket connection."""

    def __init__(self, emit: Callable[[dict[str, Any]], None]) -> None:
        self._emit = emit
        self._lock = threading.RLock()
        self._running = False
        self.mode: Optional[str] = None
        self._server_sock: Optional[socket.socket] = None
        self._sock: Optional[socket.socket] = None
        self._clients: dict[str, dict[str, Any]] = {}
        self._threads: list[threading.Thread] = []
        self._stats = {
            "sent_bytes": 0,
            "recv_bytes": 0,
            "sent_count": 0,
            "recv_count": 0,
        }
        self._udp_remote: tuple[str, int] = ("127.0.0.1", 8080)
        self._broadcast = False

    def _timestamp(self) -> str:
        now = datetime.now()
        return now.strftime("%H:%M:%S.") + f"{now.microsecond // 1000:03d}"

    def _reset_stats(self) -> None:
        self._stats = {
            "sent_bytes": 0,
            "recv_bytes": 0,
            "sent_count": 0,
            "recv_count": 0,
        }

    def _emit_stats(self) -> None:
        self._emit({"type": "stats", **self._stats})

    def _bump_recv(self, n: int) -> None:
        self._stats["recv_bytes"] += n
        self._stats["recv_count"] += 1
        self._emit_stats()

    def _bump_sent(self, n: int) -> None:
        self._stats["sent_bytes"] += n
        self._stats["sent_count"] += 1
        self._emit_stats()

    def stop(self) -> None:
        with self._lock:
            self._running = False
            for info in list(self._clients.values()):
                sock = info.get("sock")
                if sock:
                    try:
                        sock.close()
                    except OSError:
                        pass
            self._clients.clear()
            for sock in (self._sock, self._server_sock):
                if sock:
                    try:
                        sock.close()
                    except OSError:
                        pass
            self._sock = None
            self._server_sock = None
            self.mode = None
        self._emit({"type": "status", "running": False, "message": "已断开"})

    def start(self, config: dict[str, Any]) -> None:
        self.stop()
        mode = (config.get("mode") or "").strip()
        if mode == "tcp_server":
            host = (config.get("host") or "0.0.0.0").strip() or "0.0.0.0"
            port = int(config.get("port") or 0)
            self._start_tcp_server(host, port)
        elif mode == "tcp_client":
            host = (config.get("host") or "127.0.0.1").strip() or "127.0.0.1"
            port = int(config.get("port") or 0)
            self._start_tcp_client(host, port)
        elif mode == "udp":
            local_port = int(config.get("local_port") or 0)
            remote_host = (config.get("remote_host") or "127.0.0.1").strip() or "127.0.0.1"
            remote_port = int(config.get("remote_port") or 0)
            broadcast = bool(config.get("broadcast"))
            self._start_udp(local_port, remote_host, remote_port, broadcast)
        else:
            raise ValueError("未知协议模式")

    def send(
        self,
        *,
        text: str,
        fmt: str,
        append_newline: bool = False,
        checksum: str = "none",
        client_id: Optional[str] = None,
        recv_fmt: str = "ascii",
    ) -> None:
        if not self._running:
            raise RuntimeError("未连接")
        data = parse_payload(text, fmt)
        if append_newline:
            data += b"\r\n"
        data = append_checksum(data, checksum or "none")
        if len(data) > MAX_SEND_SIZE:
            raise ValueError("发送数据过大")
        with self._lock:
            if not self._running:
                raise RuntimeError("未连接")
            if self.mode == "tcp_server":
                target_id = client_id
                if not target_id:
                    if len(self._clients) == 1:
                        target_id = next(iter(self._clients))
                    elif not self._clients:
                        raise RuntimeError("没有已连接的客户端")
                    else:
                        raise RuntimeError("请选择要发送到的客户端")
                info = self._clients.get(target_id)
                if not info:
                    raise RuntimeError("客户端不存在或已断开")
                info["sock"].sendall(data)
                self._emit_recv("send", data, recv_fmt, info["address"], target_id)
            elif self.mode == "tcp_client":
                if not self._sock:
                    raise RuntimeError("连接已断开")
                self._sock.sendall(data)
                self._emit_recv("send", data, recv_fmt, "local", None)
            elif self.mode == "udp":
                if not self._sock:
                    raise RuntimeError("未绑定 UDP 端口")
                target = self._udp_remote
                if self._broadcast:
                    target = ("255.255.255.255", target[1])
                self._sock.sendto(data, target)
                addr = f"{target[0]}:{target[1]}"
                self._emit_recv("send", data, recv_fmt, addr, None)
            else:
                raise RuntimeError("未连接")
        self._bump_sent(len(data))

    def _emit_recv(
        self,
        direction: str,
        data: bytes,
        fmt: str,
        address: str,
        client_id: Optional[str],
    ) -> None:
        self._emit(
            {
                "type": "data",
                "direction": direction,
                "time": self._timestamp(),
                "address": address,
                "client_id": client_id,
                "format": fmt,
                "data_b64": __import__("base64").b64encode(data).decode("ascii"),
                "length": len(data),
            }
        )

    def _start_tcp_server(self, host: str, port: int) -> None:
        if port <= 0 or port > 65535:
            raise ValueError("请填写有效端口")
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.bind((host, port))
        srv.listen(32)
        srv.settimeout(1.0)
        self._server_sock = srv
        self._running = True
        self.mode = "tcp_server"
        self._reset_stats()
        bound = srv.getsockname()
        self._emit(
            {
                "type": "status",
                "running": True,
                "mode": "tcp_server",
                "message": f"监听 {bound[0]}:{bound[1]}",
                "local_address": f"{bound[0]}:{bound[1]}",
            }
        )
        t = threading.Thread(target=self._accept_loop, daemon=True, name="netassist-accept")
        t.start()
        self._threads.append(t)

    def _start_tcp_client(self, host: str, port: int) -> None:
        if port <= 0 or port > 65535:
            raise ValueError("请填写有效端口")
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(10.0)
        sock.connect((host, port))
        sock.settimeout(1.0)
        self._sock = sock
        self._running = True
        self.mode = "tcp_client"
        self._reset_stats()
        addr = f"{host}:{port}"
        self._emit(
            {
                "type": "status",
                "running": True,
                "mode": "tcp_client",
                "message": f"已连接 {addr}",
                "remote_address": addr,
            }
        )
        t = threading.Thread(
            target=self._recv_loop,
            args=(sock, addr, None),
            daemon=True,
            name="netassist-tcp-client",
        )
        t.start()
        self._threads.append(t)

    def _start_udp(
        self,
        local_port: int,
        remote_host: str,
        remote_port: int,
        broadcast: bool,
    ) -> None:
        if local_port <= 0 or local_port > 65535:
            raise ValueError("请填写有效本地端口")
        if remote_port <= 0 or remote_port > 65535:
            raise ValueError("请填写有效远程端口")
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("0.0.0.0", local_port))
        if broadcast:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(1.0)
        self._sock = sock
        self._udp_remote = (remote_host, remote_port)
        self._broadcast = broadcast
        self._running = True
        self.mode = "udp"
        self._reset_stats()
        self._emit(
            {
                "type": "status",
                "running": True,
                "mode": "udp",
                "message": f"UDP 本地 :{local_port} → {remote_host}:{remote_port}",
                "local_address": f"0.0.0.0:{local_port}",
                "remote_address": f"{remote_host}:{remote_port}",
                "broadcast": broadcast,
            }
        )
        t = threading.Thread(target=self._udp_recv_loop, daemon=True, name="netassist-udp")
        t.start()
        self._threads.append(t)

    def _accept_loop(self) -> None:
        while self._running and self._server_sock:
            try:
                client_sock, addr = self._server_sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            client_id = str(uuid.uuid4())
            address = f"{addr[0]}:{addr[1]}"
            with self._lock:
                if not self._running:
                    try:
                        client_sock.close()
                    except OSError:
                        pass
                    break
                self._clients[client_id] = {"sock": client_sock, "address": address}
            self._emit(
                {
                    "type": "client_connected",
                    "client_id": client_id,
                    "address": address,
                }
            )
            t = threading.Thread(
                target=self._recv_loop,
                args=(client_sock, address, client_id),
                daemon=True,
                name=f"netassist-client-{client_id[:8]}",
            )
            t.start()
            self._threads.append(t)

    def _recv_loop(
        self,
        sock: socket.socket,
        address: str,
        client_id: Optional[str],
    ) -> None:
        recv_fmt = "ascii"
        while self._running:
            try:
                data = sock.recv(MAX_RECV_CHUNK)
            except socket.timeout:
                continue
            except OSError:
                break
            if not data:
                break
            self._bump_recv(len(data))
            self._emit_recv("recv", data, recv_fmt, address, client_id)
        self._remove_client(client_id, sock, address)

    def _udp_recv_loop(self) -> None:
        sock = self._sock
        if not sock:
            return
        while self._running:
            try:
                data, addr = sock.recvfrom(MAX_RECV_CHUNK)
            except socket.timeout:
                continue
            except OSError:
                break
            if not data:
                continue
            address = f"{addr[0]}:{addr[1]}"
            self._bump_recv(len(data))
            self._emit_recv("recv", data, "ascii", address, None)

    def _remove_client(
        self,
        client_id: Optional[str],
        sock: socket.socket,
        address: str,
    ) -> None:
        with self._lock:
            if client_id and client_id in self._clients:
                self._clients.pop(client_id, None)
            try:
                sock.close()
            except OSError:
                pass
            if self.mode == "tcp_client" and sock is self._sock:
                self._sock = None
                self._running = False
        if client_id:
            self._emit(
                {
                    "type": "client_disconnected",
                    "client_id": client_id,
                    "address": address,
                }
            )
        if self.mode == "tcp_client":
            self._emit({"type": "status", "running": False, "message": "连接已关闭"})

    def list_clients(self) -> list[dict[str, str]]:
        with self._lock:
            return [
                {"client_id": cid, "address": info["address"]}
                for cid, info in self._clients.items()
            ]

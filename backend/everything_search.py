"""Everything (voidtools) search via SDK DLL on the DevTool host."""

from __future__ import annotations

import os
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

import everything_runtime as runtime

MAX_RESULTS_CAP = 5000
DEFAULT_MAX_RESULTS = 200

EVERYTHING_OK = 0
EVERYTHING_ERROR_IPC = 2

EVERYTHING_REQUEST_FULL_PATH_AND_FILE_NAME = 0x00000004
EVERYTHING_REQUEST_SIZE = 0x00000010
EVERYTHING_REQUEST_DATE_MODIFIED = 0x00000040

_VENDOR_DIR = Path(__file__).resolve().parent / "vendor"
_DLL_NAME = "Everything64.dll" if struct.calcsize("P") == 8 else "Everything32.dll"

_ERROR_MESSAGES = {
    1: "内存不足",
    2: "Everything 未运行（请启动 Everything 服务）",
    3: "无法注册窗口类",
    4: "无法创建监听窗口",
    5: "无法创建监听线程",
    6: "无效索引",
    7: "无效调用",
    8: "无效请求数据",
    9: "无效参数",
}

_sdk: Optional["_EverythingSdk"] = None
_active_instance: Optional[str] = None


def _dll_candidates() -> list[Path]:
    env = (os.environ.get("DEVTOOL_EVERYTHING_DLL_PATH") or "").strip()
    if env:
        yield Path(env)
    yield _VENDOR_DIR / "everything" / _DLL_NAME
    yield _VENDOR_DIR / "everything-sdk" / "dll" / _DLL_NAME
    pf = os.environ.get("ProgramFiles")
    if pf:
        yield Path(pf) / "Everything" / "SDK" / "DLL" / _DLL_NAME
        yield Path(pf) / "Everything" / _DLL_NAME


def get_dll_path() -> Optional[Path]:
    for candidate in _dll_candidates():
        if candidate.is_file():
            return candidate
    return None


def _reset_sdk() -> None:
    global _sdk, _active_instance
    _sdk = None
    _active_instance = None


class _EverythingSdk:
    def __init__(self, dll_path: Path) -> None:
        import ctypes
        from ctypes import wintypes

        self._ctypes = ctypes
        self._wintypes = wintypes
        self.dll_path = dll_path
        self._dll = ctypes.WinDLL(str(dll_path))

        class LARGE_INTEGER(ctypes.Structure):
            _fields_ = [("QuadPart", ctypes.c_longlong)]

        class FILETIME(ctypes.Structure):
            _fields_ = [
                ("dwLowDateTime", wintypes.DWORD),
                ("dwHighDateTime", wintypes.DWORD),
            ]

        self._LARGE_INTEGER = LARGE_INTEGER
        self._FILETIME = FILETIME

        BOOL = wintypes.BOOL
        DWORD = wintypes.DWORD
        LPCWSTR = wintypes.LPCWSTR

        dll = self._dll
        dll.Everything_SetSearchW.argtypes = [LPCWSTR]
        dll.Everything_SetSearchW.restype = None
        dll.Everything_SetMatchPath.argtypes = [BOOL]
        dll.Everything_SetMatchPath.restype = None
        dll.Everything_SetMax.argtypes = [DWORD]
        dll.Everything_SetMax.restype = None
        dll.Everything_SetRequestFlags.argtypes = [DWORD]
        dll.Everything_SetRequestFlags.restype = None
        dll.Everything_QueryW.argtypes = [BOOL]
        dll.Everything_QueryW.restype = BOOL
        dll.Everything_GetLastError.argtypes = []
        dll.Everything_GetLastError.restype = DWORD
        dll.Everything_GetNumResults.argtypes = []
        dll.Everything_GetNumResults.restype = DWORD
        dll.Everything_GetTotResults.argtypes = []
        dll.Everything_GetTotResults.restype = DWORD
        dll.Everything_IsFolderResult.argtypes = [DWORD]
        dll.Everything_IsFolderResult.restype = BOOL
        dll.Everything_GetResultFullPathNameW.argtypes = [DWORD, wintypes.LPWSTR, DWORD]
        dll.Everything_GetResultFullPathNameW.restype = DWORD
        dll.Everything_GetResultSize.argtypes = [DWORD, ctypes.POINTER(LARGE_INTEGER)]
        dll.Everything_GetResultSize.restype = BOOL
        dll.Everything_GetResultDateModified.argtypes = [DWORD, ctypes.POINTER(FILETIME)]
        dll.Everything_GetResultDateModified.restype = BOOL
        dll.Everything_Reset.argtypes = []
        dll.Everything_Reset.restype = None
        dll.Everything_IsDBLoaded.argtypes = []
        dll.Everything_IsDBLoaded.restype = BOOL
        dll.Everything_GetMajorVersion.argtypes = []
        dll.Everything_GetMajorVersion.restype = DWORD
        dll.Everything_GetMinorVersion.argtypes = []
        dll.Everything_GetMinorVersion.restype = DWORD
        dll.Everything_GetRevision.argtypes = []
        dll.Everything_GetRevision.restype = DWORD
        dll.Everything_GetBuildNumber.argtypes = []
        dll.Everything_GetBuildNumber.restype = DWORD

    def _error_message(self, code: int) -> str:
        return _ERROR_MESSAGES.get(code, f"Everything SDK 错误 {code}")

    def probe(self) -> dict[str, Any]:
        self._dll.Everything_Reset()
        self._dll.Everything_SetSearchW(" ")
        self._dll.Everything_SetMax(1)
        self._dll.Everything_SetRequestFlags(EVERYTHING_REQUEST_FULL_PATH_AND_FILE_NAME)
        ok = bool(self._dll.Everything_QueryW(True))
        err = int(self._dll.Everything_GetLastError())
        self._dll.Everything_Reset()
        if not ok and err == EVERYTHING_ERROR_IPC:
            return {"running": False, "error": err}
        if not ok and err != EVERYTHING_OK:
            return {"running": False, "error": err}
        return {
            "running": True,
            "db_loaded": bool(self._dll.Everything_IsDBLoaded()),
            "version": (
                f"{self._dll.Everything_GetMajorVersion()}."
                f"{self._dll.Everything_GetMinorVersion()}."
                f"{self._dll.Everything_GetRevision()}."
                f"{self._dll.Everything_GetBuildNumber()}"
            ),
        }

    @staticmethod
    def _filetime_to_iso(ft: Any) -> Optional[str]:
        if not ft.dwHighDateTime and not ft.dwLowDateTime:
            return None
        ticks = (int(ft.dwHighDateTime) << 32) + int(ft.dwLowDateTime)
        epoch = datetime(1601, 1, 1, tzinfo=timezone.utc)
        dt = epoch.timestamp() + ticks / 10_000_000
        return datetime.fromtimestamp(dt, tz=timezone.utc).astimezone().isoformat(timespec="seconds")

    def search(
        self,
        query: str,
        *,
        max_results: int,
        match_path: bool = False,
        path_filter: Optional[str] = None,
    ) -> dict[str, Any]:
        search_text = (query or "").strip()
        pf = (path_filter or "").strip()
        if pf:
            pf = pf.rstrip("\\/")
            search_text = f'path:"{pf}" {search_text}'.strip()

        self._dll.Everything_Reset()
        self._dll.Everything_SetSearchW(search_text)
        self._dll.Everything_SetMatchPath(bool(match_path))
        self._dll.Everything_SetMax(max(1, int(max_results)))
        self._dll.Everything_SetRequestFlags(
            EVERYTHING_REQUEST_FULL_PATH_AND_FILE_NAME
            | EVERYTHING_REQUEST_SIZE
            | EVERYTHING_REQUEST_DATE_MODIFIED
        )

        if not self._dll.Everything_QueryW(True):
            err = int(self._dll.Everything_GetLastError())
            self._dll.Everything_Reset()
            raise RuntimeError(self._error_message(err))

        count = int(self._dll.Everything_GetNumResults())
        total = int(self._dll.Everything_GetTotResults())
        buf = self._ctypes.create_unicode_buffer(32767)
        items: list[dict[str, Any]] = []

        for index in range(count):
            self._dll.Everything_GetResultFullPathNameW(index, buf, len(buf))
            path = buf.value
            if not path:
                continue
            p = Path(path)
            is_dir = bool(self._dll.Everything_IsFolderResult(index))
            size_val: Optional[int] = None
            modified: Optional[str] = None

            li = self._LARGE_INTEGER()
            if self._dll.Everything_GetResultSize(index, self._ctypes.byref(li)):
                size_val = int(li.QuadPart)
            ft = self._FILETIME()
            if self._dll.Everything_GetResultDateModified(index, self._ctypes.byref(ft)):
                modified = self._filetime_to_iso(ft)

            items.append(
                {
                    "path": path,
                    "name": p.name or path,
                    "is_dir": is_dir,
                    "size": size_val,
                    "modified": modified,
                }
            )

        self._dll.Everything_Reset()
        return {
            "items": items,
            "count": len(items),
            "total": total,
            "truncated": total > len(items) or len(items) >= max_results,
        }


def _get_sdk() -> _EverythingSdk:
    global _sdk, _active_instance
    instance_key = runtime.get_active_instance_env() or "default"
    if _sdk is not None and _active_instance == instance_key:
        return _sdk
    dll_path = get_dll_path()
    if not dll_path:
        raise RuntimeError(f"未找到 {_DLL_NAME}，请将 SDK DLL 放到 backend/vendor/everything/")
    _sdk = _EverythingSdk(dll_path)
    _active_instance = instance_key
    return _sdk


def _probe_status() -> dict[str, Any]:
    dll_path = get_dll_path()
    if not dll_path:
        return {"available": False, "message": f"未找到 {_DLL_NAME}（SDK）", "dll_path": None}

    try:
        probe = _get_sdk().probe()
    except OSError as e:
        return {"available": False, "message": f"无法加载 SDK：{e}", "dll_path": str(dll_path)}

    if not probe.get("running"):
        err = int(probe.get("error") or EVERYTHING_ERROR_IPC)
        return {
            "available": False,
            "message": _ERROR_MESSAGES.get(err, "Everything 不可用"),
            "dll_path": str(dll_path),
        }

    version = probe.get("version")
    db_loaded = probe.get("db_loaded")
    msg = f"就绪（Everything {version}）" if version else "就绪"
    if db_loaded is False:
        msg = f"{msg}，索引加载中…"

    return {
        "available": True,
        "message": msg,
        "dll_path": str(dll_path),
        "everything_version": version,
        "db_loaded": db_loaded,
    }


def get_status(*, ensure: bool = False, auto_start: bool = False) -> dict[str, Any]:
    if sys.platform != "win32":
        return {
            "available": False,
            "platform": sys.platform,
            "dll_path": None,
            "message": "Everything 搜索仅支持在 Windows 服务器上运行",
        }

    ensure_info: Optional[dict[str, Any]] = None
    if auto_start or ensure:
        if ensure:
            ensured = runtime.ensure_everything_ready()
        else:
            ensured = runtime.start_if_not_running()
        ensure_info = ensured.to_dict()
        if not ensured.ok:
            return {
                "available": False,
                "platform": sys.platform,
                "dll_path": str(get_dll_path()) if get_dll_path() else None,
                "message": ensured.message,
                "expected_version": runtime.EXPECTED_VERSION,
                "ensure": ensure_info,
                "auto_started": False,
            }
        _reset_sdk()

    status = _probe_status()
    runtime_state = runtime.detect_runtime_state()
    result = {
        "platform": sys.platform,
        "expected_version": runtime.EXPECTED_VERSION,
        "active_instance": runtime.get_active_instance_env() or "default",
        "system_version": runtime_state.get("default_version"),
        "version_conflict": bool(
            runtime_state.get("default_running")
            and runtime_state.get("default_version")
            and not runtime.versions_match(
                runtime_state.get("default_version"), runtime.EXPECTED_VERSION
            )
        ),
        **status,
    }
    if ensure_info:
        result["ensure"] = ensure_info
        if ensure_info.get("message"):
            result["message"] = ensure_info["message"]
        if ensure_info.get("running_version"):
            result["everything_version"] = ensure_info["running_version"]
        result["version_conflict"] = bool(ensure_info.get("version_conflict"))
        result["active_instance"] = ensure_info.get("active_instance") or result["active_instance"]
        result["auto_started"] = ensure_info.get("action") in (
            "started_default",
            "started_instance",
        )
    return result


def search_files(
    query: str,
    *,
    max_results: int = DEFAULT_MAX_RESULTS,
    match_path: bool = False,
    path_filter: Optional[str] = None,
    ensure: bool = False,
    auto_start: bool = True,
) -> dict[str, Any]:
    status = get_status(ensure=ensure, auto_start=auto_start)
    if not status["available"]:
        raise HTTPException(503, status.get("message") or "Everything 不可用")

    q = (query or "").strip()
    if not q:
        raise HTTPException(400, "请输入搜索关键词")

    limit = max(1, min(int(max_results or DEFAULT_MAX_RESULTS), MAX_RESULTS_CAP))

    try:
        result = _get_sdk().search(
            q,
            max_results=limit,
            match_path=match_path,
            path_filter=path_filter,
        )
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    except OSError as e:
        raise HTTPException(500, f"Everything SDK 调用失败：{e}")

    return {
        "query": q,
        "count": result["count"],
        "total": result.get("total"),
        "truncated": bool(result.get("truncated")),
        "max_results": limit,
        "items": result["items"],
        "dll_path": status.get("dll_path"),
        "everything_version": status.get("everything_version"),
        "active_instance": status.get("active_instance"),
        "version_conflict": status.get("version_conflict"),
    }

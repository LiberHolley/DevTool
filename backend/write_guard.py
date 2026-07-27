"""Optimistic concurrency for JSON data files (mtime-based revision)."""

from pathlib import Path
from typing import Union

from fastapi import HTTPException

RevisionValue = Union[int, str, None]


def json_file_revision(path: Path) -> str:
    """Return file revision as string (mtime ns) for safe JSON/JS transport."""
    if not path.is_file():
        return "0"
    return str(int(path.stat().st_mtime_ns))


def _normalize_revision(value: RevisionValue) -> str:
    if value is None:
        return ""
    return str(value).strip()


def assert_json_revision(path: Path, expected: RevisionValue) -> None:
    if expected is None:
        return
    current = json_file_revision(path)
    if current != _normalize_revision(expected):
        raise HTTPException(
            409,
            detail={
                "code": "stale_revision",
                "message": "数据已被其他客户端修改，请刷新后重试",
                "current_revision": current,
                "expected_revision": _normalize_revision(expected),
            },
        )

"""Optimistic concurrency for JSON data files (mtime-based revision)."""

from pathlib import Path

from fastapi import HTTPException


def json_file_revision(path: Path) -> int:
    if not path.is_file():
        return 0
    return int(path.stat().st_mtime_ns)


def assert_json_revision(path: Path, expected: int | None) -> None:
    if expected is None:
        return
    current = json_file_revision(path)
    if current != expected:
        raise HTTPException(
            409,
            detail={
                "code": "stale_revision",
                "message": "数据已被其他客户端修改，请刷新后重试",
                "current_revision": current,
                "expected_revision": expected,
            },
        )

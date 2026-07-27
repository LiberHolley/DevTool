"""Resolve working-directory changes from leading cd / chdir in shell commands."""

import re
import sys
from pathlib import Path
from typing import Optional, Tuple

_CD_WORD = r"(?:cd|chdir)"
_CD_HEAD = re.compile(rf"^{_CD_WORD}\b", re.IGNORECASE)
_CD_STEP = re.compile(
    rf"^{_CD_WORD}\s*(?:(/d)\s+)?("
    r'"(?:[^"]*)"|\'(?:[^\']*)\'|[^\s;&]+'
    r")?",
    re.IGNORECASE,
)


def _strip_quotes(s: str) -> str:
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in "\"'":
        return s[1:-1]
    return s


def _resolve_cd_target(arg: str, cwd: Path) -> Tuple[Optional[Path], Optional[str]]:
    arg = _strip_quotes(arg.strip())

    if not arg:
        return Path.home(), None

    if sys.platform == "win32" and re.fullmatch(r"[A-Za-z]:\\?", arg):
        drive_root = Path(f"{arg[0].upper()}:\\")
        if drive_root.is_dir():
            return drive_root.resolve(), None
        return None, f"系统找不到指定的驱动器。{arg}"

    target = Path(arg)
    try:
        if not target.is_absolute():
            target = (cwd / target).resolve()
        else:
            target = target.resolve()
    except OSError as e:
        return None, str(e)

    if not target.exists():
        return None, f"系统找不到指定的路径。{target}"
    if not target.is_dir():
        return None, f"不是目录: {target}"
    return target, None


def apply_cd_prefix(command: str, cwd: str) -> Tuple[str, str, Optional[str]]:
    """
    Peel leading cd/chdir segments (and following && or ;).

    Returns (effective_cwd, remaining_command, error_message).
    If error_message is set, remaining_command is empty.
    If command does not start with cd/chdir, returns (cwd, command, None).
    """
    base = Path(cwd).resolve()
    if not base.is_dir():
        return cwd, command, f"工作目录不存在: {cwd}"

    rest = command.strip()
    if not rest or not _CD_HEAD.match(rest):
        return str(base), command, None

    current = base

    while rest:
        m = _CD_STEP.match(rest)
        if not m:
            break

        arg_token = m.group(2)
        arg = "" if arg_token is None else arg_token
        new_path, err = _resolve_cd_target(arg, current)
        if err:
            return str(current), "", err
        current = new_path

        rest = rest[m.end():].lstrip()
        if not rest:
            break
        if rest.startswith("&&"):
            rest = rest[2:].lstrip()
            continue
        if rest.startswith(";"):
            rest = rest[1:].lstrip()
            continue
        break

    return str(current), rest, None

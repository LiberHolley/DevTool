"""Git operations for DevTool projects."""

import subprocess

import win_process
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

import project_manager


def run_git_in(cwd: Path, *args: str, timeout: int = 30) -> subprocess.CompletedProcess:
    try:
        return win_process.run(
            ["git", *args],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(408, "Git 命令超时")
    except FileNotFoundError:
        raise HTTPException(500, "未找到 git 命令，请确保 Git 已安装并在 PATH 中")


def _git_ok(cwd: Path, *args: str) -> str:
    result = run_git_in(cwd, *args)
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "Git 命令失败").strip()
        raise HTTPException(400, msg)
    return result.stdout


def _project_git_path(project_id: str, repo_id: Optional[str] = None) -> Path:
    return project_manager.get_git_path(project_id, repo_id)


def init_repo(cwd: Path) -> None:
    _git_ok(cwd, "init")


def get_status(project_id: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    branch = run_git_in(cwd, "branch", "--show-current").stdout.strip()

    result = run_git_in(cwd, "status", "--porcelain", "-u")
    staged: list[dict] = []
    unstaged: list[dict] = []
    untracked: list[dict] = []

    for line in result.stdout.splitlines():
        if not line or len(line) < 4:
            continue
        x, y = line[0], line[1]
        path = line[3:].strip()
        if " -> " in path:
            path = path.split(" -> ", 1)[1]

        status = _parse_status(x, y)
        entry = {"path": path, "status": status, "x": x, "y": y}

        if x in ("?", "!"):
            untracked.append(entry)
        elif x != " ":
            staged.append(entry)
        if y != " " and y not in ("?", "!"):
            unstaged.append(entry)
        elif y in ("?", "!"):
            if entry not in untracked:
                untracked.append(entry)

    return {
        "branch": branch,
        "staged": staged,
        "unstaged": unstaged,
        "untracked": untracked,
        "clean": not staged and not unstaged and not untracked,
    }


def get_status_optional(project_id: str, repo_id: Optional[str] = None) -> dict:
    """Like get_status but returns 200-friendly payload when Git is unavailable."""
    try:
        data = get_status(project_id, repo_id)
        return {"available": True, **data}
    except HTTPException as exc:
        reason = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        return {
            "available": False,
            "reason": reason,
            "branch": "",
            "staged": [],
            "unstaged": [],
            "untracked": [],
            "clean": True,
        }


def _parse_status(x: str, y: str) -> str:
    codes = {x, y}
    if "?" in codes:
        return "untracked"
    if "D" in codes:
        return "deleted"
    if "A" in codes:
        return "added"
    if "M" in codes:
        return "modified"
    if "R" in codes:
        return "renamed"
    if "C" in codes:
        return "copied"
    if "U" in codes:
        return "conflict"
    return "changed"


def get_branches(project_id: str, repo_id: Optional[str] = None) -> list[dict]:
    cwd = _project_git_path(project_id, repo_id)
    current = run_git_in(cwd, "branch", "--show-current").stdout.strip()
    result = run_git_in(cwd, "branch", "--format=%(refname:short)")
    branches = []
    for name in result.stdout.splitlines():
        name = name.strip()
        if name:
            branches.append({"name": name, "current": name == current})
    return branches


def checkout_branch(project_id: str, branch: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    _git_ok(cwd, "checkout", branch)
    return {"ok": True, "branch": branch}


def _git_command_output(result: subprocess.CompletedProcess) -> str:
    return (result.stdout or result.stderr or "").strip()


def fetch_repo(project_id: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    result = run_git_in(cwd, "fetch", "--prune", timeout=120)
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "fetch 失败").strip()
        raise HTTPException(400, msg)
    return {"ok": True, "output": _git_command_output(result)}


def pull_repo(project_id: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    branch = run_git_in(cwd, "branch", "--show-current").stdout.strip()
    result = run_git_in(cwd, "pull", timeout=120)
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "pull 失败").strip()
        raise HTTPException(400, msg)
    return {"ok": True, "branch": branch, "output": _git_command_output(result)}


def push_repo(project_id: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    branch = run_git_in(cwd, "branch", "--show-current").stdout.strip()
    result = run_git_in(cwd, "push", timeout=120)
    if result.returncode != 0:
        msg = (result.stderr or result.stdout or "push 失败").strip()
        raise HTTPException(400, msg)
    return {"ok": True, "branch": branch, "output": _git_command_output(result)}


def get_log(project_id: str, limit: int = 50, repo_id: Optional[str] = None) -> list[dict]:
    cwd = _project_git_path(project_id, repo_id)
    fmt = "%H|%h|%s|%an|%ai"
    result = run_git_in(cwd, "log", f"--format={fmt}", f"-{limit}")
    commits = []
    for line in result.stdout.splitlines():
        parts = line.split("|", 4)
        if len(parts) == 5:
            commits.append({
                "hash": parts[0],
                "short": parts[1],
                "message": parts[2],
                "author": parts[3],
                "date": parts[4],
            })
    return commits


def get_log_graph(project_id: str, limit: int = 80, repo_id: Optional[str] = None) -> list[dict]:
    cwd = _project_git_path(project_id, repo_id)
    sep = "\x1f"
    fmt = f"%H{sep}%P{sep}%h{sep}%s{sep}%an{sep}%ai{sep}%D"
    result = run_git_in(
        cwd,
        "log",
        f"--format={fmt}",
        "--numstat",
        f"-{limit}",
    )
    commits: list[dict] = []
    current: Optional[dict] = None
    file_count = 0

    for line in result.stdout.splitlines():
        if sep in line:
            if current:
                current["file_count"] = file_count
                commits.append(current)
            parts = line.split(sep, 6)
            if len(parts) < 6:
                continue
            parents = [p for p in parts[1].split() if p]
            refs_raw = parts[6].strip() if len(parts) > 6 else ""
            refs = _parse_refs(refs_raw)
            current = {
                "hash": parts[0],
                "parents": parents,
                "short": parts[2],
                "message": parts[3],
                "author": parts[4],
                "date": parts[5],
                "refs": refs,
                "file_count": 0,
            }
            file_count = 0
        elif current and line.strip():
            # numstat: additions deletions path (path may contain spaces)
            file_count += 1

    if current:
        current["file_count"] = file_count
        commits.append(current)

    return commits


def _parse_refs(refs_raw: str) -> list[dict]:
    if not refs_raw:
        return []
    refs = []
    for part in refs_raw.split(","):
        part = part.strip()
        if not part:
            continue
        if part.startswith("HEAD -> "):
            refs.append({"name": part[8:].strip(), "type": "head"})
        elif "tag: " in part:
            refs.append({"name": part.replace("tag: ", "").strip(), "type": "tag"})
        elif part.startswith("origin/"):
            refs.append({"name": part, "type": "remote"})
        else:
            refs.append({"name": part, "type": "branch"})
    return refs


def get_commit_files(project_id: str, commit_hash: str, repo_id: Optional[str] = None) -> list[dict]:
    cwd = _project_git_path(project_id, repo_id)
    if commit_hash == "WORKING":
        status = get_status(project_id, repo_id)
        files = []
        for item in status["staged"]:
            files.append({**item, "staged": True, "editable": True})
        for item in status["unstaged"]:
            files.append({**item, "staged": False, "editable": True})
        for item in status["untracked"]:
            files.append({**item, "staged": False, "editable": True})
        files.sort(key=lambda f: f["path"].lower())
        return files

    result = run_git_in(
        cwd,
        "diff-tree",
        "--no-commit-id",
        "--name-status",
        "-r",
        commit_hash,
    )
    files = []
    for line in result.stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t", 1)
        if len(parts) != 2:
            continue
        code = parts[0].strip()
        path_part = parts[1].strip()
        if code.startswith("R") or code.startswith("C"):
            path_parts = path_part.split("\t")
            if len(path_parts) >= 2:
                old_path, path = path_parts[0], path_parts[1]
            else:
                old_path, path = None, path_parts[0]
        else:
            old_path = None
            path = path_part
        status_char = code[0]
        status = _status_from_code(status_char)
        entry = {
            "path": path,
            "status": status,
            "staged": False,
            "editable": False,
        }
        if old_path:
            entry["old_path"] = old_path
        files.append(entry)
    files.sort(key=lambda f: f["path"].lower())
    return files


def _parse_name_status_lines(stdout: str) -> list[dict]:
    files: list[dict] = []
    for line in stdout.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        code = parts[0].strip()
        if code.startswith("R") or code.startswith("C"):
            if len(parts) >= 3:
                old_path, path = parts[1], parts[2]
            else:
                old_path, path = None, parts[1]
        else:
            old_path = None
            path = parts[1]
        status_char = code[0]
        status = _status_from_code(status_char)
        entry = {
            "path": path.strip(),
            "status": status,
            "staged": False,
            "editable": False,
        }
        if old_path:
            entry["old_path"] = old_path.strip()
        files.append(entry)
    files.sort(key=lambda f: f["path"].lower())
    return files


def _commit_timestamp(cwd: Path, commit_hash: str) -> int:
    raw = _git_ok(cwd, "show", "-s", "--format=%ct", commit_hash).strip()
    return int(raw)


def _order_commits_chronologically(cwd: Path, hash_a: str, hash_b: str) -> tuple[str, str]:
    ta = _commit_timestamp(cwd, hash_a)
    tb = _commit_timestamp(cwd, hash_b)
    if ta <= tb:
        return hash_a, hash_b
    return hash_b, hash_a


def _short_hash(cwd: Path, commit_hash: str) -> str:
    return _git_ok(cwd, "rev-parse", "--short", commit_hash).strip()


def _range_diff_stat(cwd: Path, older: str, newer: str) -> tuple[int, int, int]:
    files_changed = 0
    insertions = 0
    deletions = 0
    stat_result = run_git_in(cwd, "diff", "--numstat", f"{older}..{newer}")
    if stat_result.returncode != 0:
        msg = (stat_result.stderr or stat_result.stdout or "无法比较提交范围").strip()
        raise HTTPException(400, msg)
    for line in stat_result.stdout.splitlines():
        if not line.strip():
            continue
        stat_parts = line.split("\t")
        if len(stat_parts) < 3:
            continue
        files_changed += 1
        if stat_parts[0].isdigit():
            insertions += int(stat_parts[0])
        if stat_parts[1].isdigit():
            deletions += int(stat_parts[1])
    return files_changed, insertions, deletions


def get_commit_range_files(project_id: str, from_hash: str, to_hash: str, repo_id: Optional[str] = None) -> list[dict]:
    cwd = _project_git_path(project_id, repo_id)
    older, newer = _order_commits_chronologically(cwd, from_hash, to_hash)
    if older == newer:
        return get_commit_files(project_id, newer, repo_id)
    result = run_git_in(cwd, "diff", "--name-status", f"{older}..{newer}")
    if result.returncode != 0:
        raise HTTPException(400, (result.stderr or "无法获取变更文件").strip())
    return _parse_name_status_lines(result.stdout)


def get_commit_range_diff(
    project_id: str, from_hash: str, to_hash: str, path: str, repo_id: Optional[str] = None,
) -> str:
    cwd = _project_git_path(project_id, repo_id)
    older, newer = _order_commits_chronologically(cwd, from_hash, to_hash)
    if older == newer:
        return get_commit_diff(project_id, newer, path, repo_id)
    result = run_git_in(cwd, "diff", f"{older}..{newer}", "--", path)
    if result.returncode != 0:
        raise HTTPException(400, (result.stderr or "无法获取 diff").strip())
    return result.stdout


def get_commit_range_detail(project_id: str, from_hash: str, to_hash: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    older, newer = _order_commits_chronologically(cwd, from_hash, to_hash)
    detail = get_commit_detail(project_id, newer, repo_id)
    if older == newer:
        detail["is_range"] = False
        return detail
    files_changed, insertions, deletions = _range_diff_stat(cwd, older, newer)
    detail["is_range"] = True
    detail["range_from"] = older
    detail["range_to"] = newer
    detail["diff_from"] = f"{_short_hash(cwd, older)}..{_short_hash(cwd, newer)}"
    detail["files_changed"] = files_changed
    detail["insertions"] = insertions
    detail["deletions"] = deletions
    return detail


def _status_from_code(code: str) -> str:
    mapping = {
        "M": "modified",
        "A": "added",
        "D": "deleted",
        "R": "renamed",
        "C": "copied",
        "T": "changed",
    }
    return mapping.get(code, "changed")


def get_git_user(project_id: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    name = run_git_in(cwd, "config", "user.name").stdout.strip()
    email = run_git_in(cwd, "config", "user.email").stdout.strip()
    return {"name": name, "email": email}


def get_commit_detail(project_id: str, commit_hash: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    if commit_hash == "WORKING":
        user = get_git_user(project_id, repo_id)
        return {
            "hash": "WORKING",
            "author_name": user["name"],
            "author_email": user["email"],
            "author": f'{user["name"]} <{user["email"]}>' if user["email"] else user["name"],
        }

    sep = "\x1f"
    fmt = f"%H{sep}%T{sep}%an{sep}%ae{sep}%ai{sep}%P"
    info_line = _git_ok(cwd, "show", "-s", f"--format={fmt}", commit_hash)
    parts = info_line.split(sep)
    if len(parts) < 6:
        raise HTTPException(400, "无法解析提交信息")
    full_hash, tree, author_name, author_email, date_iso, parents_raw = parts[:6]
    parents = [p for p in parents_raw.split() if p]
    body = _git_ok(cwd, "show", "-s", "--format=%B", commit_hash).rstrip("\n")
    subject = body.split("\n", 1)[0] if body else ""

    files_changed = 0
    insertions = 0
    deletions = 0
    stat_result = run_git_in(cwd, "show", "--numstat", "--format=", commit_hash)
    for line in stat_result.stdout.splitlines():
        if not line.strip():
            continue
        stat_parts = line.split("\t")
        if len(stat_parts) < 3:
            continue
        files_changed += 1
        if stat_parts[0].isdigit():
            insertions += int(stat_parts[0])
        if stat_parts[1].isdigit():
            deletions += int(stat_parts[1])

    refs: list[dict] = []
    refs_result = run_git_in(
        cwd,
        "for-each-ref",
        "--contains",
        commit_hash,
        "--format=%(refname:short)",
        "refs/heads",
        "refs/tags",
    )
    if refs_result.returncode == 0:
        for ref_line in refs_result.stdout.splitlines():
            ref_name = ref_line.strip()
            if not ref_name:
                continue
            ref_type = "tag" if ref_name.startswith("tags/") else "branch"
            short = ref_name.replace("tags/", "")
            refs.append({"name": short, "type": ref_type})

    return {
        "hash": full_hash,
        "tree": tree,
        "author_name": author_name,
        "author_email": author_email,
        "author": f"{author_name} <{author_email}>" if author_email else author_name,
        "date": date_iso,
        "parents": parents,
        "refs": refs,
        "subject": subject,
        "body": body,
        "files_changed": files_changed,
        "insertions": insertions,
        "deletions": deletions,
    }


def get_commit_diff(project_id: str, commit_hash: str, path: str, repo_id: Optional[str] = None) -> str:
    cwd = _project_git_path(project_id, repo_id)
    if commit_hash == "WORKING":
        return get_diff(project_id, path, staged=False, repo_id=repo_id)
    result = run_git_in(cwd, "show", commit_hash, "--", path)
    if result.returncode != 0:
        raise HTTPException(400, (result.stderr or "无法获取 diff").strip())
    return result.stdout


def get_diff(project_id: str, path: str, staged: bool = False, repo_id: Optional[str] = None) -> str:
    cwd = _project_git_path(project_id, repo_id)
    args = ["diff"]
    if staged:
        args.append("--cached")
    args.extend(["--", path])
    result = run_git_in(cwd, *args)
    if result.returncode != 0:
        raise HTTPException(400, (result.stderr or "无法获取 diff").strip())
    return result.stdout


def stage_files(project_id: str, paths: list[str], repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    if not paths:
        _git_ok(cwd, "add", "-A")
    else:
        _git_ok(cwd, "add", "--", *paths)
    return {"ok": True}


def unstage_files(project_id: str, paths: list[str], repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    if not paths:
        _git_ok(cwd, "reset", "HEAD")
    else:
        _git_ok(cwd, "restore", "--staged", "--", *paths)
    return {"ok": True}


def discard_files(project_id: str, paths: list[str], repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    if not paths:
        raise HTTPException(400, "请指定要丢弃的文件")
    _git_ok(cwd, "checkout", "--", *paths)
    return {"ok": True}


def commit(project_id: str, message: str, repo_id: Optional[str] = None) -> dict:
    cwd = _project_git_path(project_id, repo_id)
    if not message.strip():
        raise HTTPException(400, "提交信息不能为空")
    result = run_git_in(cwd, "commit", "-m", message)
    if result.returncode != 0:
        raise HTTPException(400, (result.stderr or "提交失败").strip())
    hash_result = run_git_in(cwd, "rev-parse", "HEAD")
    return {
        "ok": True,
        "hash": hash_result.stdout.strip(),
        "output": result.stdout.strip(),
    }

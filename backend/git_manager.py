"""Git operations for DevTool projects."""

import subprocess
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

import project_manager


def run_git_in(cwd: Path, *args: str, timeout: int = 30) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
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
        path = parts[1].strip()
        if code.startswith("R") or code.startswith("C"):
            path = path.split("\t")[-1]
        status_char = code[0]
        status = _status_from_code(status_char)
        files.append({
            "path": path,
            "status": status,
            "staged": False,
            "editable": False,
        })
    return files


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

"""Project management for DevTool."""

import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

from request_scope import get_user_data_dir, get_user_id

import board_manager
import data_layout
import db

DEFAULT_CONFIG = {
    "git_path": "",
    "git_repos": [],
    "cursor_folders": [],
    "default_cwd": "",
    "startup_command": "",
    "env_notes": "",
}

PRESET_COLORS = [
    "#58a6ff", "#3fb950", "#d29922", "#f85149",
    "#bc8cff", "#39d353", "#ff7b72", "#79c0ff",
]


def _projects_file() -> Path:
    return get_user_data_dir() / "projects.json"


def _settings_file() -> Path:
    return get_user_data_dir() / "settings.json"


def ensure_user_ready() -> None:
    user_dir = get_user_data_dir()
    user_dir.mkdir(parents=True, exist_ok=True)
    (user_dir / "icons").mkdir(exist_ok=True)
    _migrate_from_repos()
    data_layout.ensure_user_layout(_load_projects())


def _load_projects() -> list[dict]:
    scope = get_user_id()
    data = db.get_document(scope, "projects", default=None)
    if data is None:
        path = _projects_file()
        if path.is_file():
            try:
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except (json.JSONDecodeError, OSError):
                data = []
            if isinstance(data, list):
                db.put_document(scope, "projects", data)
        else:
            data = []
    return data if isinstance(data, list) else []


def _save_projects(projects: list[dict]) -> None:
    db.put_document(get_user_id(), "projects", projects)


def _load_settings() -> dict:
    return data_layout.load_account()


def _save_settings(settings: dict) -> None:
    data_layout.save_account(settings)


def _migrate_from_repos() -> None:
    if _load_projects():
        return
    repos_file = get_user_data_dir() / "repos.json"
    if not repos_file.exists():
        return
    with open(repos_file, "r", encoding="utf-8") as f:
        repos = json.load(f)
    projects = []
    for repo in repos:
        path = Path(repo["path"]).resolve()
        projects.append(_new_project_dict(
            name=repo.get("name") or path.name,
            path=str(path),
            description="",
            tags=[],
            color=PRESET_COLORS[len(projects) % len(PRESET_COLORS)],
            config={
                "git_path": str(path),
                "default_cwd": str(path),
                "startup_command": "",
                "env_notes": "",
            },
        ))
    if projects:
        _save_projects(projects)
        _save_settings({"active_project_id": projects[0]["id"]})


def _get_project(project_id: str) -> dict:
    for project in _load_projects():
        if project["id"] == project_id:
            return project
    raise HTTPException(404, "项目不存在")


def _new_project_dict(
    name: str,
    path: str = "",
    description: str = "",
    tags: list[str] = [],
    color: str = PRESET_COLORS[0],
    config: Optional[dict] = None,
) -> dict:
    now = datetime.now().isoformat()
    cfg = dict(DEFAULT_CONFIG)
    if config:
        cfg.update(config)
    path_str = ""
    if path and path.strip():
        resolved = Path(path).resolve()
        path_str = str(resolved)
        if not cfg.get("git_path"):
            cfg["git_path"] = path_str
        if not cfg.get("default_cwd"):
            cfg["default_cwd"] = path_str
    return {
        "id": str(uuid.uuid4()),
        "name": name,
        "path": path_str,
        "description": description,
        "tags": tags,
        "color": color,
        "config": cfg,
        "created_at": now,
        "updated_at": now,
    }


def _enrich_project(project: dict) -> dict:
    info = dict(project)
    root_str = project.get("path") or ""
    root = Path(root_str) if root_str else None
    git_raw = project.get("config", {}).get("git_path") or root_str
    git_path = Path(git_raw) if git_raw else None
    info["valid"] = root.is_dir() if root else False
    info["is_git"] = bool(git_path and git_path.is_dir() and (git_path / ".git").exists())
    info["git_path"] = str(git_path.resolve()) if git_path and git_path.is_dir() else ""
    if info["is_git"]:
        try:
            import git_manager
            branch = git_manager.run_git_in(git_path.resolve(), "branch", "--show-current")
            info["branch"] = branch.stdout.strip() or "—"
        except Exception:
            info["branch"] = "—"
    else:
        info["branch"] = "—"
    return info


def list_projects() -> list[dict]:
    return [_enrich_project(p) for p in _load_projects()]


def get_project(project_id: str) -> dict:
    return _enrich_project(_get_project(project_id))


def get_active_project() -> Optional[dict]:
    settings = _load_settings()
    active_id = settings.get("active_project_id")
    if not active_id:
        projects = _load_projects()
        if projects:
            return _enrich_project(projects[0])
        return None
    try:
        return get_project(active_id)
    except HTTPException:
        projects = _load_projects()
        if projects:
            return _enrich_project(projects[0])
        return None


def set_active_project(project_id: str) -> dict:
    _get_project(project_id)
    settings = _load_settings()
    settings["active_project_id"] = project_id
    _save_settings(settings)
    return get_project(project_id)


def get_active_project_id() -> Optional[str]:
    settings = _load_settings()
    return settings.get("active_project_id")


def create_project(
    name: str,
    path: str = "",
    description: str = "",
    tags: list[str] = [],
    color: str = PRESET_COLORS[0],
    config: Optional[dict] = None,
) -> dict:
    if not name.strip():
        raise HTTPException(400, "项目名称不能为空")

    path = (path or "").strip()
    projects = _load_projects()

    if path:
        resolved = Path(path).resolve()
        if not resolved.is_dir():
            raise HTTPException(400, f"项目路径不存在: {resolved}")
        for p in projects:
            if p.get("path") and Path(p["path"]).resolve() == resolved:
                raise HTTPException(400, "该路径的项目已存在")
        project = _new_project_dict(name.strip(), str(resolved), description, tags, color, config)
    else:
        project = _new_project_dict(name.strip(), "", description, tags, color, config)

    projects.append(project)
    _save_projects(projects)

    settings = _load_settings()
    if not settings.get("active_project_id"):
        settings["active_project_id"] = project["id"]
        _save_settings(settings)

    data_layout.ensure_project_dir(project["id"])
    board_manager.ensure_default_board(project["id"])
    ensure_project_workspace(project["id"])

    return _enrich_project(_get_project(project["id"]))


def update_project(
    project_id: str,
    name: Optional[str] = None,
    path: Optional[str] = None,
    description: Optional[str] = None,
    tags: Optional[list[str]] = None,
    color: Optional[str] = None,
    config: Optional[dict] = None,
) -> dict:
    projects = _load_projects()
    for project in projects:
        if project["id"] == project_id:
            if name is not None:
                if not name.strip():
                    raise HTTPException(400, "项目名称不能为空")
                project["name"] = name.strip()
            if path is not None:
                if path.strip():
                    resolved = Path(path).resolve()
                    if not resolved.is_dir():
                        raise HTTPException(400, f"项目路径不存在: {resolved}")
                    project["path"] = str(resolved)
                else:
                    project["path"] = ""
            if description is not None:
                project["description"] = description
            if tags is not None:
                project["tags"] = tags
            if color is not None:
                project["color"] = color
            if config is not None:
                merged = dict(project.get("config", DEFAULT_CONFIG))
                merged.update(config)
                project["config"] = merged
            project["updated_at"] = datetime.now().isoformat()
            _save_projects(projects)
            return _enrich_project(project)
    raise HTTPException(404, "项目不存在")


def delete_project(project_id: str) -> dict:
    projects = _load_projects()
    filtered = [p for p in projects if p["id"] != project_id]
    if len(filtered) == len(projects):
        raise HTTPException(404, "项目不存在")
    _save_projects(filtered)

    settings = _load_settings()
    if settings.get("active_project_id") == project_id:
        settings["active_project_id"] = filtered[0]["id"] if filtered else None
        _save_settings(settings)

    data_layout.delete_project_data(project_id)

    return {"ok": True}


def _repo_name_from_path(path: str) -> str:
    return Path(path).name or path


def _stable_repo_id(path: str) -> str:
    raw = (path or "").strip()
    if not raw:
        return str(uuid.uuid4())
    try:
        normalized = str(Path(raw).resolve())
    except OSError:
        normalized = raw
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"devtool-git:{normalized}"))


def _validate_git_dir(path: str) -> str:
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        raise HTTPException(400, f"路径不存在: {resolved}")
    if not (resolved / ".git").exists():
        raise HTTPException(400, f"不是 Git 仓库: {resolved}")
    return str(resolved)


def _enrich_git_repo(repo: dict) -> dict:
    out = dict(repo)
    path = out.get("path") or ""
    out["missing"] = False
    out["is_git"] = False
    if not path:
        out["missing"] = True
        return out
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        out["missing"] = True
        return out
    if (resolved / ".git").exists():
        out["is_git"] = True
    return out


def _git_repos_from_config(cfg: dict, project: dict) -> list[dict]:
    repos = cfg.get("git_repos")
    if not isinstance(repos, list):
        repos = []
    if repos:
        return repos

    git_raw = (cfg.get("git_path") or project.get("path") or "").strip()
    if not git_raw:
        return []

    try:
        p = _validate_git_dir(git_raw)
        return [{
            "id": _stable_repo_id(p),
            "path": p,
            "name": _repo_name_from_path(p),
        }]
    except HTTPException:
        return [{
            "id": _stable_repo_id(git_raw),
            "path": git_raw,
            "name": _repo_name_from_path(git_raw),
        }]


def list_git_repos(project_id: str) -> list[dict]:
    project = _get_project(project_id)
    cfg = project.get("config", DEFAULT_CONFIG)
    return [_enrich_git_repo(r) for r in _git_repos_from_config(cfg, project)]


def add_git_repo(project_id: str, path: str, name: str = "", init: bool = False) -> dict:
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        raise HTTPException(400, f"路径不存在: {resolved}")
    if not (resolved / ".git").exists():
        if not init:
            raise HTTPException(400, f"不是 Git 仓库: {resolved}")
        import git_manager
        git_manager.init_repo(resolved)
    projects = _load_projects()
    for project in projects:
        if project["id"] == project_id:
            cfg = dict(project.get("config", DEFAULT_CONFIG))
            repos = _git_repos_from_config(cfg, project)
            for r in repos:
                if Path(r["path"]).resolve() == Path(resolved):
                    raise HTTPException(400, "该仓库已添加")
            repo = {
                "id": str(uuid.uuid4()),
                "path": str(resolved),
                "name": (name or "").strip() or _repo_name_from_path(str(resolved)),
            }
            repos.append(repo)
            cfg["git_repos"] = repos
            if not cfg.get("git_path"):
                cfg["git_path"] = str(resolved)
            project["config"] = cfg
            project["updated_at"] = datetime.now().isoformat()
            _save_projects(projects)
            return repo
    raise HTTPException(404, "项目不存在")


def remove_git_repo(project_id: str, repo_id: str) -> dict:
    projects = _load_projects()
    for project in projects:
        if project["id"] != project_id:
            continue

        cfg = dict(project.get("config", DEFAULT_CONFIG))
        repos_raw = cfg.get("git_repos")
        if not isinstance(repos_raw, list):
            repos_raw = []

        removed = False

        if repos_raw:
            filtered = [r for r in repos_raw if r.get("id") != repo_id]
            if len(filtered) < len(repos_raw):
                cfg["git_repos"] = filtered
                removed = True
        else:
            git_raw = (cfg.get("git_path") or "").strip()
            if git_raw and _stable_repo_id(git_raw) == repo_id:
                cfg["git_path"] = ""
                removed = True

        if not removed:
            # 配置中已无该 id（路径失效、历史残留 tab 等）— 视为已移除
            return {"ok": True, "already_removed": True}

        if cfg.get("git_path"):
            try:
                git_path_resolved = Path(cfg["git_path"]).resolve()
                still_valid = any(
                    Path(r["path"]).resolve() == git_path_resolved
                    for r in cfg.get("git_repos", [])
                    if r.get("path")
                )
            except OSError:
                still_valid = False
            if not still_valid:
                remaining = cfg.get("git_repos") or []
                cfg["git_path"] = remaining[0]["path"] if remaining else ""

        project["config"] = cfg
        project["updated_at"] = datetime.now().isoformat()
        _save_projects(projects)
        return {"ok": True}

    raise HTTPException(404, "项目不存在")


def get_git_path(project_id: str, repo_id: Optional[str] = None) -> Path:
    project = _get_project(project_id)
    cfg = project.get("config", DEFAULT_CONFIG)
    repos = _git_repos_from_config(cfg, project)

    if repo_id:
        for r in repos:
            if r["id"] == repo_id:
                return Path(_validate_git_dir(r["path"]))
        raise HTTPException(404, "仓库不存在")

    if repos:
        return Path(_validate_git_dir(repos[0]["path"]))

    git_raw = cfg.get("git_path") or project.get("path") or ""
    if not git_raw:
        raise HTTPException(400, "请先添加 Git 仓库")
    return Path(_validate_git_dir(git_raw))


def _validate_folder(path: str) -> str:
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        raise HTTPException(400, f"路径不存在: {resolved}")
    return str(resolved)


def _stable_cursor_folder_id(path: str) -> str:
    raw = (path or "").strip()
    if not raw:
        return str(uuid.uuid4())
    try:
        normalized = str(Path(raw).resolve())
    except OSError:
        normalized = raw
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"devtool-cursor:{normalized}"))


def _enrich_cursor_folder(folder: dict) -> dict:
    out = dict(folder)
    path = out.get("path") or ""
    out["missing"] = False
    if not path:
        out["missing"] = True
        return out
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        out["missing"] = True
    return out


def _cursor_folders_from_config(cfg: dict, project: dict) -> list[dict]:
    folders = cfg.get("cursor_folders")
    if not isinstance(folders, list):
        folders = []
    if folders:
        return folders

    cwd_raw = (cfg.get("default_cwd") or project.get("path") or "").strip()
    if not cwd_raw:
        return []

    try:
        p = _validate_folder(cwd_raw)
        return [{
            "id": _stable_cursor_folder_id(p),
            "path": p,
            "name": _repo_name_from_path(p),
        }]
    except HTTPException:
        return [{
            "id": _stable_cursor_folder_id(cwd_raw),
            "path": cwd_raw,
            "name": _repo_name_from_path(cwd_raw),
        }]


def list_cursor_folders(project_id: str) -> list[dict]:
    project = _get_project(project_id)
    cfg = project.get("config", DEFAULT_CONFIG)
    return [_enrich_cursor_folder(f) for f in _cursor_folders_from_config(cfg, project)]


def add_cursor_folder(project_id: str, path: str, name: str = "") -> dict:
    resolved = Path(path).resolve()
    if not resolved.is_dir():
        raise HTTPException(400, f"路径不存在: {resolved}")
    projects = _load_projects()
    for project in projects:
        if project["id"] == project_id:
            cfg = dict(project.get("config", DEFAULT_CONFIG))
            folders = _cursor_folders_from_config(cfg, project)
            for f in folders:
                if Path(f["path"]).resolve() == Path(resolved):
                    raise HTTPException(400, "该文件夹已添加")
            folder = {
                "id": str(uuid.uuid4()),
                "path": str(resolved),
                "name": (name or "").strip() or _repo_name_from_path(str(resolved)),
            }
            folders.append(folder)
            cfg["cursor_folders"] = folders
            project["config"] = cfg
            project["updated_at"] = datetime.now().isoformat()
            _save_projects(projects)
            return folder
    raise HTTPException(404, "项目不存在")


def remove_cursor_folder(project_id: str, folder_id: str) -> dict:
    projects = _load_projects()
    for project in projects:
        if project["id"] != project_id:
            continue

        cfg = dict(project.get("config", DEFAULT_CONFIG))
        folders_raw = cfg.get("cursor_folders")
        if not isinstance(folders_raw, list):
            folders_raw = []

        removed = False

        if folders_raw:
            filtered = [f for f in folders_raw if f.get("id") != folder_id]
            if len(filtered) < len(folders_raw):
                cfg["cursor_folders"] = filtered
                removed = True
        else:
            cwd_raw = (cfg.get("default_cwd") or project.get("path") or "").strip()
            if cwd_raw and _stable_cursor_folder_id(cwd_raw) == folder_id:
                if cfg.get("default_cwd"):
                    cfg["default_cwd"] = ""
                removed = True

        if not removed:
            return {"ok": True, "already_removed": True}

        project["config"] = cfg
        project["updated_at"] = datetime.now().isoformat()
        _save_projects(projects)
        return {"ok": True}

    raise HTTPException(404, "项目不存在")


def ensure_project_workspace(project_id: str) -> str:
    """Ensure project has a usable workspace; auto-create managed folder when unset."""
    project = _get_project(project_id)
    cfg = project.get("config", DEFAULT_CONFIG)
    cwd_raw = (cfg.get("default_cwd") or project.get("path") or "").strip()

    if cwd_raw:
        try:
            resolved = Path(cwd_raw).resolve()
            if resolved.is_dir():
                return str(resolved)
        except OSError:
            pass

    workspace = data_layout.project_dir(project_id) / "workspace"
    workspace.mkdir(parents=True, exist_ok=True)
    workspace_str = str(workspace.resolve())

    projects = _load_projects()
    for item in projects:
        if item["id"] != project_id:
            continue
        merged = dict(item.get("config", DEFAULT_CONFIG))
        if merged.get("default_cwd") != workspace_str:
            merged["default_cwd"] = workspace_str
            item["config"] = merged
            item["updated_at"] = datetime.now().isoformat()
            _save_projects(projects)
        break

    return workspace_str


def get_default_cwd(project_id: str) -> str:
    return ensure_project_workspace(project_id)


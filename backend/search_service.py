"""Global search across notes, projects, knowledge, and navigation."""

import json
from pathlib import Path
from typing import Any

from request_scope import get_user_data_dir

import data_layout

_NAV_PAGES = [
    {"id": "page:dashboard", "type": "page", "page": "dashboard", "title": "概览"},
    {"id": "page:boards", "type": "page", "page": "boards", "title": "看板"},
    {"id": "page:notes", "type": "page", "page": "notes", "title": "笔记"},
    {"id": "page:files", "type": "page", "page": "files", "title": "文件"},
    {"id": "page:code", "type": "page", "page": "code", "title": "Code"},
    {"id": "page:vscode", "type": "page", "page": "vscode", "title": "VS Code"},
    {"id": "page:repos", "type": "page", "page": "repos", "title": "代码仓库"},
    {"id": "page:chatgpt", "type": "page", "page": "chatgpt", "title": "ChatGPT"},
    {"id": "page:dbmgr", "type": "page", "page": "dbmgr", "title": "数据库管理"},
    {"id": "page:netassist", "type": "page", "page": "netassist", "title": "网络助手"},
    {"id": "page:everything", "type": "page", "page": "everything", "title": "Everything"},
    {"id": "page:computer", "type": "page", "page": "computer", "title": "此电脑"},
    {"id": "page:taskmgr", "type": "page", "page": "taskmgr", "title": "任务管理器"},
    {"id": "page:apps", "type": "page", "page": "apps", "title": "启动软件"},
    {"id": "page:terminal", "type": "page", "page": "terminal", "title": "终端"},
    {"id": "page:knowledge", "type": "page", "page": "knowledge", "title": "知识库"},
    {"id": "page:vault", "type": "page", "page": "vault", "title": "密码库"},
    {"id": "page:gallery", "type": "page", "page": "gallery", "title": "图库"},
]


def _match(q: str, text: str) -> bool:
    return q.lower() in (text or "").lower()


def _load_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return default


def global_search(query: str, limit: int = 30) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not q:
        return []
    limit = max(1, min(limit, 50))
    results: list[dict[str, Any]] = []
    user_dir = get_user_data_dir()

    for nav in _NAV_PAGES:
        if _match(q, nav["title"]):
            results.append({
                "id": nav["id"],
                "type": "page",
                "title": nav["title"],
                "subtitle": "跳转页面",
                "page": nav["page"],
            })

    import project_manager

    projects = project_manager._load_projects()  # noqa: SLF001
    if isinstance(projects, list):
        for p in projects:
            name = p.get("name") or ""
            path = p.get("path") or ""
            if _match(q, name) or _match(q, path):
                results.append({
                    "id": f"project:{p.get('id')}",
                    "type": "project",
                    "title": name or "未命名项目",
                    "subtitle": path,
                    "project_id": p.get("id"),
                })

    for n in data_layout.iter_all_project_notes():
        title = n.get("title") or ""
        content = (n.get("content") or "")[:200]
        if _match(q, title) or _match(q, content):
            results.append({
                "id": f"note:{n.get('id')}",
                "type": "note",
                "title": title or "无标题笔记",
                "subtitle": content[:80],
                "note_id": n.get("id"),
                "project_id": n.get("project_id"),
            })

    import knowledge_manager

    knowledge_cfg = knowledge_manager._load()  # noqa: SLF001
    for base in knowledge_cfg.get("bases") or []:
        base_name = base.get("name") or ""
        base_path = Path(base.get("path") or "")
        if _match(q, base_name):
            results.append({
                "id": f"kbase:{base.get('id')}",
                "type": "knowledge_base",
                "title": base_name,
                "subtitle": str(base_path),
                "base_id": base.get("id"),
            })
        if base_path.is_dir():
            for md in base_path.rglob("*.md"):
                if len(results) >= limit * 2:
                    break
                try:
                    rel = md.relative_to(base_path).as_posix()
                except ValueError:
                    rel = md.name
                text_sample = ""
                try:
                    text_sample = md.read_text(encoding="utf-8", errors="replace")[:300]
                except OSError:
                    pass
                if _match(q, rel) or _match(q, text_sample):
                    results.append({
                        "id": f"kfile:{base.get('id')}:{rel}",
                        "type": "knowledge_file",
                        "title": rel,
                        "subtitle": base_name,
                        "base_id": base.get("id"),
                        "path": str(md),
                    })

    return results[:limit]

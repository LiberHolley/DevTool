"""DevTool - Local development assistant backend."""

import base64
import json
import os
import subprocess
import uuid
import asyncio
from datetime import datetime
from pathlib import Path
from typing import Any, Optional, Union

from fastapi import FastAPI, HTTPException, Header, Request, WebSocket, WebSocketDisconnect, Query, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import iterate_in_threadpool

import git_manager
import project_manager
import app_manager
import board_manager
import app_config
import cursor_util
import cursor_agent
import chatgpt_agent
import knowledge_manager
import user_guide
import file_manager
import file_preview
import icon_util
import system_stats
import task_manager
import dbmanager
import system_tools
import vault_manager
import gallery_manager
import user_manager
import ui_state
import netassist_manager
import everything_search
import vscode_server
import vscode_theme
import request_scope
import lan_access
import backup_manager
import search_service
import data_layout
import write_guard
import locale_utils
import central_client
from central_client import CentralServerError
from data_paths import DATA_DIR
import presence_heartbeat
from terminal_cwd import apply_cd_prefix
from shell_exec import run_shell_command, describe_shell
from terminal_pty import (
    PtySession,
    backend_status,
    decode_input_payload,
    encode_input_text,
    pump_pty_output,
)
from server_util import ensure_port_for_devtool, stop_previous_devtool_on_port

APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent
PORT = 55555
# 历史用过的端口，启动时一并清理旧实例
LEGACY_PORTS = [29173, 8765]
FRONTEND_DIR = ROOT_DIR / "frontend"


def _is_public_api(path: str, method: str) -> bool:
    if lan_access.is_lan_public_api(path, method):
        return True
    if path == "/api/health":
        return True
    if path == "/api/locale/detect" and method == "GET":
        return True
    if path == "/api/app-config" and method == "GET":
        return True
    if path == "/api/users" and method in ("GET", "POST"):
        return True
    if path == "/api/users/login" and method == "POST":
        return True
    if path == "/api/users/import" and method == "POST":
        return True
    if path.startswith("/api/central/") and method in ("GET", "POST"):
        return True
    return False


def _is_password_setup_api(path: str, method: str) -> bool:
    return method == "PUT" and path.startswith("/api/users/") and path.endswith("/password")


def _is_session_only_api(path: str, method: str) -> bool:
    if path == "/api/health":
        return True
    if path == "/api/users/me" and method == "GET":
        return True
    if path == "/api/users/logout" and method == "POST":
        return True
    if _is_password_setup_api(path, method):
        return True
    return False


user_manager.init(DATA_DIR)
user_manager.migrate_legacy_data()
cursor_agent.init(DATA_DIR)
chatgpt_agent.init(DATA_DIR)

app = FastAPI(title=app_config.get_app_name(), description="本地开发助手")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_USER_SESSION_HEADER = "x-devtool-session"


def _session_token_from_request(request: Request) -> Optional[str]:
    token = request.headers.get("X-DevTool-Session") or request.headers.get(_USER_SESSION_HEADER)
    if not token and request.method == "GET":
        # <img src> 等无法自定义 Header，允许 GET 通过 query 携带会话（仅本机使用）
        token = request.query_params.get("session")
    return token


@app.middleware("http")
async def auth_and_user_scope(request: Request, call_next):
    path = request.url.path
    client_host = request.client.host if request.client else ""
    lan_token = request.headers.get("X-DevTool-Lan-Token")

    if path.startswith("/api/"):
        lan_ok, lan_reason = lan_access.check_client(
            client_host, lan_token, path, request.method,
        )
        if not lan_ok:
            code = "lan_pin_required" if lan_reason == "need_lan_pin" else "lan_denied"
            detail = "需要局域网 PIN" if lan_reason == "need_lan_pin" else (lan_reason or "局域网访问被拒绝")
            return JSONResponse(status_code=403, content={"detail": detail, "code": code})

    token = _session_token_from_request(request)

    if path.startswith("/api/"):
        if not _is_public_api(path, request.method):
            user_id = user_manager.validate_session_token(token)
            if not user_id:
                return JSONResponse(status_code=401, content={"detail": "请先登录账号"})
            if user_manager.user_must_set_password(user_id) and not _is_session_only_api(path, request.method):
                return JSONResponse(status_code=403, content={"detail": "请先设置登录密码"})
            user_dir = user_manager.get_user_data_dir_by_id(user_id)
            request_scope.bind_user(user_id, user_dir)
            if not _is_password_setup_api(path, request.method):
                project_manager.ensure_user_ready()

    try:
        response = await call_next(request)
    finally:
        request_scope.clear_user()

    return response


# --- Models ---

class CommandRequest(BaseModel):
    command: str
    cwd: Optional[str] = None
    timeout: int = Field(default=30, ge=1, le=300)


class NoteCreate(BaseModel):
    title: str = ""
    content: str = ""
    tags: list[str] = []
    project_id: Optional[str] = None
    expected_revision: Optional[int] = None


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[list[str]] = None
    expected_revision: Optional[int] = None


RevisionField = Optional[Union[int, str]]


class BoardCreate(BaseModel):
    title: str = "新看板"
    project_id: Optional[str] = None
    expected_revision: RevisionField = None


class BoardRename(BaseModel):
    title: str
    expected_revision: RevisionField = None


class BoardDelete(BaseModel):
    password: str = ""
    expected_revision: RevisionField = None


class BoardColumnsUpdate(BaseModel):
    columns: list[dict[str, Any]] = Field(default_factory=list)
    expected_revision: RevisionField = None
    removed_column_actions: list[dict[str, Any]] = Field(default_factory=list)


class BoardCardCreate(BaseModel):
    title: str = ""
    column_id: str = ""
    priority: str = "1"
    assignee: str = ""
    details: str = ""
    due_at: Optional[str] = None
    expected_revision: RevisionField = None


class BoardCardUpdate(BaseModel):
    title: Optional[str] = None
    column_id: Optional[str] = None
    priority: Optional[str] = None
    assignee: Optional[str] = None
    details: Optional[str] = None
    due_at: Optional[str] = None
    clear_due_at: bool = False
    expected_revision: RevisionField = None


class BoardCardReorderItem(BaseModel):
    id: str
    column_id: str
    order: int


class BoardCardReorder(BaseModel):
    items: list[BoardCardReorderItem] = Field(default_factory=list)
    expected_revision: RevisionField = None


class ProjectCreate(BaseModel):
    name: str
    description: str = ""
    tags: list[str] = []
    path: str = ""
    color: Optional[str] = None
    config: Optional[dict] = None


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    path: Optional[str] = None
    description: Optional[str] = None
    tags: Optional[list[str]] = None
    color: Optional[str] = None
    config: Optional[dict] = None


class RepoCheckout(BaseModel):
    branch: str


class RepoPaths(BaseModel):
    paths: list[str] = []


class FileTextBody(BaseModel):
    path: str
    content: str = ""


class FilePathBody(BaseModel):
    path: str


class FilePathsBody(BaseModel):
    paths: list[str] = Field(default_factory=list)


class CursorOpenBody(BaseModel):
    path: str = ""


class CursorApiKeyBody(BaseModel):
    api_key: str


class CursorChatBody(BaseModel):
    message: str
    cwd: Optional[str] = None
    file_path: Optional[str] = None
    project_id: Optional[str] = None
    new_session: bool = False
    mode: Optional[str] = None
    model: Optional[str] = None


class CursorChatAttachmentBody(BaseModel):
    filename: str
    content_base64: str
    cwd: Optional[str] = None


class CursorContextUsageBody(BaseModel):
    cwd: Optional[str] = None
    file_path: Optional[str] = None
    project_id: Optional[str] = None
    mode: Optional[str] = None
    model: Optional[str] = None
    pending_message: Optional[str] = None
    history: Optional[list[dict]] = None


class CursorPreferencesBody(BaseModel):
    model: Optional[str] = None
    mode: Optional[str] = None


class CursorProxyBody(BaseModel):
    enabled: Optional[bool] = None
    host: Optional[str] = None
    port: Optional[int] = None
    gpt_only: Optional[bool] = None


class CursorSessionClearBody(BaseModel):
    cwd: Optional[str] = None
    file_path: Optional[str] = None
    project_id: Optional[str] = None


class ChatGptApiKeyBody(BaseModel):
    api_key: str


class ChatGptChatBody(BaseModel):
    message: str
    history: list[dict[str, Any]] = Field(default_factory=list)
    model: Optional[str] = None
    new_session: bool = False


class KnowledgeBaseCreate(BaseModel):
    name: str


class KnowledgeBaseUpdate(BaseModel):
    name: Optional[str] = None


class KnowledgeImportBody(BaseModel):
    name: str
    path: str


class KnowledgeDeleteBody(BaseModel):
    password: str = ""


class VscodeAppearanceBody(BaseModel):
    theme: Optional[str] = None
    wallpaper: Optional[bool] = None
    surfaceOpacity: Optional[int] = None
    fontSize: Optional[int] = None
    fontFamily: Optional[str] = None
    colors: Optional[dict[str, str]] = None


class FileCreateBody(BaseModel):
    path: str
    content: str = ""


class FileContentReplaceBody(BaseModel):
    path: str
    query: str
    replacement: str = ""
    case_sensitive: bool = False
    whole_word: bool = False
    regex: bool = False
    preserve_case: bool = False
    include: Optional[str] = None
    exclude: Optional[str] = None


class RepoCommit(BaseModel):
    message: str


class GitRepoCreate(BaseModel):
    path: str
    name: str = ""
    init: bool = False


class CursorFolderCreate(BaseModel):
    path: str
    name: str = ""


class AppCreate(BaseModel):
    name: str
    path: str
    source: str = "manual"


class AppLaunchPath(BaseModel):
    path: str


class AppLaunchUrl(BaseModel):
    url: str


class AppLaunchScript(BaseModel):
    path: str
    kind: str  # ps1 | bat
    cwd: Optional[str] = None
    args: Optional[str] = None
    close_previous: bool = False


class AppsReorder(BaseModel):
    app_ids: list[str]


class AppPickRequest(BaseModel):
    kind: str = "exe"  # exe | folder | file


class VaultSetup(BaseModel):
    master_password: str


class VaultUnlock(BaseModel):
    master_password: str


class VaultField(BaseModel):
    id: Optional[str] = None
    label: str = "字段"
    value: str = ""


class VaultEntryCreate(BaseModel):
    name: str = ""
    platform: str = ""  # 兼容旧字段
    notes: str = ""
    fields: list[VaultField] = []


class VaultEntryUpdate(BaseModel):
    name: Optional[str] = None
    notes: Optional[str] = None
    fields: Optional[list[VaultField]] = None


class VaultChangeMaster(BaseModel):
    old_password: str
    new_password: str


class VaultReorderEntries(BaseModel):
    entry_ids: list[str] = Field(min_length=1)


class UserCreate(BaseModel):
    name: str
    password: str


class CentralRegisterRequest(BaseModel):
    name: str
    email: str
    password: str


class CentralRegisterConfirm(BaseModel):
    name: str
    email: str
    password: str
    code: str


class UserUpdate(BaseModel):
    name: str


class UserLocaleUpdate(BaseModel):
    locale: str


class UserAvatarBody(BaseModel):
    image_base64: str


class UserLogin(BaseModel):
    user_id: str = ""
    user_name: str = ""
    password: str = ""
    revoke_token: Optional[str] = None
    revoke_other_sessions: bool = False


class UserPassword(BaseModel):
    password: str = ""


class UserPasswordChange(BaseModel):
    old_password: str = ""
    new_password: str


class UserImport(BaseModel):
    config: dict
    password: str
    replace_existing: bool = False


class UserImportCurrent(BaseModel):
    config: dict
    password: str


class UserExport(BaseModel):
    password: str = ""
    user_id: Optional[str] = None
    project_ids: Optional[list[str]] = None
    include_vault: bool = False
    include_global: bool = True


class AccountDeletionRequest(BaseModel):
    password: str = ""
    vault_password: str = ""
    gallery_password: str = ""


class VaultVerifyPassword(BaseModel):
    master_password: str = ""


class GallerySetup(BaseModel):
    master_password: str


class GalleryUnlock(BaseModel):
    master_password: str


class GalleryChangeMaster(BaseModel):
    old_password: str
    new_password: str


class GalleryAlbumCreate(BaseModel):
    name: str = ""
    root_path: str


class GalleryAlbumUpdate(BaseModel):
    name: Optional[str] = None
    root_path: Optional[str] = None


class LanUnlock(BaseModel):
    pin: str = ""


class LanConfigUpdate(BaseModel):
    allowed_ips: Optional[list[str]] = None
    new_pin: Optional[str] = None


class BackupConfigUpdate(BaseModel):
    enabled: Optional[bool] = None
    destination: Optional[str] = None
    interval_hours: Optional[int] = None
    keep_count: Optional[int] = None


class ChatExportBody(BaseModel):
    title: str = "对话"
    messages: list[dict[str, Any]] = Field(default_factory=list)


# --- Notes storage ---

def _require_project_id(project_id: Optional[str]) -> str:
    pid = (project_id or "").strip() or data_layout.get_active_project_id()
    if not pid:
        raise HTTPException(400, "请先选择项目")
    return pid


def _load_notes(project_id: str) -> list[dict]:
    return data_layout.load_project_notes(project_id)


def _save_notes(project_id: str, notes: list[dict]) -> None:
    data_layout.save_project_notes(project_id, notes)


# --- API Routes ---

@app.get("/api/locale/detect")
def detect_locale(request: Request):
    locale, source = locale_utils.detect_locale_from_request(request)
    return {"locale": locale, "source": source}


@app.get("/api/health")
def health(request: Request):
    token = _session_token_from_request(request)
    user_id = user_manager.validate_session_token(token)
    active = user_manager.get_public_user_by_id(user_id) if user_id else None
    client_host = request.client.host if request.client else ""
    lan_on = lan_access.is_lan_mode()
    loopback = lan_access.is_loopback(client_host)
    return {
        "status": "ok",
        "version": app_config.get_version(),
        "app_name": app_config.get_app_name(),
        "features": ["git_repos", "vault", "gallery", "users", "user_export", "session_auth", "cursor_sdk_chat", "chatgpt", "knowledge", "lan_access", "backup", "search", "netassist", "everything", "taskmgr", "dbmgr", "vscode"],
        "active_user": active,
        "requires_login": not user_id,
        "lan": lan_access.get_status(),
        "client": {
            "host": client_host,
            "is_loopback": loopback,
            "is_remote": bool(lan_on and not loopback),
        },
    }


@app.get("/api/lan/status")
def lan_status():
    return lan_access.get_status()


@app.post("/api/lan/unlock")
def lan_unlock(body: LanUnlock):
    return lan_access.verify_pin(body.pin)


@app.put("/api/lan/config")
def lan_config_update(body: LanConfigUpdate):
    return lan_access.update_config(body.allowed_ips, body.new_pin)


@app.post("/api/lan/regenerate-pin")
def lan_regenerate_pin():
    if not lan_access.is_lan_mode():
        raise HTTPException(400, "当前未启用局域网模式")
    pin = lan_access.regenerate_pin()
    return {"ok": True, "pin": pin}


@app.get("/api/backup/config")
def backup_get_config():
    return backup_manager.get_config(DATA_DIR)


@app.put("/api/backup/config")
def backup_put_config(body: BackupConfigUpdate):
    return backup_manager.save_config(DATA_DIR, body.model_dump(exclude_unset=True))


@app.post("/api/backup/run")
def backup_run_now():
    return backup_manager.run_backup(DATA_DIR)


@app.get("/api/search")
def api_global_search(q: str = "", limit: int = 30):
    return {"results": search_service.global_search(q, limit=min(limit, 50))}


@app.get("/api/knowledge/search")
def knowledge_search_api(q: str = "", limit: int = 30):
    return {"results": search_service.global_search(q, limit=min(limit, 50))}


@app.post("/api/chat/export-markdown")
def chat_export_markdown(body: ChatExportBody):
    lines = [f"# {body.title.strip() or '对话'}\n"]
    for msg in body.messages:
        role = (msg.get("role") or "user").strip()
        content = (msg.get("content") or msg.get("text") or "").strip()
        label = "用户" if role == "user" else "助手" if role == "assistant" else role
        lines.append(f"\n## {label}\n\n{content}\n")
    return {"markdown": "\n".join(lines)}


@app.get("/api/app-config")
def get_app_config():
    """项目默认配置（app_config.json），供关于页等展示。"""
    return app_config.get_public_about()


@app.get("/api/help/user-guide")
def get_user_guide():
    """客户向使用帮助（docs/user-guide.md）。"""
    return user_guide.get_user_guide()


@app.get("/api/system/stats")
def system_stats_api():
    """本机硬件信息与资源占用（概览页）。"""
    return system_stats.get_system_stats()


@app.get("/api/taskmgr/overview")
def taskmgr_overview():
    return task_manager.get_overview()


@app.get("/api/taskmgr/processes")
def taskmgr_processes(sort: str = Query("cpu")):
    return task_manager.list_processes(sort=sort)


@app.get("/api/taskmgr/performance")
def taskmgr_performance():
    return task_manager.get_performance()


@app.get("/api/taskmgr/services")
def taskmgr_services(limit: int = Query(500, ge=1, le=2000)):
    return task_manager.list_services(limit=limit)


@app.get("/api/taskmgr/startup")
def taskmgr_startup(limit: int = Query(300, ge=1, le=1000)):
    return task_manager.list_startup_items(limit=limit)


@app.get("/api/taskmgr/users")
def taskmgr_users():
    return task_manager.list_users()


@app.post("/api/taskmgr/processes/{pid}/terminate")
def taskmgr_terminate_process(pid: int, force: bool = Query(False)):
    return task_manager.terminate_process(pid, force=force)


class DbConnectionBody(BaseModel):
    name: str = ""
    driver: str = Field(..., alias="type")
    host: str = "127.0.0.1"
    port: Optional[int] = None
    username: str = ""
    password: str = ""
    database: str = ""
    sqlite_path: str = ""

    model_config = {"populate_by_name": True}


class DbConnectionUpdate(BaseModel):
    name: Optional[str] = None
    driver: Optional[str] = Field(None, alias="type")
    host: Optional[str] = None
    port: Optional[int] = None
    username: Optional[str] = None
    password: Optional[str] = None
    database: Optional[str] = None
    sqlite_path: Optional[str] = None

    model_config = {"populate_by_name": True}


class DbQueryBody(BaseModel):
    database: str = ""
    sql: str = ""
    limit: int = 500


class DbBackupBody(BaseModel):
    database: str = ""


class SystemEnvSetBody(BaseModel):
    scope: str = "user"
    name: str
    value: str = ""


class SystemEnvDeleteBody(BaseModel):
    scope: str = "user"
    name: str


SYSTEM_ENV_MUTATION_ENABLED = False


def _assert_system_env_mutation_allowed() -> None:
    if not SYSTEM_ENV_MUTATION_ENABLED:
        raise HTTPException(403, "环境变量修改功能已暂时关闭")


@app.get("/api/system/env")
def system_list_env(scope: str = Query("user")):
    if not SYSTEM_ENV_MUTATION_ENABLED:
        raise HTTPException(403, "环境变量管理功能已暂时关闭")
    try:
        return system_tools.list_env_vars(scope)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/system/env")
def system_set_env(body: SystemEnvSetBody):
    _assert_system_env_mutation_allowed()
    try:
        return system_tools.set_env_var(body.scope, body.name, body.value)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/system/env")
def system_delete_env(body: SystemEnvDeleteBody):
    _assert_system_env_mutation_allowed()
    try:
        return system_tools.delete_env_var(body.scope, body.name)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(400, str(e))


@app.post("/api/system/lan/scan")
def system_lan_scan(
    ping_sweep: bool = Query(True),
    resolve_names: bool = Query(False),
):
    try:
        return system_tools.discover_lan_devices(
            ping_sweep=ping_sweep,
            resolve_names=resolve_names,
        )
    except RuntimeError as e:
        raise HTTPException(500, str(e))


@app.get("/api/dbmgr/drivers")
def dbmgr_drivers():
    return {"drivers": dbmanager.list_drivers()}


@app.get("/api/dbmgr/connections")
def dbmgr_list_connections():
    return {"connections": dbmanager.list_connections()}


@app.post("/api/dbmgr/connections")
def dbmgr_create_connection(body: DbConnectionBody):
    return dbmanager.create_connection(body.model_dump(by_alias=False))


@app.put("/api/dbmgr/connections/{conn_id}")
def dbmgr_update_connection(conn_id: str, body: DbConnectionUpdate):
    data = {k: v for k, v in body.model_dump(by_alias=False).items() if v is not None}
    return dbmanager.update_connection(conn_id, data)


@app.delete("/api/dbmgr/connections/{conn_id}")
def dbmgr_delete_connection(conn_id: str):
    return dbmanager.delete_connection(conn_id)


@app.post("/api/dbmgr/connections/{conn_id}/test")
def dbmgr_test_connection(conn_id: str):
    return dbmanager.test_connection(conn_id)


@app.get("/api/dbmgr/connections/{conn_id}/status")
def dbmgr_connection_status(conn_id: str):
    return dbmanager.connection_status(conn_id)


@app.get("/api/dbmgr/connections/{conn_id}/databases")
def dbmgr_list_databases(conn_id: str):
    return dbmanager.list_databases(conn_id)


@app.get("/api/dbmgr/connections/{conn_id}/tables")
def dbmgr_list_tables(conn_id: str, database: str = Query("")):
    return dbmanager.list_tables(conn_id, database)


@app.post("/api/dbmgr/connections/{conn_id}/query")
def dbmgr_execute_query(conn_id: str, body: DbQueryBody):
    return dbmanager.execute_query(conn_id, body.database, body.sql, body.limit)


@app.get("/api/dbmgr/history")
def dbmgr_query_history(connection_id: Optional[str] = Query(None), limit: int = Query(30, ge=1, le=80)):
    return dbmanager.list_query_history(connection_id, limit)


@app.get("/api/dbmgr/connections/{conn_id}/backups")
def dbmgr_list_backups(conn_id: str):
    return dbmanager.list_backups(conn_id)


@app.post("/api/dbmgr/connections/{conn_id}/backup")
def dbmgr_backup(conn_id: str, body: DbBackupBody):
    return dbmanager.backup_database(conn_id, body.database)


@app.post("/api/dbmgr/connections/{conn_id}/restore")
async def dbmgr_restore(
    conn_id: str,
    database: str = Query(""),
    file: UploadFile = File(...),
):
    return await dbmanager.restore_database(conn_id, database, file)


# --- User accounts ---

@app.get("/api/users")
def get_users(request: Request):
    token = _session_token_from_request(request)
    user_id = user_manager.validate_session_token(token)
    if user_id:
        return user_manager.list_users_for_session(user_id)
    return user_manager.list_users_public()


@app.get("/api/users/me")
def get_session_user():
    session_uid = request_scope.get_user_id()
    return user_manager.get_user_for_session(session_uid)


@app.put("/api/users/me/locale")
def update_my_locale(body: UserLocaleUpdate):
    user_id = request_scope.get_user_id()
    return user_manager.update_user_locale(user_id, body.locale, user_id)


@app.get("/api/users/{user_id}/avatar")
async def get_user_avatar(user_id: str):
    path = await user_manager.ensure_user_avatar_cached(user_id)
    if not path:
        raise HTTPException(404, "无头像")
    return FileResponse(path, media_type="image/png")


@app.put("/api/users/me/avatar")
async def set_my_avatar(body: UserAvatarBody):
    session_uid = request_scope.get_user_id()
    try:
        raw = base64.b64decode(body.image_base64, validate=True)
    except (ValueError, TypeError):
        raise HTTPException(400, "无效的图片数据")
    return await user_manager.set_user_avatar(session_uid, raw)


@app.delete("/api/users/me/avatar")
async def delete_my_avatar():
    session_uid = request_scope.get_user_id()
    return await user_manager.delete_user_avatar(session_uid)


_BG_MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


@app.get("/api/users/me/backgrounds")
def list_my_backgrounds():
    session_uid = request_scope.get_user_id()
    return user_manager.list_user_backgrounds(session_uid)


@app.post("/api/users/me/backgrounds")
def upload_my_background(body: UserAvatarBody):
    session_uid = request_scope.get_user_id()
    try:
        raw = base64.b64decode(body.image_base64, validate=True)
    except (ValueError, TypeError):
        raise HTTPException(400, "无效的图片数据")
    return user_manager.upload_user_background(session_uid, raw)


@app.get("/api/users/me/backgrounds/{filename}")
def get_my_background(filename: str):
    session_uid = request_scope.get_user_id()
    path = user_manager.get_user_background_path(session_uid, filename)
    if not path:
        raise HTTPException(404, "背景图不存在")
    suffix = path.suffix.lower()
    media_type = _BG_MEDIA_TYPES.get(suffix, "application/octet-stream")
    return FileResponse(path, media_type=media_type)


@app.delete("/api/users/me/backgrounds/{filename}")
def delete_my_background(filename: str):
    session_uid = request_scope.get_user_id()
    return user_manager.delete_user_background(session_uid, filename)


@app.post("/api/users")
def create_user(body: UserCreate, request: Request):
    raise HTTPException(400, "请使用邮箱注册账户")


@app.get("/api/central/status")
async def central_status():
    return await central_client.get_status()


@app.get("/api/central/nickname/check")
async def central_nickname_check(name: str = ""):
    name = (name or "").strip()
    if not name:
        raise HTTPException(400, "请输入昵称")
    user_manager.check_online_nickname_for_register(name)
    try:
        await central_client.check_nickname(name)
    except CentralServerError as exc:
        central_client.raise_http(exc)
    return {"available": True}


@app.get("/api/central/email/check")
async def central_email_check(email: str = ""):
    email = (email or "").strip()
    if not email:
        raise HTTPException(400, "请输入邮箱")
    try:
        await central_client.check_email(email)
    except CentralServerError as exc:
        central_client.raise_http(exc)
    await user_manager.reconcile_stale_online_bindings(email)
    return {"available": True}


@app.post("/api/central/register/request")
async def central_register_request(body: CentralRegisterRequest):
    try:
        await central_client.check_email(body.email)
    except CentralServerError as exc:
        central_client.raise_http(exc)
    await user_manager.reconcile_stale_online_bindings(body.email)
    try:
        return await central_client.register_request(body.email, body.name, body.password)
    except CentralServerError as exc:
        central_client.raise_http(exc)


@app.post("/api/central/register/confirm")
async def central_register_confirm(body: CentralRegisterConfirm, request: Request):
    try:
        central_res = await central_client.register_confirm(body.email, body.code)
    except CentralServerError as exc:
        central_client.raise_http(exc)

    central_user = central_res.get("user") or {}
    central_id = central_user.get("id")
    if not central_id:
        raise HTTPException(502, "中心服务器未返回用户 ID")

    await user_manager.reconcile_stale_online_bindings(
        body.email,
        central_user_id=central_id,
    )

    locale, _ = locale_utils.detect_locale_from_request(request)
    result = user_manager.create_online_user(
        body.name,
        body.password,
        email=body.email,
        central_user_id=central_id,
        default_locale=locale,
    )
    try:
        await presence_heartbeat.send_heartbeats_for_data_dir(DATA_DIR)
    except Exception:
        pass
    return result


@app.get("/api/central/notifications")
async def central_notifications():
    try:
        return await central_client.get_notifications()
    except CentralServerError:
        return {"update": {}, "announcements": []}


@app.get("/api/central/presence/me")
async def central_presence_me(request: Request):
    token = _session_token_from_request(request)
    session_uid = user_manager.validate_session_token(token)
    user = user_manager.require_online_user(session_uid)
    try:
        return await central_client.get_presence_for_user(
            user_id=user.get("central_user_id") or "",
            email=user.get("email") or "",
        )
    except CentralServerError:
        return {
            "presence_status": "offline",
            "usage_time_text": "—",
            "reachable": False,
        }


class FeedbackSubmitBody(BaseModel):
    message: str = ""


def _feedback_sender_id(user: dict) -> str:
    return (user.get("central_user_id") or user.get("id") or "").strip()


@app.get("/api/feedback/status")
async def feedback_status(request: Request):
    token = _session_token_from_request(request)
    session_uid = user_manager.validate_session_token(token)
    user = user_manager.get_public_user_by_id(session_uid)
    if not user:
        raise HTTPException(404, "账号不存在")
    sender_id = _feedback_sender_id(user)
    try:
        return await central_client.get_feedback_status(sender_id)
    except CentralServerError:
        return {"daily_limit": 0, "remaining": 0, "unavailable": True}


@app.post("/api/feedback")
async def feedback_send(body: FeedbackSubmitBody, request: Request):
    token = _session_token_from_request(request)
    session_uid = user_manager.validate_session_token(token)
    user = user_manager.get_public_user_by_id(session_uid)
    if not user:
        raise HTTPException(404, "账号不存在")
    message = (body.message or "").strip()
    if not message:
        raise HTTPException(400, "反馈内容不能为空")
    sender_id = _feedback_sender_id(user)
    try:
        return await central_client.send_feedback(
            sender_id=sender_id,
            sender_name=user.get("name") or "",
            sender_email=user.get("email") or "",
            message=message,
        )
    except CentralServerError as exc:
        central_client.raise_http(exc)


@app.post("/api/users/login")
async def login_user(body: UserLogin, request: Request):
    locale, _ = locale_utils.detect_locale_from_request(request)
    result = await user_manager.login_user(
        body.user_id,
        body.password,
        revoke_token=body.revoke_token,
        revoke_others=body.revoke_other_sessions,
        user_name=body.user_name,
        default_locale=locale,
    )
    try:
        await presence_heartbeat.send_heartbeats_for_data_dir(DATA_DIR)
    except Exception:
        pass
    return result


@app.post("/api/users/logout")
def logout_user(request: Request):
    token = _session_token_from_request(request)
    user_manager.logout_user(token)
    return {"ok": True}


@app.post("/api/users/export")
def export_user_config(body: UserExport):
    session_uid = request_scope.get_user_id()
    user_id = body.user_id or session_uid
    return user_manager.export_user_config(
        user_id,
        body.password,
        session_uid,
        project_ids=body.project_ids,
        include_vault=body.include_vault,
        include_global=body.include_global,
    )


@app.post("/api/users/import")
def import_user_config(body: UserImport, request: Request):
    token = _session_token_from_request(request)
    session_uid = user_manager.validate_session_token(token)
    return user_manager.import_user_config(
        body.config,
        body.password,
        replace_existing=body.replace_existing,
        session_user_id=session_uid,
    )


@app.post("/api/users/import-current")
def import_user_config_current(body: UserImportCurrent):
    session_uid = request_scope.get_user_id()
    return user_manager.import_config_into_current(session_uid, body.config, body.password)


@app.get("/api/presence")
def get_online_presence(request: Request):
    token = _session_token_from_request(request)
    request_scope.get_user_id()
    return user_manager.list_online_presence(token)


@app.get("/api/users/me/sessions")
def list_my_sessions(request: Request):
    token = _session_token_from_request(request)
    user_id = request_scope.get_user_id()
    return {"sessions": user_manager.list_user_sessions(user_id, token)}


@app.post("/api/users/me/sessions/revoke-others")
def revoke_my_other_sessions(request: Request):
    token = _session_token_from_request(request)
    user_id = request_scope.get_user_id()
    removed = user_manager.revoke_other_sessions(user_id, token)
    return {"ok": True, "removed": removed}


@app.post("/api/users/me/verify-password")
def verify_my_password(body: UserPassword):
    session_uid = request_scope.get_user_id()
    user_manager.verify_session_user_password(session_uid, body.password)
    return {"ok": True}


@app.post("/api/users/me/delete-account")
async def delete_my_account(body: AccountDeletionRequest):
    session_uid = request_scope.get_user_id()
    return await user_manager.delete_my_account(
        session_uid,
        body.password,
        body.vault_password,
        body.gallery_password,
    )


@app.post("/api/users/me/schedule-deletion")
async def schedule_my_account_deletion(body: AccountDeletionRequest):
    """已废弃，请使用 delete-account。"""
    raise HTTPException(400, "账号注销已改为立即执行，请更新客户端")


@app.post("/api/users/me/cancel-deletion")
def cancel_my_account_deletion():
    session_uid = request_scope.get_user_id()
    user = user_manager.cancel_account_deletion(session_uid)
    return {"ok": True, "user": user}


@app.put("/api/users/{user_id}")
async def update_user(user_id: str, body: UserUpdate):
    session_uid = request_scope.get_user_id()
    return await user_manager.update_user(user_id, body.name, session_uid)


@app.put("/api/users/{user_id}/password")
def change_user_password(user_id: str, body: UserPasswordChange):
    session_uid = request_scope.get_user_id()
    return user_manager.change_user_password(
        user_id, body.old_password, body.new_password, session_uid,
    )


@app.delete("/api/users/{user_id}")
def remove_user(user_id: str, password: str = ""):
    session_uid = request_scope.get_user_id()
    return user_manager.delete_user(user_id, password, session_uid)


@app.post("/api/pick")
def pick_system_path(body: AppPickRequest):
    if body.kind not in ("exe", "folder", "file"):
        raise HTTPException(400, "kind 必须是 exe、folder 或 file")
    return app_manager.pick_path_dialog(body.kind)


@app.post("/api/exec")
def exec_command(req: CommandRequest):
    cwd = req.cwd or str(Path.home())
    if not os.path.isdir(cwd):
        raise HTTPException(400, f"工作目录不存在: {cwd}")

    effective_cwd, run_command, cd_error = apply_cd_prefix(req.command, cwd)
    if cd_error:
        return {
            "stdout": "",
            "stderr": cd_error,
            "exit_code": 1,
            "cwd": effective_cwd,
        }

    if not run_command:
        return {
            "stdout": "",
            "stderr": "",
            "exit_code": 0,
            "cwd": effective_cwd,
        }

    if not os.path.isdir(effective_cwd):
        raise HTTPException(400, f"工作目录不存在: {effective_cwd}")

    try:
        outcome = run_shell_command(run_command, effective_cwd, req.timeout)
        return {
            "stdout": outcome["stdout"],
            "stderr": outcome["stderr"],
            "exit_code": outcome["exit_code"],
            "cwd": effective_cwd,
            "shell": outcome.get("shell"),
        }
    except subprocess.TimeoutExpired:
        raise HTTPException(408, f"命令超时 ({req.timeout}s)")
    except Exception as e:
        raise HTTPException(500, str(e))


@app.get("/api/terminal/status")
def terminal_status():
    return backend_status()


@app.websocket("/api/terminal/ws")
async def terminal_websocket(
    websocket: WebSocket,
    session: Optional[str] = Query(None),
    lan: Optional[str] = Query(None),
):
    client_host = websocket.client.host if websocket.client else ""
    lan_token = lan or websocket.headers.get("X-DevTool-Lan-Token")
    lan_ok, lan_reason = lan_access.check_client(
        client_host, lan_token, "/api/terminal/ws", "GET",
    )
    if not lan_ok:
        await websocket.close(code=4403, reason=lan_reason or "LAN denied")
        return

    token = session or websocket.headers.get("X-DevTool-Session") or websocket.headers.get(
        _USER_SESSION_HEADER
    )
    user_id = user_manager.validate_session_token(token)
    if not user_id:
        await websocket.close(code=4401, reason="Unauthorized")
        return
    if user_manager.user_must_set_password(user_id):
        await websocket.close(code=4403, reason="Password required")
        return

    user_dir = user_manager.get_user_data_dir_by_id(user_id)
    request_scope.bind_user(user_id, user_dir)
    project_manager.ensure_user_ready()

    pty: Optional[PtySession] = None
    pump_task: Optional[asyncio.Task] = None

    async def send_json(payload: dict[str, Any]) -> None:
        await websocket.send_json(payload)

    async def send_bytes(data: bytes) -> None:
        if data:
            await websocket.send_bytes(data)

    try:
        status = backend_status()
        if not status["available"]:
            await websocket.accept()
            await send_json(
                {
                    "type": "error",
                    "message": "交互式终端不可用。Windows 请运行: pip install pywinpty",
                }
            )
            await websocket.close()
            return

        await websocket.accept()

        while True:
            message = await websocket.receive()

            if message.get("type") == "websocket.disconnect":
                break

            raw_bytes = message.get("bytes")
            if raw_bytes:
                if pty is not None:
                    pty.write(raw_bytes)
                continue

            raw_text = message.get("text")
            if not raw_text:
                continue

            try:
                msg = json.loads(raw_text)
            except json.JSONDecodeError:
                continue

            mtype = msg.get("type")

            if mtype == "init" or mtype == "restart":
                cwd = (msg.get("cwd") or "").strip() or str(Path.home())
                cols = int(msg.get("cols") or 80)
                rows = int(msg.get("rows") or 24)

                if pump_task and not pump_task.done():
                    pump_task.cancel()
                    try:
                        await pump_task
                    except asyncio.CancelledError:
                        pass

                if pty is not None:
                    pty.close()

                try:
                    pty = PtySession(cwd, cols, rows)
                except Exception as exc:
                    await send_json({"type": "error", "message": str(exc)})
                    continue

                await send_json(
                    {
                        "type": "ready",
                        "cwd": pty.cwd,
                        "shell": status.get("shell") or describe_shell(),
                        "cols": pty.cols,
                        "rows": pty.rows,
                    }
                )
                pump_task = asyncio.create_task(
                    pump_pty_output(pty, send_bytes, send_json)
                )
                continue

            if pty is None:
                await send_json({"type": "error", "message": "终端未初始化"})
                continue

            if mtype == "input":
                text = msg.get("text")
                if isinstance(text, str):
                    pty.write(encode_input_text(text))
                else:
                    pty.write(decode_input_payload(msg.get("data") or ""))
                continue

            if mtype == "resize":
                pty.resize(int(msg.get("cols") or pty.cols), int(msg.get("rows") or pty.rows))
                continue

            if mtype == "close":
                break

    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger = __import__("logging").getLogger(__name__)
        logger.exception("Terminal websocket error")
        try:
            await send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass
    finally:
        if pump_task and not pump_task.done():
            pump_task.cancel()
        if pty is not None:
            pty.close()
        request_scope.clear_user()


@app.websocket("/api/netassist/ws")
async def netassist_websocket(
    websocket: WebSocket,
    session: Optional[str] = Query(None),
    lan: Optional[str] = Query(None),
):
    client_host = websocket.client.host if websocket.client else ""
    lan_token = lan or websocket.headers.get("X-DevTool-Lan-Token")
    lan_ok, lan_reason = lan_access.check_client(
        client_host, lan_token, "/api/netassist/ws", "GET",
    )
    if not lan_ok:
        await websocket.close(code=4403, reason=lan_reason or "LAN denied")
        return

    token = session or websocket.headers.get("X-DevTool-Session") or websocket.headers.get(
        _USER_SESSION_HEADER
    )
    user_id = user_manager.validate_session_token(token)
    if not user_id:
        await websocket.close(code=4401, reason="Unauthorized")
        return
    if user_manager.user_must_set_password(user_id):
        await websocket.close(code=4403, reason="Password required")
        return

    user_dir = user_manager.get_user_data_dir_by_id(user_id)
    request_scope.bind_user(user_id, user_dir)

    engine: Optional[netassist_manager.NetAssistSession] = None

    async def send_json(payload: dict[str, Any]) -> None:
        await websocket.send_json(payload)

    try:
        await websocket.accept()
        loop = asyncio.get_running_loop()

        def emit(payload: dict[str, Any]) -> None:
            asyncio.run_coroutine_threadsafe(send_json(payload), loop)

        engine = netassist_manager.NetAssistSession(emit)
        await send_json({"type": "ready"})

        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                break

            raw_text = message.get("text")
            if not raw_text:
                continue

            try:
                msg = json.loads(raw_text)
            except json.JSONDecodeError:
                continue

            mtype = msg.get("type")

            if mtype == "ping":
                await send_json({"type": "pong"})
                continue

            if mtype == "stop":
                await asyncio.to_thread(engine.stop)
                continue

            if mtype == "start":
                try:
                    await asyncio.to_thread(engine.start, msg.get("config") or {})
                except Exception as exc:
                    await send_json({"type": "error", "message": str(exc)})
                continue

            if mtype == "send":
                try:
                    await asyncio.to_thread(
                        engine.send,
                        text=msg.get("text") or "",
                        fmt=msg.get("format") or "ascii",
                        append_newline=bool(msg.get("append_newline")),
                        checksum=msg.get("checksum") or "none",
                        client_id=msg.get("client_id"),
                        recv_fmt=msg.get("recv_format") or msg.get("format") or "ascii",
                    )
                except Exception as exc:
                    await send_json({"type": "error", "message": str(exc)})
                continue

            if mtype == "list_clients":
                clients = await asyncio.to_thread(engine.list_clients)
                await send_json({"type": "clients", "clients": clients})

    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger = __import__("logging").getLogger(__name__)
        logger.exception("NetAssist websocket error")
        try:
            await send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass
    finally:
        if engine is not None:
            engine.stop()
        request_scope.clear_user()


def _resolve_vscode_workspace() -> Optional[str]:
    project = project_manager.get_active_project()
    if not project:
        return None
    return project_manager.ensure_project_workspace(project["id"])


_VSCODE_APPEARANCE_HEADER = "X-DevTool-Vscode-Appearance"


def _apply_vscode_appearance_header(request: Request) -> bool:
    raw = request.headers.get(_VSCODE_APPEARANCE_HEADER)
    if not raw:
        return False
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, TypeError, ValueError):
        return False
    if not isinstance(payload, dict):
        return False
    vscode_theme.sync_appearance(payload)
    return True


@app.get("/api/vscode/status")
def vscode_status(
    request: Request,
    ensure: bool = Query(False, description="未运行时尝试启动 VS Code 服务"),
    auto_start: bool = Query(True, description="进入页面时自动启动"),
):
    if not _apply_vscode_appearance_header(request) and ensure:
        vscode_theme.sync_appearance()
    workspace = _resolve_vscode_workspace()
    return vscode_server.get_status(workspace=workspace, ensure=ensure, auto_start=auto_start)


@app.post("/api/vscode/start")
def vscode_start():
    workspace = _resolve_vscode_workspace()
    return vscode_server.ensure_started(workspace)


@app.post("/api/vscode/stop")
def vscode_stop():
    return vscode_server.stop()


@app.post("/api/vscode/sync-appearance")
def vscode_sync_appearance(body: VscodeAppearanceBody):
    return vscode_theme.sync_appearance(body.model_dump(exclude_none=True))


@app.get("/api/everything/status")
def everything_status(
    ensure: bool = Query(False, description="自动安装并启动 Everything"),
    auto_start: bool = Query(False, description="Everything 未运行时自动启动"),
):
    return everything_search.get_status(ensure=ensure, auto_start=auto_start)


@app.post("/api/everything/ensure")
def everything_ensure():
    return everything_search.get_status(ensure=True)


@app.post("/api/everything/start")
def everything_start():
    return everything_search.get_status(auto_start=True)


@app.get("/api/everything/search")
def everything_search_api(
    q: str = Query("", description="Everything 搜索语法"),
    limit: int = Query(200, ge=1, le=5000),
    match_path: bool = Query(False),
    path: Optional[str] = Query(None, description="限定搜索目录"),
    ensure: bool = Query(False, description="搜索前尝试安装 Everything"),
    auto_start: bool = Query(True, description="搜索前自动启动 Everything"),
):
    return everything_search.search_files(
        q,
        max_results=limit,
        match_path=match_path,
        path_filter=path,
        ensure=ensure,
        auto_start=auto_start,
    )


@app.get("/api/computer")
def computer_browse(path: str = ""):
    return file_manager.browse_computer(path)


@app.get("/api/files")
def list_files(path: str = ""):
    if path:
        target = request_scope.assert_user_scoped_path(path)
    else:
        target = Path.home()
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    if not target.is_dir():
        raise HTTPException(400, "路径不是目录")

    try:
        entries = file_manager.list_directory_entries(target)
    except PermissionError:
        raise HTTPException(403, f"无权限访问: {target}")

    return {
        "path": str(target),
        "parent": str(target.parent) if target.parent != target else None,
        "entries": entries,
    }


@app.get("/api/files/search")
def files_search(path: str = "", q: str = "", limit: int = 200):
    if not path:
        raise HTTPException(400, "缺少路径")
    request_scope.assert_user_scoped_path(path)
    return file_manager.search_files(path, q, limit)


@app.get("/api/files/content-search")
def files_content_search(
    path: str = "",
    q: str = "",
    case_sensitive: bool = False,
    whole_word: bool = False,
    regex: bool = False,
    include: str = "",
    exclude: str = "",
    limit: int = 300,
):
    if not path:
        raise HTTPException(400, "缺少路径")
    request_scope.assert_user_scoped_path(path)
    return file_manager.search_file_contents(
        path,
        q,
        case_sensitive=case_sensitive,
        whole_word=whole_word,
        regex=regex,
        include=include,
        exclude=exclude,
        limit=limit,
    )


@app.post("/api/files/content-replace")
def files_content_replace(body: FileContentReplaceBody):
    if not body.path:
        raise HTTPException(400, "缺少路径")
    request_scope.assert_user_scoped_path(body.path)
    return file_manager.replace_file_contents(
        body.path,
        body.query,
        body.replacement,
        case_sensitive=body.case_sensitive,
        whole_word=body.whole_word,
        regex=body.regex,
        preserve_case=body.preserve_case,
        include=body.include or "",
        exclude=body.exclude or "",
    )


TEXT_PREVIEW_MAX_BYTES = 512 * 1024


def _read_text_file(path: Path, *, max_bytes: Optional[int] = None) -> dict:
    if not path.is_file():
        raise HTTPException(400, "不是文件")
    size = path.stat().st_size
    if max_bytes is not None and size > max_bytes:
        raise HTTPException(400, f"文件超过 {max_bytes // 1024}KB，无法预览")
    raw = path.read_bytes()
    truncated = max_bytes is not None and len(raw) > max_bytes
    if truncated:
        raw = raw[:max_bytes]
    if b"\x00" in raw[:8192]:
        raise HTTPException(400, "二进制文件无法以文本预览")
    try:
        content = raw.decode("utf-8")
    except UnicodeDecodeError:
        content = raw.decode("utf-8", errors="replace")
    return {"content": content, "truncated": truncated, "size": size}


def _resolve_existing_path(path: str) -> Path:
    target = request_scope.assert_user_scoped_path(path)
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    return target


@app.get("/api/files/raw")
def files_raw(path: str):
    """返回文件二进制内容，供前端预览图片/音视频（需携带会话头）。"""
    target = _resolve_existing_path(path)
    if not target.is_file():
        raise HTTPException(400, "不是文件")
    return FileResponse(target)


@app.get("/api/files/text-preview")
def files_text_preview(path: str):
    target = _resolve_existing_path(path)
    return _read_text_file(target, max_bytes=TEXT_PREVIEW_MAX_BYTES)


@app.get("/api/files/rich-preview")
def files_rich_preview(path: str):
    """Markdown / HTML / Office / PDF / 压缩包等富文本预览。"""
    return file_preview.preview_file(path)


@app.get("/api/files/preview-formats")
def files_preview_formats():
    """当前后端支持富预览的扩展名列表。"""
    return {"extensions": file_preview.list_preview_extensions()}


@app.get("/api/files/text")
def files_text_get(path: str):
    """读取文本文件（编辑器用，不限制大小）。"""
    target = _resolve_existing_path(path)
    return _read_text_file(target, max_bytes=None)


@app.put("/api/files/text")
def files_text_put(body: FileTextBody):
    target = _resolve_existing_path(body.path)
    if not target.is_file():
        raise HTTPException(400, "不是文件")
    encoded = body.content.encode("utf-8")
    target.write_bytes(encoded)
    return {"ok": True, "path": str(target), "size": len(encoded)}


@app.post("/api/cursor/open")
def cursor_open(body: CursorOpenBody):
    """在 Cursor 桌面应用中打开文件夹或文件。"""
    if not body.path.strip():
        raise HTTPException(400, "缺少路径")
    return cursor_util.open_in_cursor(body.path.strip())


@app.get("/api/cursor/account")
def cursor_account():
    return cursor_agent.get_account_status()


@app.put("/api/cursor/api-key")
def cursor_set_api_key(body: CursorApiKeyBody):
    return cursor_agent.set_api_key(body.api_key)


@app.delete("/api/cursor/api-key")
def cursor_disconnect():
    return cursor_agent.disconnect()


@app.get("/api/cursor/models")
def cursor_models():
    return cursor_agent.list_models()


@app.put("/api/cursor/preferences")
def cursor_set_preferences(body: CursorPreferencesBody):
    return cursor_agent.set_preferences(body.model, body.mode)


@app.put("/api/cursor/proxy")
def cursor_set_proxy(body: CursorProxyBody):
    return cursor_agent.set_proxy_config(
        body.enabled,
        body.host,
        body.port,
        body.gpt_only,
    )


@app.post("/api/cursor/session/clear")
def cursor_clear_session(body: CursorSessionClearBody):
    return cursor_agent.clear_session(body.project_id, body.cwd, body.file_path)


@app.post("/api/cursor/context-usage")
def cursor_context_usage(body: CursorContextUsageBody):
    return cursor_agent.get_context_usage(
        body.cwd,
        body.file_path,
        body.mode,
        body.model,
        body.pending_message,
        body.history,
    )


@app.post("/api/cursor/chat")
def cursor_chat(body: CursorChatBody):
    stream = cursor_agent.stream_chat_sse(
        body.message,
        body.cwd,
        body.file_path,
        body.project_id,
        body.new_session,
        body.mode,
        body.model,
    )
    return StreamingResponse(
        iterate_in_threadpool(stream),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/cursor/chat/cancel")
def cursor_chat_cancel():
    return cursor_agent.cancel_active_chat()


@app.post("/api/cursor/chat-attachment")
def cursor_chat_attachment(body: CursorChatAttachmentBody):
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
    except (ValueError, TypeError):
        raise HTTPException(400, "无效的附件数据")
    return cursor_agent.save_chat_attachment(body.filename, raw, body.cwd)


# --- ChatGPT (OpenAI) ---

@app.get("/api/chatgpt/account")
def chatgpt_account():
    return chatgpt_agent.get_account_status()


@app.put("/api/chatgpt/api-key")
def chatgpt_set_api_key(body: ChatGptApiKeyBody):
    return chatgpt_agent.set_api_key(body.api_key)


@app.delete("/api/chatgpt/api-key")
def chatgpt_disconnect():
    return chatgpt_agent.disconnect()


@app.get("/api/chatgpt/models")
def chatgpt_models():
    return chatgpt_agent.list_models()


@app.post("/api/chatgpt/chat")
def chatgpt_chat(body: ChatGptChatBody):
    stream = chatgpt_agent.stream_chat_sse(
        body.message,
        body.history,
        body.model,
        body.new_session,
    )
    return StreamingResponse(
        iterate_in_threadpool(stream),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# --- Knowledge bases (user-global) ---

@app.get("/api/knowledge/bases")
def knowledge_list_bases():
    return {"bases": knowledge_manager.list_bases()}


@app.post("/api/knowledge/bases")
def knowledge_create_base(body: KnowledgeBaseCreate):
    return knowledge_manager.create_base(body.name)


@app.post("/api/knowledge/import")
def knowledge_import_folder(body: KnowledgeImportBody):
    return knowledge_manager.import_folder(body.name, body.path)


@app.put("/api/knowledge/bases/{base_id}")
def knowledge_update_base(base_id: str, body: KnowledgeBaseUpdate):
    return knowledge_manager.update_base(base_id, body.name)


@app.delete("/api/knowledge/bases/{base_id}")
def knowledge_delete_base(base_id: str, body: KnowledgeDeleteBody, delete_files: bool = True):
    session_uid = request_scope.get_user_id()
    if not session_uid:
        raise HTTPException(401, "请先登录")
    user_manager.verify_session_user_password(session_uid, body.password)
    return knowledge_manager.delete_base(base_id, delete_files=delete_files)


@app.get("/api/files/thumbnail")
def files_thumbnail(path: str, size: int = 96):
    clamped = max(32, min(size, 512))
    data = icon_util.get_thumbnail_bytes(path, clamped)
    if not data:
        raise HTTPException(404, "无法生成缩略图")
    return Response(content=data, media_type="image/png")


@app.post("/api/files/open")
def files_open_default(body: FilePathBody):
    request_scope.assert_user_scoped_path(body.path)
    return file_manager.open_with_default_app(body.path)


@app.post("/api/files/clipboard-copy")
def files_clipboard_copy(body: FilePathsBody):
    for p in body.paths:
        request_scope.assert_user_scoped_path(p)
    return file_manager.copy_files_to_clipboard(body.paths)


@app.post("/api/files/recycle-delete")
def files_recycle_delete(body: FilePathBody):
    request_scope.assert_user_scoped_path(body.path)
    return file_manager.delete_to_recycle_bin(body.path)


@app.get("/api/files/properties")
def files_properties(path: str, root: Optional[str] = None):
    request_scope.assert_user_scoped_path(path)
    if root:
        request_scope.assert_user_scoped_path(root)
    return file_manager.get_file_properties(path, root)


@app.post("/api/files/mkdir")
def files_mkdir(body: FilePathBody):
    request_scope.assert_user_scoped_path(body.path)
    return file_manager.mkdir(body.path)


@app.post("/api/files/new")
def files_new(body: FileCreateBody):
    request_scope.assert_user_scoped_path(body.path)
    return file_manager.create_file(body.path, body.content)


@app.put("/api/users/active/{user_id}")
async def switch_user(user_id: str, body: UserPassword, request: Request):
    token = _session_token_from_request(request)
    return await user_manager.login_user(user_id, body.password, revoke_token=token)


@app.get("/api/notes")
def get_notes(project_id: Optional[str] = None):
    pid = _require_project_id(project_id)
    notes_path = data_layout.project_notes_path(pid)
    return {
        "notes": _load_notes(pid),
        "revision": write_guard.json_file_revision(notes_path),
    }


@app.post("/api/notes")
def create_note(note: NoteCreate):
    pid = _require_project_id(note.project_id)
    notes_path = data_layout.project_notes_path(pid)
    write_guard.assert_json_revision(notes_path, note.expected_revision)
    notes = _load_notes(pid)
    new_note = {
        "id": str(uuid.uuid4()),
        "title": note.title,
        "content": note.content,
        "tags": note.tags,
        "created_at": datetime.now().isoformat(),
        "updated_at": datetime.now().isoformat(),
    }
    notes.append(new_note)
    _save_notes(pid, notes)
    return {
        **new_note,
        "project_id": pid,
        "revision": write_guard.json_file_revision(notes_path),
    }


@app.put("/api/notes/{note_id}")
def update_note(note_id: str, update: NoteUpdate, project_id: Optional[str] = None):
    pid, note = data_layout.find_note(note_id)
    if not note:
        raise HTTPException(404, "笔记不存在")
    if project_id and project_id != pid:
        raise HTTPException(404, "笔记不存在")
    notes_path = data_layout.project_notes_path(pid)
    write_guard.assert_json_revision(notes_path, update.expected_revision)
    notes = _load_notes(pid)
    for item in notes:
        if item["id"] == note_id:
            if update.title is not None:
                item["title"] = update.title
            if update.content is not None:
                item["content"] = update.content
            if update.tags is not None:
                item["tags"] = update.tags
            item["updated_at"] = datetime.now().isoformat()
            _save_notes(pid, notes)
            return {
                **item,
                "project_id": pid,
                "revision": write_guard.json_file_revision(notes_path),
            }
    raise HTTPException(404, "笔记不存在")


@app.delete("/api/notes/{note_id}")
def delete_note(
    note_id: str,
    project_id: Optional[str] = None,
    expected_revision: Optional[int] = Query(None),
):
    pid, note = data_layout.find_note(note_id)
    if not note:
        raise HTTPException(404, "笔记不存在")
    if project_id and project_id != pid:
        raise HTTPException(404, "笔记不存在")
    notes_path = data_layout.project_notes_path(pid)
    write_guard.assert_json_revision(notes_path, expected_revision)
    notes = _load_notes(pid)
    filtered = [n for n in notes if n["id"] != note_id]
    if len(filtered) == len(notes):
        raise HTTPException(404, "笔记不存在")
    _save_notes(pid, filtered)
    return {
        "ok": True,
        "revision": write_guard.json_file_revision(notes_path),
    }


# --- Boards (Kanban) ---


@app.get("/api/boards")
def get_boards(project_id: Optional[str] = None):
    pid = _require_project_id(project_id)
    boards_path = data_layout.project_boards_path(pid)
    payload = board_manager.get_boards(pid)
    return {
        **payload,
        "revision": write_guard.json_file_revision(boards_path),
    }


@app.post("/api/boards")
def create_board(body: BoardCreate):
    pid = _require_project_id(body.project_id)
    return board_manager.create_board(pid, body.title, body.expected_revision)


@app.put("/api/boards/{board_id}")
def rename_board(board_id: str, body: BoardRename, project_id: Optional[str] = None):
    pid = _require_project_id(project_id)
    return board_manager.rename_board(pid, board_id, body.title, body.expected_revision)


@app.delete("/api/boards/{board_id}")
def delete_board(
    board_id: str,
    body: BoardDelete,
    project_id: Optional[str] = None,
):
    pid = _require_project_id(project_id)
    session_uid = request_scope.get_user_id()
    if not session_uid:
        raise HTTPException(401, "请先登录")
    return board_manager.delete_board(
        pid,
        board_id,
        body.password,
        session_uid,
        body.expected_revision,
    )


@app.put("/api/boards/{board_id}/columns")
def update_board_columns(
    board_id: str,
    body: BoardColumnsUpdate,
    project_id: Optional[str] = None,
):
    pid = _require_project_id(project_id)
    return board_manager.update_board_columns(
        pid, board_id, body.columns, body.expected_revision, body.removed_column_actions
    )


@app.post("/api/boards/{board_id}/cards")
def create_board_card(
    board_id: str,
    body: BoardCardCreate,
    project_id: Optional[str] = None,
):
    pid = _require_project_id(project_id)
    actor = board_manager._actor_name(request_scope.get_user_id())
    return board_manager.create_card(
        pid,
        board_id,
        title=body.title,
        column_id=body.column_id,
        priority=body.priority,
        assignee=body.assignee,
        details=body.details,
        due_at=body.due_at,
        expected_revision=body.expected_revision,
        actor_name=actor,
    )


@app.put("/api/boards/{board_id}/card-reorder")
def reorder_board_cards(
    board_id: str,
    body: BoardCardReorder,
    project_id: Optional[str] = None,
):
    pid = _require_project_id(project_id)
    actor = board_manager._actor_name(request_scope.get_user_id())
    items = [item.model_dump() for item in body.items]
    return board_manager.reorder_cards(
        pid,
        board_id,
        items,
        body.expected_revision,
        actor_name=actor,
    )


@app.put("/api/boards/{board_id}/cards/{card_id}")
def update_board_card(
    board_id: str,
    card_id: str,
    body: BoardCardUpdate,
    project_id: Optional[str] = None,
):
    pid = _require_project_id(project_id)
    actor = board_manager._actor_name(request_scope.get_user_id())
    return board_manager.update_card(
        pid,
        board_id,
        card_id,
        title=body.title,
        column_id=body.column_id,
        priority=body.priority,
        assignee=body.assignee,
        details=body.details,
        due_at=body.due_at,
        clear_due_at=body.clear_due_at,
        expected_revision=body.expected_revision,
        actor_name=actor,
    )


@app.delete("/api/boards/{board_id}/cards/{card_id}")
def delete_board_card(
    board_id: str,
    card_id: str,
    project_id: Optional[str] = None,
    expected_revision: Optional[str] = Query(None),
):
    pid = _require_project_id(project_id)
    return board_manager.delete_card(pid, board_id, card_id, expected_revision)


# --- Projects ---

@app.get("/api/projects")
def get_projects():
    return project_manager.list_projects()


@app.get("/api/projects/active")
def get_active_project():
    project = project_manager.get_active_project()
    if not project:
        raise HTTPException(404, "暂无项目，请先创建")
    return project


@app.put("/api/projects/active/{project_id}")
def set_active_project(project_id: str):
    return project_manager.set_active_project(project_id)


@app.get("/api/ui-state")
def get_ui_state():
    return ui_state.get_state()


@app.put("/api/ui-state")
def put_ui_state(body: dict[str, Any]):
    return ui_state.merge_state(body)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str):
    return project_manager.get_project(project_id)


@app.post("/api/projects")
def create_project(body: ProjectCreate):
    idx = len(project_manager.list_projects())
    color = body.color or project_manager.PRESET_COLORS[
        idx % len(project_manager.PRESET_COLORS)
    ]
    return project_manager.create_project(
        body.name,
        body.path or "",
        body.description,
        body.tags,
        color,
        body.config,
    )


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, body: ProjectUpdate):
    return project_manager.update_project(
        project_id,
        name=body.name,
        path=body.path,
        description=body.description,
        tags=body.tags,
        color=body.color,
        config=body.config,
    )


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str):
    return project_manager.delete_project(project_id)


# --- Git (per project) ---

@app.get("/api/git/check")
def git_check(path: str):
  """检查路径是否存在及是否为 Git 仓库（添加仓库前校验）。"""
  if not path:
      raise HTTPException(400, "缺少路径")
  resolved = Path(path).resolve()
  exists = resolved.exists()
  is_dir = resolved.is_dir()
  is_git = is_dir and (resolved / ".git").exists()
  return {
      "path": str(resolved),
      "exists": exists,
      "is_dir": is_dir,
      "is_git": is_git,
  }


@app.get("/api/projects/{project_id}/git/repos")
def project_git_repos_list(project_id: str):
    return project_manager.list_git_repos(project_id)


@app.post("/api/projects/{project_id}/git/repos")
def project_git_repos_add(project_id: str, body: GitRepoCreate):
    return project_manager.add_git_repo(project_id, body.path, body.name, init=body.init)


@app.delete("/api/projects/{project_id}/git/repos/{repo_id}")
def project_git_repos_remove(project_id: str, repo_id: str):
    return project_manager.remove_git_repo(project_id, repo_id)


@app.get("/api/projects/{project_id}/cursor/folders")
def project_cursor_folders_list(project_id: str):
    return project_manager.list_cursor_folders(project_id)


@app.post("/api/projects/{project_id}/cursor/folders")
def project_cursor_folders_add(project_id: str, body: CursorFolderCreate):
    return project_manager.add_cursor_folder(project_id, body.path, body.name)


@app.delete("/api/projects/{project_id}/cursor/folders/{folder_id}")
def project_cursor_folders_remove(project_id: str, folder_id: str):
    return project_manager.remove_cursor_folder(project_id, folder_id)


@app.get("/api/projects/{project_id}/git/status")
def project_git_status(
    project_id: str,
    repo_id: Optional[str] = None,
    optional: bool = Query(False, description="无 Git 仓库时返回 available=false 而非 400"),
):
    if optional:
        return git_manager.get_status_optional(project_id, repo_id)
    return git_manager.get_status(project_id, repo_id)


@app.get("/api/projects/{project_id}/git/branches")
def project_git_branches(project_id: str, repo_id: Optional[str] = None):
    return git_manager.get_branches(project_id, repo_id)


@app.post("/api/projects/{project_id}/git/checkout")
def project_git_checkout(project_id: str, body: RepoCheckout, repo_id: Optional[str] = None):
    return git_manager.checkout_branch(project_id, body.branch, repo_id)


@app.get("/api/projects/{project_id}/git/log")
def project_git_log(project_id: str, limit: int = 50, repo_id: Optional[str] = None):
    return git_manager.get_log(project_id, limit=min(limit, 200), repo_id=repo_id)


@app.get("/api/projects/{project_id}/git/graph")
def project_git_graph(project_id: str, limit: int = 80, repo_id: Optional[str] = None):
    return git_manager.get_log_graph(project_id, limit=min(limit, 200), repo_id=repo_id)


@app.get("/api/projects/{project_id}/git/commit-range/files")
def project_git_commit_range_files(
    project_id: str, from_hash: str, to_hash: str, repo_id: Optional[str] = None,
):
    return git_manager.get_commit_range_files(project_id, from_hash, to_hash, repo_id)


@app.get("/api/projects/{project_id}/git/commit-range/detail")
def project_git_commit_range_detail(
    project_id: str, from_hash: str, to_hash: str, repo_id: Optional[str] = None,
):
    return git_manager.get_commit_range_detail(project_id, from_hash, to_hash, repo_id)


@app.get("/api/projects/{project_id}/git/commit-range/diff")
def project_git_commit_range_diff(
    project_id: str, from_hash: str, to_hash: str, path: str, repo_id: Optional[str] = None,
):
    return {"diff": git_manager.get_commit_range_diff(project_id, from_hash, to_hash, path, repo_id)}


@app.get("/api/projects/{project_id}/git/commits/{commit_hash}/detail")
def project_git_commit_detail(project_id: str, commit_hash: str, repo_id: Optional[str] = None):
    return git_manager.get_commit_detail(project_id, commit_hash, repo_id)


@app.get("/api/projects/{project_id}/git/user")
def project_git_user(project_id: str, repo_id: Optional[str] = None):
    return git_manager.get_git_user(project_id, repo_id)


@app.get("/api/projects/{project_id}/git/commits/{commit_hash}/files")
def project_git_commit_files(project_id: str, commit_hash: str, repo_id: Optional[str] = None):
    return git_manager.get_commit_files(project_id, commit_hash, repo_id)


@app.get("/api/projects/{project_id}/git/commits/{commit_hash}/diff")
def project_git_commit_diff(
    project_id: str, commit_hash: str, path: str, repo_id: Optional[str] = None,
):
    return {"diff": git_manager.get_commit_diff(project_id, commit_hash, path, repo_id)}


@app.get("/api/projects/{project_id}/git/diff")
def project_git_diff(project_id: str, path: str, staged: bool = False, repo_id: Optional[str] = None):
    return {"diff": git_manager.get_diff(project_id, path, staged, repo_id)}


@app.post("/api/projects/{project_id}/git/stage")
def project_git_stage(project_id: str, body: RepoPaths, repo_id: Optional[str] = None):
    return git_manager.stage_files(project_id, body.paths, repo_id)


@app.post("/api/projects/{project_id}/git/unstage")
def project_git_unstage(project_id: str, body: RepoPaths, repo_id: Optional[str] = None):
    return git_manager.unstage_files(project_id, body.paths, repo_id)


@app.post("/api/projects/{project_id}/git/discard")
def project_git_discard(project_id: str, body: RepoPaths, repo_id: Optional[str] = None):
    return git_manager.discard_files(project_id, body.paths, repo_id)


@app.post("/api/projects/{project_id}/git/commit")
def project_git_commit(project_id: str, body: RepoCommit, repo_id: Optional[str] = None):
    return git_manager.commit(project_id, body.message, repo_id)


@app.post("/api/projects/{project_id}/git/fetch")
def project_git_fetch(project_id: str, repo_id: Optional[str] = None):
    return git_manager.fetch_repo(project_id, repo_id)


@app.post("/api/projects/{project_id}/git/pull")
def project_git_pull(project_id: str, repo_id: Optional[str] = None):
    return git_manager.pull_repo(project_id, repo_id)


@app.post("/api/projects/{project_id}/git/push")
def project_git_push(project_id: str, repo_id: Optional[str] = None):
    return git_manager.push_repo(project_id, repo_id)


# --- Legacy /api/repos (兼容旧版前端缓存) ---

@app.get("/api/repos")
def legacy_list_repos():
    return project_manager.list_projects()


@app.get("/api/repos/{project_id}/status")
def legacy_repo_status(project_id: str):
    return git_manager.get_status(project_id)


@app.get("/api/repos/{project_id}/branches")
def legacy_repo_branches(project_id: str):
    return git_manager.get_branches(project_id)


@app.post("/api/repos/{project_id}/checkout")
def legacy_repo_checkout(project_id: str, body: RepoCheckout):
    return git_manager.checkout_branch(project_id, body.branch)


@app.get("/api/repos/{project_id}/log")
def legacy_repo_log(project_id: str, limit: int = 50):
    return git_manager.get_log(project_id, limit=min(limit, 200))


@app.get("/api/repos/{project_id}/diff")
def legacy_repo_diff(project_id: str, path: str, staged: bool = False):
    return {"diff": git_manager.get_diff(project_id, path, staged)}


@app.post("/api/repos/{project_id}/stage")
def legacy_repo_stage(project_id: str, body: RepoPaths):
    return git_manager.stage_files(project_id, body.paths)


@app.post("/api/repos/{project_id}/unstage")
def legacy_repo_unstage(project_id: str, body: RepoPaths):
    return git_manager.unstage_files(project_id, body.paths)


@app.post("/api/repos/{project_id}/discard")
def legacy_repo_discard(project_id: str, body: RepoPaths):
    return git_manager.discard_files(project_id, body.paths)


@app.post("/api/repos/{project_id}/commit")
def legacy_repo_commit(project_id: str, body: RepoCommit):
    return git_manager.commit(project_id, body.message)


# --- Apps / Software launcher ---

@app.get("/api/chatgpt/history")
def chatgpt_get_history():
    return {"messages": chatgpt_agent.get_history()}


@app.put("/api/chatgpt/history")
def chatgpt_put_history(body: dict[str, Any]):
    messages = body.get("messages")
    if not isinstance(messages, list):
        raise HTTPException(400, "messages 必须是数组")
    return chatgpt_agent.save_history(messages)


@app.put("/api/chatgpt/model")
def chatgpt_set_model(body: dict[str, Any]):
    return chatgpt_agent.set_model(str(body.get("model") or ""))


@app.get("/api/apps")
def get_saved_apps(project_id: Optional[str] = None):
    return app_manager.list_saved_apps(_require_project_id(project_id))


@app.post("/api/apps")
def create_saved_app(body: AppCreate, project_id: Optional[str] = None):
    return app_manager.add_app(_require_project_id(project_id), body.name, body.path, body.source)


@app.put("/api/apps/reorder")
def reorder_saved_apps(body: AppsReorder, project_id: Optional[str] = None):
    return app_manager.reorder_apps(_require_project_id(project_id), body.app_ids)


@app.post("/api/apps/launch")
def launch_by_path(body: AppLaunchPath):
    return app_manager.launch_path(body.path)


@app.post("/api/apps/open-url")
def open_url_in_browser(body: AppLaunchUrl):
    return app_manager.open_url(body.url)


@app.post("/api/apps/run-script")
def run_app_script(body: AppLaunchScript):
    if body.kind not in ("ps1", "bat"):
        raise HTTPException(400, "kind 必须是 ps1 或 bat")
    return app_manager.launch_script(
        path=body.path,
        script_kind=body.kind,
        cwd=body.cwd,
        args=body.args,
        close_previous=body.close_previous,
    )


@app.get("/api/apps/installed")
def get_installed_apps(q: str = "", limit: int = 200):
    return app_manager.search_installed(q, min(limit, 500))


@app.post("/api/apps/scan")
def rescan_installed_apps():
    app_manager.scan_installed(force=True)
    return {"ok": True, "count": len(app_manager.scan_installed())}


@app.post("/api/apps/pick")
def pick_app_path(body: AppPickRequest):
    if body.kind not in ("exe", "folder", "file"):
        raise HTTPException(400, "kind 必须是 exe、folder 或 file")
    return app_manager.pick_path_dialog(body.kind)


@app.get("/api/apps/icon")
def get_app_icon(path: str):
    if not path.strip():
        raise HTTPException(400, "缺少 path 参数")
    icon_file = icon_util.get_icon_file(path)
    if icon_file:
        return FileResponse(icon_file, media_type="image/png")
    raise HTTPException(404, "无法提取图标")


@app.delete("/api/apps/{app_id}")
def delete_saved_app(app_id: str, project_id: Optional[str] = None):
    return app_manager.remove_app(_require_project_id(project_id), app_id)


@app.post("/api/apps/{app_id}/launch")
def launch_saved_app(app_id: str, project_id: Optional[str] = None):
    return app_manager.launch_app(_require_project_id(project_id), app_id)


# --- Password vault (global, encrypted) ---

def _vault_token_header(x_vault_token: Optional[str] = Header(None, alias="X-Vault-Token")) -> str:
    if not x_vault_token:
        raise HTTPException(401, "请先解锁密码库")
    return x_vault_token


@app.get("/api/vault/status")
def vault_status(x_vault_token: Optional[str] = Header(None, alias="X-Vault-Token")):
    return vault_manager.get_status(x_vault_token)


@app.post("/api/vault/setup")
def vault_setup(body: VaultSetup):
    return vault_manager.setup(body.master_password)


@app.post("/api/vault/unlock")
def vault_unlock(body: VaultUnlock):
    return vault_manager.unlock(body.master_password)


@app.post("/api/vault/verify-password")
def vault_verify_password(body: VaultVerifyPassword):
    return vault_manager.verify_master_password(body.master_password)


@app.post("/api/vault/lock")
def vault_lock(token: str = Header(alias="X-Vault-Token")):
    return vault_manager.lock(token)


@app.get("/api/vault/entries")
def vault_list_entries(token: str = Header(alias="X-Vault-Token")):
    return vault_manager.list_entries(token)


@app.post("/api/vault/entries")
def vault_create_entry(body: VaultEntryCreate, token: str = Header(alias="X-Vault-Token")):
    data = body.model_dump()
    if not (data.get("name") or "").strip() and (data.get("platform") or "").strip():
        data["name"] = data["platform"]
    return vault_manager.create_entry(token, data)


@app.put("/api/vault/entries/{entry_id}")
def vault_update_entry(entry_id: str, body: VaultEntryUpdate, token: str = Header(alias="X-Vault-Token")):
    return vault_manager.update_entry(token, entry_id, body.model_dump(exclude_unset=True))


@app.delete("/api/vault/entries/{entry_id}")
def vault_delete_entry(entry_id: str, token: str = Header(alias="X-Vault-Token")):
    return vault_manager.delete_entry(token, entry_id)


@app.post("/api/vault/entries/reorder")
def vault_reorder_entries(body: VaultReorderEntries, token: str = Header(alias="X-Vault-Token")):
    return vault_manager.reorder_entries(token, body.entry_ids)


@app.post("/api/vault/totp-code")
def vault_totp_code(body: dict[str, Any], token: str = Header(alias="X-Vault-Token")):
    import pyotp

    vault_manager._touch_session(token)
    secret = (body.get("secret") or "").strip().replace(" ", "")
    if not secret:
        raise HTTPException(400, "缺少 TOTP 密钥")
    try:
        code = pyotp.TOTP(secret).now()
    except Exception:
        raise HTTPException(400, "无效的 TOTP 密钥")
    return {"code": code, "period": 30}


@app.post("/api/vault/change-master")
def vault_change_master(body: VaultChangeMaster, token: str = Header(alias="X-Vault-Token")):
    return vault_manager.change_master_password(token, body.old_password, body.new_password)


# --- Image gallery (global, encrypted config) ---


@app.get("/api/gallery/status")
def gallery_status(x_gallery_token: Optional[str] = Header(None, alias="X-Gallery-Token")):
    return gallery_manager.get_status(x_gallery_token)


@app.post("/api/gallery/verify-password")
def gallery_verify_password(body: GalleryUnlock):
    return gallery_manager.verify_master_password(body.master_password)


@app.post("/api/gallery/setup")
def gallery_setup(body: GallerySetup):
    return gallery_manager.setup(body.master_password)


@app.post("/api/gallery/unlock")
def gallery_unlock(body: GalleryUnlock):
    return gallery_manager.unlock(body.master_password)


@app.post("/api/gallery/lock")
def gallery_lock(token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.lock(token)


@app.post("/api/gallery/change-master")
def gallery_change_master(body: GalleryChangeMaster, token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.change_master_password(token, body.old_password, body.new_password)


@app.get("/api/gallery/albums")
def gallery_list_albums(token: str = Header(alias="X-Gallery-Token")):
    return {"albums": gallery_manager.list_albums(token)}


@app.post("/api/gallery/albums")
def gallery_create_album(body: GalleryAlbumCreate, token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.create_album(token, body.model_dump())


@app.put("/api/gallery/albums/{album_id}")
def gallery_update_album(album_id: str, body: GalleryAlbumUpdate, token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.update_album(token, album_id, body.model_dump(exclude_unset=True))


@app.delete("/api/gallery/albums/{album_id}")
def gallery_delete_album(album_id: str, token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.delete_album(token, album_id)


@app.post("/api/gallery/albums/{album_id}/rescan")
def gallery_rescan_album(album_id: str, token: str = Header(alias="X-Gallery-Token")):
    return gallery_manager.rescan_album(token, album_id)


@app.get("/api/gallery/browse")
def gallery_browse(
    album_id: str,
    path: str = "",
    token: str = Header(alias="X-Gallery-Token"),
):
    return gallery_manager.browse_album(token, album_id, path)


# Serve frontend
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import argparse
    import socket
    import sys
    import uvicorn

    parser = argparse.ArgumentParser(description="DevTool 本地开发助手")
    parser.add_argument(
        "-l", "--lan",
        action="store_true",
        help="监听局域网（绑定 0.0.0.0），允许同网段设备访问",
    )
    parser.add_argument(
        "--reset-lan-pin",
        action="store_true",
        help="重新生成局域网 PIN 并打印（需与 -l 同时使用）",
    )
    args = parser.parse_args()
    bind_host = "0.0.0.0" if args.lan else "127.0.0.1"

    if args.reset_lan_pin and not args.lan:
        print("错误: --reset-lan-pin 需与 -l 同时使用")
        sys.exit(1)

    new_lan_pin = lan_access.set_lan_mode(args.lan, DATA_DIR)
    if args.lan and args.reset_lan_pin:
        new_lan_pin = lan_access.regenerate_pin()
    backup_manager.start_scheduler(DATA_DIR)
    user_manager.start_deletion_scheduler(DATA_DIR)
    from central_config import CENTRAL_BACKGROUND_HEARTBEAT

    if CENTRAL_BACKGROUND_HEARTBEAT:
        presence_heartbeat.start_scheduler(DATA_DIR)

    stopped: list[int] = []
    for p in dict.fromkeys([PORT, *LEGACY_PORTS]):
        stopped.extend(stop_previous_devtool_on_port(p))

    try:
        ensure_port_for_devtool(PORT)
    except RuntimeError as e:
        print(f"错误: {e}")
        sys.exit(1)

    if stopped:
        unique = list(dict.fromkeys(stopped))
        print(f"已停止旧 DevTool 进程: PID {', '.join(map(str, unique))}")

    print(f"数据目录: {DATA_DIR}")
    print(f"DevTool: http://127.0.0.1:{PORT}")
    if args.lan:
        lan_ip: Optional[str] = None
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
                probe.connect(("8.8.8.8", 80))
                lan_ip = probe.getsockname()[0]
        except OSError:
            pass
        if lan_ip:
            print(f"局域网: http://{lan_ip}:{PORT}")
        print("已启用局域网访问（监听 0.0.0.0）")
        if new_lan_pin:
            print(f"局域网 PIN（请妥善保存）: {new_lan_pin}")
        else:
            print("局域网 PIN 已配置（仅首次启动时显示；忘记请在服务端「设置 → 局域网」重新生成）")

    uvicorn.run(app, host=bind_host, port=PORT, log_level="info")

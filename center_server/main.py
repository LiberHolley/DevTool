"""DevTool 中心服务器 — 用户注册、消息转发、通知下发、管理后台。"""

import base64
import sys
from pathlib import Path

# 确保可从 center_server 目录直接运行
_ROOT = Path(__file__).resolve().parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from typing import Optional

from fastapi import Body, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import stores
import smtp_settings
import mail_inbox
import avatars
import data_backup
from config import CENTRAL_HOST, PORT, VERSION, BACKUP_DIR, DATA_DIR, LOG_DIR

app = FastAPI(title="DevTool Center Server", version=VERSION)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR = _ROOT / "static"
ADMIN_DIR = STATIC_DIR / "admin"


def _bearer_token(authorization: Optional[str]) -> str:
    if not authorization:
        return ""
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return authorization.strip()


def _user_auth(authorization: Optional[str] = Header(None)) -> dict:
    user = stores.validate_user_token(_bearer_token(authorization))
    if not user:
        raise HTTPException(401, "未登录或会话已过期")
    return user


def _admin_auth(authorization: Optional[str] = Header(None)) -> dict:
    admin = stores.validate_admin_token(_bearer_token(authorization))
    if not admin:
        raise HTTPException(401, "管理员未登录")
    return admin


# --- 公共 ---

@app.get("/api/v1/nicknames/check")
def check_nickname(nickname: str = ""):
    nickname = (nickname or "").strip()
    if not nickname:
        raise HTTPException(400, "请输入昵称")
    if not stores.nickname_available(nickname):
        raise HTTPException(400, "昵称已被使用")
    return {"available": True}


@app.get("/api/v1/emails/check")
def check_email(email: str = ""):
    email = (email or "").strip()
    if not email:
        raise HTTPException(400, "请输入邮箱")
    try:
        stores.assert_email_available(email)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"available": True}


@app.get("/api/v1/users/lookup")
def lookup_user(email: str = "", user_id: str = ""):
    email = (email or "").strip()
    user_id = (user_id or "").strip()
    if not email and not user_id:
        raise HTTPException(400, "请提供 email 或 user_id")
    user = stores.lookup_user(email=email, user_id=user_id)
    if not user:
        return {"exists": False}
    return {"exists": True, "user": user}


@app.get("/api/health")
def health():
    return {"ok": True, "service": "devtools-center", "version": "1.0.0"}


@app.get("/api/v1/notifications")
def public_notifications():
    return stores.get_notifications()


# --- 用户认证 ---

class RegisterRequestBody(BaseModel):
    email: str
    nickname: str
    password: str


class RegisterConfirmBody(BaseModel):
    email: str
    code: str


class UserLoginBody(BaseModel):
    email: str = ""
    nickname: str = ""
    password: str = ""


class DeactivateBody(BaseModel):
    password: str


class UpdateNicknameBody(BaseModel):
    email: str
    nickname: str


class UserAvatarBody(BaseModel):
    email: str
    image_base64: str = ""


class DeleteAvatarBody(BaseModel):
    email: str


class SendMessageBody(BaseModel):
    to_user_id: str
    content: str
    type: str = "text"


@app.post("/api/v1/auth/register/request")
def register_request(body: RegisterRequestBody):
    try:
        return stores.request_register(body.email, body.nickname, body.password)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/v1/auth/register/confirm")
def register_confirm(body: RegisterConfirmBody):
    try:
        return stores.confirm_register(body.email, body.code)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/v1/auth/login")
def user_login(body: UserLoginBody):
    try:
        return stores.login_user(email=body.email, nickname=body.nickname, password=body.password)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/v1/auth/logout")
def user_logout(authorization: Optional[str] = Header(None)):
    stores.logout_user(_bearer_token(authorization))
    return {"ok": True}


@app.get("/api/v1/users/me")
def get_me(authorization: Optional[str] = Header(None)):
    user = stores.validate_user_token(_bearer_token(authorization))
    if not user:
        raise HTTPException(401, "未登录")
    return user


@app.put("/api/v1/users/{user_id}/nickname")
def update_user_nickname(user_id: str, body: UpdateNicknameBody):
    try:
        return stores.update_user_nickname(user_id, body.email, body.nickname)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/v1/users/{user_id}/avatar")
def get_user_avatar(user_id: str):
    user_id = (user_id or "").strip()
    if not user_id:
        raise HTTPException(400, "用户无效")
    raw = avatars.get_avatar_bytes(user_id)
    if not raw:
        raise HTTPException(404, "无头像")
    return Response(content=raw, media_type="image/png")


@app.put("/api/v1/users/{user_id}/avatar")
def put_user_avatar(user_id: str, body: UserAvatarBody):
    user_id = (user_id or "").strip()
    if not user_id:
        raise HTTPException(400, "用户无效")
    try:
        raw = base64.b64decode(body.image_base64 or "", validate=True)
    except (ValueError, TypeError):
        raise HTTPException(400, "无效的图片数据")
    try:
        return stores.set_user_avatar(user_id, body.email, raw)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/v1/users/{user_id}/avatar")
def delete_user_avatar(user_id: str, body: DeleteAvatarBody = Body(...)):
    user_id = (user_id or "").strip()
    if not user_id:
        raise HTTPException(400, "用户无效")
    try:
        return stores.delete_user_avatar(user_id, body.email)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/v1/users/deactivate")
def deactivate(
    authorization: Optional[str] = Header(None),
    body: DeactivateBody = Body(...),
):
    token = _bearer_token(authorization)
    user = stores.validate_user_token(token)
    if not user:
        raise HTTPException(401, "未登录")
    try:
        stores.deactivate_user(user["id"], body.password)
        stores.logout_user(token)
        return {"ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e))


# --- 消息 ---

@app.post("/api/v1/messages")
def post_message(body: SendMessageBody, authorization: Optional[str] = Header(None)):
    user = stores.validate_user_token(_bearer_token(authorization))
    if not user:
        raise HTTPException(401, "未登录")
    try:
        return stores.send_message(user["id"], body.to_user_id, body.content, msg_type=body.type)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/v1/messages")
def get_messages(authorization: Optional[str] = Header(None), limit: int = 50):
    user = stores.validate_user_token(_bearer_token(authorization))
    if not user:
        raise HTTPException(401, "未登录")
    return {"messages": stores.list_user_messages(user["id"], limit=min(limit, 200))}


# --- 用户反馈 ---

import feedback as feedback_service


class FeedbackBody(BaseModel):
    sender_id: str
    sender_name: str = ""
    sender_email: str = ""
    message: str


@app.get("/api/v1/feedback/config")
def feedback_config():
    return feedback_service.get_public_config()


@app.get("/api/v1/feedback/status")
def feedback_status(sender_id: str = ""):
    sender_id = (sender_id or "").strip()
    if not sender_id:
        raise HTTPException(400, "sender_id 必填")
    return feedback_service.get_sender_status(sender_id)


@app.post("/api/v1/feedback")
def feedback_submit(body: FeedbackBody):
    try:
        return feedback_service.submit_feedback(
            sender_id=body.sender_id,
            sender_name=body.sender_name,
            sender_email=body.sender_email,
            message=body.message,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


# --- 在线状态 / 使用时长（客户端心跳） ---


class PresenceHeartbeatBody(BaseModel):
    user_id: str
    email: str
    client_instance_id: str = ""
    app_version: str = ""
    interval_seconds: int = 0


@app.post("/api/v1/presence/heartbeat")
def presence_heartbeat(body: PresenceHeartbeatBody):
    try:
        return stores.record_presence_heartbeat(
            body.user_id,
            body.email,
            client_instance_id=body.client_instance_id,
            app_version=body.app_version,
            interval_seconds=body.interval_seconds,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/v1/presence/me")
def presence_me(user_id: str = "", email: str = ""):
    user_id = (user_id or "").strip()
    if not user_id:
        raise HTTPException(400, "user_id 必填")
    try:
        return stores.get_presence_for_user(user_id, email=email)
    except ValueError as e:
        raise HTTPException(400, str(e))


# --- 管理后台 API ---

class AdminLoginBody(BaseModel):
    username: str
    password: str


class AdminCreateBody(BaseModel):
    username: str
    password: str
    role: str = "admin"


class UserStatusBody(BaseModel):
    status: str


class AdminPasswordBody(BaseModel):
    password: str


class NotificationsBody(BaseModel):
    update: Optional[dict] = None
    announcements: Optional[list] = None


class SmtpSettingsBody(BaseModel):
    smtp_enabled: Optional[bool] = None
    dev_mode: Optional[bool] = None
    host: Optional[str] = None
    port: Optional[int] = None
    user: Optional[str] = None
    password: Optional[str] = None
    from_address: Optional[str] = None
    use_tls: Optional[bool] = None
    imap_host: Optional[str] = None
    imap_port: Optional[int] = None
    imap_use_ssl: Optional[bool] = None
    feedback_daily_limit: Optional[int] = None
    feedback_to: Optional[str] = None


class SmtpTestBody(BaseModel):
    to_email: str


@app.post("/api/admin/login")
def admin_login(body: AdminLoginBody):
    try:
        return stores.admin_login(body.username, body.password)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/admin/me")
def admin_me(authorization: Optional[str] = Header(None)):
    admin = stores.validate_admin_token(_bearer_token(authorization))
    if not admin:
        raise HTTPException(401, "未登录")
    return admin


@app.get("/api/admin/stats")
def admin_stats(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return stores.admin_stats()


@app.get("/api/admin/users")
def admin_users(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return {"users": stores.admin_list_users()}


@app.patch("/api/admin/users/{user_id}")
def admin_patch_user(user_id: str, body: UserStatusBody, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        return stores.admin_set_user_status(user_id, body.status)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(user_id: str, body: AdminPasswordBody, authorization: Optional[str] = Header(None)):
    admin = _admin_auth(authorization)
    try:
        stores.admin_delete_user(user_id, admin_id=admin["id"], admin_password=body.password)
        return {"ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/admin/messages")
def admin_messages(authorization: Optional[str] = Header(None), limit: int = 200):
    _admin_auth(authorization)
    return {"messages": stores.admin_list_messages(limit=min(limit, 500))}


@app.get("/api/admin/admins")
def admin_list(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return {"admins": stores.list_admins()}


@app.post("/api/admin/admins")
def admin_create(body: AdminCreateBody, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        return stores.create_admin(body.username, body.password, role=body.role)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/admin/admins/{admin_id}")
def admin_delete(admin_id: str, authorization: Optional[str] = Header(None)):
    admin = _admin_auth(authorization)
    try:
        stores.delete_admin(admin_id, current_admin_id=admin["id"])
        return {"ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/admin/notifications")
def admin_get_notifications(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return stores.get_notifications()


@app.put("/api/admin/notifications")
def admin_put_notifications(body: NotificationsBody, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    payload = {}
    if body.update is not None:
        payload["update"] = body.update
    if body.announcements is not None:
        payload["announcements"] = body.announcements
    return stores.set_notifications(payload)


@app.get("/api/admin/smtp")
def admin_get_smtp(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return smtp_settings.get_admin_settings()


@app.put("/api/admin/smtp")
def admin_put_smtp(body: SmtpSettingsBody, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        return smtp_settings.update_settings(body.model_dump(exclude_unset=True))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/admin/smtp/test")
def admin_test_smtp(body: SmtpTestBody, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    email = (body.to_email or "").strip()
    if not email:
        raise HTTPException(400, "请输入测试收件邮箱")
    try:
        smtp_settings.send_test_mail(email)
        return {"ok": True, "message": f"测试邮件已发送至 {email}"}
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(400, f"发送失败: {e}")


@app.get("/api/admin/smtp/inbox")
def admin_smtp_inbox(authorization: Optional[str] = Header(None), limit: int = 50):
    _admin_auth(authorization)
    try:
        return mail_inbox.list_messages(limit=min(limit, 200))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(400, f"读取收件箱失败: {e}")


@app.get("/api/admin/smtp/inbox/{uid}")
def admin_smtp_inbox_message(uid: str, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        return mail_inbox.get_message(uid)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(400, f"读取邮件失败: {e}")


@app.get("/api/admin/data/backup")
def admin_data_backup_info(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    return data_backup.get_backup_info()


@app.post("/api/admin/data/backup")
def admin_create_data_backup(authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        meta = data_backup.create_data_backup()
    except OSError as e:
        raise HTTPException(500, f"备份失败: {e}")
    path = data_backup.backup_file_path(meta["filename"])
    return FileResponse(
        path,
        media_type="application/zip",
        filename=meta["filename"],
        headers={"X-Backup-File-Count": str(meta["file_count"])},
    )


@app.get("/api/admin/data/backup/{filename}")
def admin_download_data_backup(filename: str, authorization: Optional[str] = Header(None)):
    _admin_auth(authorization)
    try:
        path = data_backup.backup_file_path(filename)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    return FileResponse(path, media_type="application/zip", filename=path.name)


# --- 管理界面静态文件 ---

if ADMIN_DIR.is_dir():
    app.mount("/admin", StaticFiles(directory=str(ADMIN_DIR), html=True), name="admin-static")


def main(*, console: bool = False) -> None:
    import uvicorn

    backend_dir = _ROOT.parent / "backend"
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))
    from server_util import ensure_port_for_center_server, stop_previous_center_on_port

    stores.init_stores()

    stopped = stop_previous_center_on_port(PORT)
    try:
        ensure_port_for_center_server(PORT)
    except RuntimeError as e:
        print(f"错误: {e}")
        sys.exit(1)

    if stopped:
        unique = list(dict.fromkeys(stopped))
        print(f"已停止旧中心服务器进程: PID {', '.join(map(str, unique))}")

    print(f"DevTool 中心服务器: http://{CENTRAL_HOST}:{PORT}")
    print(f"管理后台: http://{CENTRAL_HOST}:{PORT}/admin/")
    print(f"数据目录: {DATA_DIR}")
    print(f"备份目录: {BACKUP_DIR}")
    print(f"日志目录: {LOG_DIR}")
    if smtp_settings.smtp_ready():
        print("邮箱验证码: 已通过 SMTP 发信")
    else:
        print("邮箱验证码: 未配置 SMTP，验证码将显示在客户端弹窗及日志")
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_config=None)


def _parse_console_flag() -> bool:
    import argparse

    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--console", action="store_true")
    args, remaining = parser.parse_known_args()
    sys.argv = [sys.argv[0], *remaining]
    return bool(args.console)


if __name__ == "__main__":
    console = _parse_console_flag()
    from runtime_log import init_runtime_logging

    init_runtime_logging(console=console)
    main(console=console)

"""一次性将 center_server/data/ 下的 JSON 导入各 MongoDB Collection。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from bson.binary import Binary

_ROOT = Path(__file__).resolve().parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from config import LEGACY_DATA_DIR, MONGO_DB_NAME  # noqa: E402
import db_repos  # noqa: E402
import mongo_db  # noqa: E402

_JSON_FILES = {
    "users.json": "users",
    "admins.json": "admins",
    "messages.json": "messages",
    "notifications.json": "notifications",
    "smtp_settings.json": "smtp",
}


def migrate(data_dir: Path | None = None) -> int:
    data_dir = Path(data_dir or LEGACY_DATA_DIR)
    if not data_dir.is_dir():
        print(f"[migrate] 目录不存在，跳过: {data_dir}")
        return 0

    mongo_db.init_database()
    count = 0

    users_path = data_dir / "users.json"
    if users_path.is_file():
        for u in json.loads(users_path.read_text(encoding="utf-8")).get("users") or []:
            if u.get("id"):
                db_repos.insert_user(u)
                count += 1

    admins_path = data_dir / "admins.json"
    if admins_path.is_file():
        for a in json.loads(admins_path.read_text(encoding="utf-8")).get("admins") or []:
            if a.get("id"):
                db_repos.insert_admin(a)
                count += 1

    sessions_path = data_dir / "user_sessions.json"
    if sessions_path.is_file():
        for token, entry in json.loads(sessions_path.read_text(encoding="utf-8")).items():
            if isinstance(entry, dict):
                db_repos.save_user_session(token, entry)
                count += 1

    admin_sessions_path = data_dir / "admin_sessions.json"
    if admin_sessions_path.is_file():
        for token, entry in json.loads(admin_sessions_path.read_text(encoding="utf-8")).items():
            if isinstance(entry, dict):
                db_repos.save_admin_session(token, entry)
                count += 1

    messages_path = data_dir / "messages.json"
    if messages_path.is_file():
        for m in json.loads(messages_path.read_text(encoding="utf-8")).get("messages") or []:
            if m.get("id"):
                db_repos.insert_message(m)
                count += 1

    notifications_path = data_dir / "notifications.json"
    if notifications_path.is_file():
        db_repos.save_notifications(json.loads(notifications_path.read_text(encoding="utf-8")))
        count += 1
    codes_path = data_dir / "email_codes.json"
    if codes_path.is_file():
        for email, entry in json.loads(codes_path.read_text(encoding="utf-8")).items():
            if isinstance(entry, dict):
                db_repos.save_email_code(email, entry)
                count += 1

    smtp_path = data_dir / "smtp_settings.json"
    if smtp_path.is_file():
        db_repos.save_setting("smtp", json.loads(smtp_path.read_text(encoding="utf-8")))
        count += 1

    feedback_path = data_dir / "feedback_usage.json"
    if feedback_path.is_file():
        for sender_id, entry in json.loads(feedback_path.read_text(encoding="utf-8")).items():
            if isinstance(entry, dict):
                db_repos.save_feedback_usage(
                    sender_id,
                    entry.get("date", ""),
                    int(entry.get("count") or 0),
                )
                count += 1

    avatars_dir = data_dir / "avatars"
    if avatars_dir.is_dir():
        for png in avatars_dir.glob("*.png"):
            db_repos.save_avatar(png.stem, png.read_bytes())
            count += 1

    if count:
        print(f"[migrate] 完成，共导入 {count} 项到 {MONGO_DB_NAME} 各 Collection")
    else:
        print(f"[migrate] {data_dir} 下无可导入文件")
    return count


if __name__ == "__main__":
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else LEGACY_DATA_DIR
    migrate(src)

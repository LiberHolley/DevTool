"""将 vault_import.json 导入用户 vault.enc。

用法（在项目根目录）：
  python backend/scripts/import_vault_table.py --user-id <uuid> --master-password '主密码'

默认读取 data/users/<user-id>/vault_import.json
"""

import argparse
import json
import os
import sys
import uuid
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

import vault_manager
from fastapi import HTTPException
from request_scope import bind_user

DEFAULT_USER_ID = "ac346855-4c26-43b9-8ebb-b3cea5f335a1"


def make_entry(name: str, hint: str) -> dict:
    now = datetime.now().isoformat()
    return {
        "id": str(uuid.uuid4()),
        "name": name,
        "notes": "",
        "created_at": now,
        "updated_at": now,
        "fields": [
            {"id": str(uuid.uuid4()), "label": "密码提示", "value": hint},
        ],
    }


def load_rows(user_dir: Path) -> list[tuple[str, str]]:
    import_path = user_dir / "vault_import.json"
    if not import_path.is_file():
        raise FileNotFoundError(f"未找到导入文件: {import_path}")
    data = json.loads(import_path.read_text(encoding="utf-8"))
    rows = data.get("rows") or []
    out: list[tuple[str, str]] = []
    for row in rows:
        name = (row.get("name") or "").strip()
        hint = (row.get("hint") or "").strip()
        if name and hint:
            out.append((name, hint))
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="从 vault_import.json 导入密码库")
    parser.add_argument("--user-id", default=DEFAULT_USER_ID, help="用户 UUID")
    parser.add_argument(
        "--master-password",
        default=os.environ.get("VAULT_MASTER_PASSWORD", ""),
        help="密码库主密码",
    )
    parser.add_argument("--replace", action="store_true", help="清空现有条目后导入")
    args = parser.parse_args()

    if not args.master_password:
        print("请提供主密码：--master-password 或环境变量 VAULT_MASTER_PASSWORD", file=sys.stderr)
        sys.exit(1)

    user_dir = ROOT / "data" / "users" / args.user_id
    if not user_dir.is_dir():
        print(f"用户目录不存在: {user_dir}", file=sys.stderr)
        sys.exit(1)

    try:
        import_rows = load_rows(user_dir)
    except (FileNotFoundError, json.JSONDecodeError, OSError) as exc:
        print(f"读取导入文件失败: {exc}", file=sys.stderr)
        sys.exit(1)

    bind_user(args.user_id, user_dir)

    blob = vault_manager._load_blob()
    if not blob:
        print("密码库尚未初始化，请先在应用中设置主密码。", file=sys.stderr)
        sys.exit(1)

    try:
        vault, key, salt = vault_manager._decrypt_blob(blob, args.master_password)
    except HTTPException as exc:
        print(f"解密失败: {exc.detail}", file=sys.stderr)
        sys.exit(1)

    if args.replace:
        vault["entries"] = []
    else:
        vault.setdefault("entries", [])

    existing_names = {e.get("name") for e in vault["entries"]}
    added = 0
    skipped = 0
    for name, hint in import_rows:
        if name in existing_names:
            skipped += 1
            continue
        entry = vault_manager._normalize_entry(make_entry(name, hint))
        vault["entries"].insert(0, entry)
        added += 1

    blob_out = vault_manager._encrypt_blob(vault, key, salt)
    vault_manager._save_blob(blob_out)
    print(
        f"完成：新增 {added} 条，跳过已存在 {skipped} 条，"
        f"当前共 {len(vault['entries'])} 条。"
    )


if __name__ == "__main__":
    main()

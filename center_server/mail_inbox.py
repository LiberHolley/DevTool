"""通过 IMAP 读取 SMTP 邮箱收件箱（复用 smtp_settings 中的登录凭证）。"""

import imaplib
import re
from email import policy
from email.header import decode_header, make_header
from email.parser import BytesParser
from typing import Any, Optional

from smtp_settings import get_settings

_IMAP_PORT_SSL = 993
_IMAP_TIMEOUT = 25


def _guess_imap_host(smtp_host: str) -> str:
    host = (smtp_host or "").strip().lower()
    if not host:
        return ""
    if host.startswith("smtp."):
        return "imap." + host[5:]
    if host.startswith("smtp"):
        return re.sub(r"^smtp", "imap", host, count=1)
    return f"imap.{host}" if "." in host else ""


def _imap_config(settings: Optional[dict] = None) -> dict:
    s = settings or get_settings()
    smtp_host = (s.get("host") or "").strip()
    imap_host = (s.get("imap_host") or "").strip() or _guess_imap_host(smtp_host)
    port = int(s.get("imap_port") or _IMAP_PORT_SSL)
    use_ssl = s.get("imap_use_ssl")
    if use_ssl is None:
        use_ssl = True
    return {
        "host": imap_host,
        "port": port,
        "use_ssl": bool(use_ssl),
        "user": (s.get("user") or "").strip(),
        "password": s.get("password") or "",
    }


def imap_ready(settings: Optional[dict] = None) -> bool:
    cfg = _imap_config(settings)
    return bool(cfg["host"] and cfg["user"] and cfg["password"])


def get_imap_admin_info(settings: Optional[dict] = None) -> dict:
    cfg = _imap_config(settings)
    smtp_host = (settings or get_settings()).get("host") or ""
    guess = _guess_imap_host(smtp_host)
    return {
        "imap_host": cfg["host"],
        "imap_host_guess": guess,
        "imap_port": cfg["port"],
        "imap_use_ssl": cfg["use_ssl"],
        "imap_ready": imap_ready(settings),
    }


def _decode_mime_header(value: str) -> str:
    if not value:
        return ""
    try:
        return str(make_header(decode_header(value)))
    except (TypeError, ValueError, UnicodeError):
        return value


def _extract_body(msg) -> tuple[str, str]:
    text_parts: list[str] = []
    html_parts: list[str] = []

    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_maintype() == "multipart":
                continue
            disp = (part.get("Content-Disposition") or "").lower()
            if "attachment" in disp:
                continue
            ctype = part.get_content_type()
            try:
                payload = part.get_content()
            except Exception:
                try:
                    payload = part.get_payload(decode=True)
                    charset = part.get_content_charset() or "utf-8"
                    payload = payload.decode(charset, errors="replace") if isinstance(payload, bytes) else str(payload or "")
                except Exception:
                    continue
            if not isinstance(payload, str):
                continue
            if ctype == "text/plain":
                text_parts.append(payload)
            elif ctype == "text/html":
                html_parts.append(payload)
    else:
        try:
            payload = msg.get_content()
        except Exception:
            payload = msg.get_payload(decode=True)
            if isinstance(payload, bytes):
                charset = msg.get_content_charset() or "utf-8"
                payload = payload.decode(charset, errors="replace")
        if isinstance(payload, str):
            if msg.get_content_type() == "text/html":
                html_parts.append(payload)
            else:
                text_parts.append(payload)

    return ("\n".join(text_parts).strip(), "\n".join(html_parts).strip())


def _connect_imap(cfg: dict):
    if not cfg["host"]:
        raise ValueError("无法推断 IMAP 服务器，请在配置中填写 SMTP 服务器或 IMAP 地址")
    if not cfg["user"] or not cfg["password"]:
        raise ValueError("请先配置登录邮箱与密码/授权码")

    if cfg["use_ssl"]:
        client = imaplib.IMAP4_SSL(cfg["host"], cfg["port"], timeout=_IMAP_TIMEOUT)
    else:
        client = imaplib.IMAP4(cfg["host"], cfg["port"], timeout=_IMAP_TIMEOUT)
    client.login(cfg["user"], cfg["password"])
    return client


def list_messages(*, mailbox: str = "INBOX", limit: int = 50) -> dict:
    limit = max(1, min(int(limit or 50), 200))
    cfg = _imap_config()
    client = _connect_imap(cfg)
    try:
        status, _ = client.select(mailbox, readonly=True)
        if status != "OK":
            raise ValueError(f"无法打开邮箱文件夹：{mailbox}")

        status, data = client.search(None, "ALL")
        if status != "OK":
            raise ValueError("读取邮件列表失败")

        raw_ids = (data[0] or b"").split()
        if not raw_ids:
            return {"mailbox": mailbox, "messages": [], "total": 0}

        uids = raw_ids[-limit:]
        uids.reverse()
        messages: list[dict[str, Any]] = []

        for uid in uids:
            uid_str = uid.decode() if isinstance(uid, bytes) else str(uid)
            status, fetched = client.fetch(uid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            if status != "OK" or not fetched:
                continue
            header_bytes = b""
            for item in fetched:
                if isinstance(item, tuple) and len(item) >= 2 and isinstance(item[1], bytes):
                    header_bytes = item[1]
                    break
            header_text = header_bytes.decode("utf-8", errors="replace")
            from_addr = ""
            subject = ""
            date_str = ""
            for line in header_text.splitlines():
                lower = line.lower()
                if lower.startswith("from:"):
                    from_addr = _decode_mime_header(line[5:].strip())
                elif lower.startswith("subject:"):
                    subject = _decode_mime_header(line[8:].strip())
                elif lower.startswith("date:"):
                    date_str = line[5:].strip()

            messages.append({
                "uid": uid_str,
                "from": from_addr,
                "subject": subject or "(无主题)",
                "date": date_str,
            })

        return {"mailbox": mailbox, "messages": messages, "total": len(raw_ids)}
    finally:
        try:
            client.logout()
        except Exception:
            pass


def get_message(uid: str, *, mailbox: str = "INBOX") -> dict:
    uid = (uid or "").strip()
    if not uid:
        raise ValueError("邮件 ID 无效")

    cfg = _imap_config()
    client = _connect_imap(cfg)
    try:
        status, _ = client.select(mailbox, readonly=True)
        if status != "OK":
            raise ValueError(f"无法打开邮箱文件夹：{mailbox}")

        status, fetched = client.fetch(uid.encode() if isinstance(uid, str) else uid, "(RFC822)")
        if status != "OK" or not fetched:
            raise ValueError("邮件不存在或已被删除")

        raw_email = b""
        for item in fetched:
            if isinstance(item, tuple) and len(item) >= 2 and isinstance(item[1], bytes):
                raw_email = item[1]
                break
        if not raw_email:
            raise ValueError("无法读取邮件内容")

        msg = BytesParser(policy=policy.default).parsebytes(raw_email)
        body_text, body_html = _extract_body(msg)
        to_addrs = _decode_mime_header(msg.get("To", ""))
        from_addr = _decode_mime_header(msg.get("From", ""))
        subject = _decode_mime_header(msg.get("Subject", "")) or "(无主题)"
        date_str = msg.get("Date", "")

        return {
            "uid": uid,
            "mailbox": mailbox,
            "from": from_addr,
            "to": to_addrs,
            "subject": subject,
            "date": date_str,
            "body_text": body_text,
            "body_html": body_html,
        }
    finally:
        try:
            client.logout()
        except Exception:
            pass

"""Rich file preview: Markdown, HTML, Office, PDF, archives, and more."""

import csv
import io
import json
import re
import tarfile
import zipfile
from html import escape
from pathlib import Path
from typing import Any, Callable

from fastapi import HTTPException

PREVIEW_MAX_BYTES = 512 * 1024
MAX_SHEET_ROWS = 250
MAX_SHEET_COLS = 40
MAX_ARCHIVE_ENTRIES = 500
MAX_PDF_PAGES = 40


def _resolve_file(path: str) -> Path:
    if not path or not str(path).strip():
        raise HTTPException(400, "缺少路径")
    target = Path(path).resolve()
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    if not target.is_file():
        raise HTTPException(400, "不是文件")
    return target


def _read_text_limited(target: Path) -> tuple[str, bool, int]:
    size = target.stat().st_size
    if size > PREVIEW_MAX_BYTES:
        raise HTTPException(400, f"文件超过 {PREVIEW_MAX_BYTES // 1024}KB，无法预览")
    raw = target.read_bytes()
    truncated = len(raw) > PREVIEW_MAX_BYTES
    if truncated:
        raw = raw[:PREVIEW_MAX_BYTES]
    if b"\x00" in raw[:8192]:
        raise HTTPException(400, "二进制文件无法以文本预览")
    try:
        content = raw.decode("utf-8")
    except UnicodeDecodeError:
        content = raw.decode("utf-8", errors="replace")
    return content, truncated, size


def _text_response(content: str, truncated: bool, size: int, hint: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "format": "text",
        "content": content,
        "truncated": truncated,
        "size": size,
    }
    if hint:
        out["hint"] = hint
    return out


def _html_response(html: str, size: int, truncated: bool = False, hint: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "format": "html",
        "content": html,
        "source": "office",
        "truncated": truncated,
        "size": size,
    }
    if hint:
        out["hint"] = hint
    return out


def _preview_markdown(target: Path) -> dict[str, Any]:
    content, truncated, size = _read_text_limited(target)
    return {
        "format": "markdown",
        "content": content,
        "truncated": truncated,
        "size": size,
    }


def _preview_html_file(target: Path) -> dict[str, Any]:
    content, truncated, size = _read_text_limited(target)
    return {
        "format": "html",
        "content": content,
        "source": "file",
        "truncated": truncated,
        "size": size,
    }


def _preview_json(target: Path) -> dict[str, Any]:
    content, truncated, size = _read_text_limited(target)
    try:
        parsed = json.loads(content)
        pretty = json.dumps(parsed, indent=2, ensure_ascii=False)
        return _text_response(pretty, truncated, size)
    except json.JSONDecodeError:
        return _text_response(content, truncated, size, "JSON 格式无效，显示原始内容")


def _preview_docx(target: Path) -> dict[str, Any]:
    try:
        import mammoth
    except ImportError:
        raise HTTPException(500, "预览 .docx 需要安装 mammoth：pip install mammoth")
    try:
        with target.open("rb") as f:
            result = mammoth.convert_to_html(f)
        html = result.value or "<p>（空文档）</p>"
        hint = "；".join(str(w) for w in result.messages[:3]) or None
        return _html_response(html, target.stat().st_size, hint=hint)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 Word 文档: {exc}") from exc


def _table_html(rows: list[list[str]], truncated_rows: bool, truncated_cols: bool) -> str:
    if not rows:
        return "<p class=\"files-preview-hint\">（空表格）</p>"
    parts = ["<div class=\"files-preview-sheet-wrap\"><table class=\"files-preview-sheet\">"]
    for i, row in enumerate(rows):
        tag = "th" if i == 0 else "td"
        parts.append("<tr>")
        for cell in row:
            parts.append(f"<{tag}>{escape(cell)}</{tag}>")
        parts.append("</tr>")
    parts.append("</table></div>")
    hints: list[str] = []
    if truncated_rows:
        hints.append(f"仅显示前 {MAX_SHEET_ROWS} 行")
    if truncated_cols:
        hints.append(f"仅显示前 {MAX_SHEET_COLS} 列")
    if hints:
        parts.append(f"<p class=\"files-preview-hint\">{'；'.join(hints)}</p>")
    return "".join(parts)


def _preview_xlsx(target: Path) -> dict[str, Any]:
    try:
        from openpyxl import load_workbook
    except ImportError:
        raise HTTPException(500, "预览 Excel 需要安装 openpyxl：pip install openpyxl")
    try:
        wb = load_workbook(target, read_only=True, data_only=True)
        ws = wb.active
        rows: list[list[str]] = []
        truncated_rows = False
        truncated_cols = False
        max_col = 0
        for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
            if r_idx >= MAX_SHEET_ROWS:
                truncated_rows = True
                break
            cells = []
            for c_idx, val in enumerate(row):
                if c_idx >= MAX_SHEET_COLS:
                    truncated_cols = True
                    break
                cells.append("" if val is None else str(val))
            max_col = max(max_col, len(cells))
            rows.append(cells)
        wb.close()
        if rows and max_col:
            for row in rows:
                while len(row) < max_col:
                    row.append("")
        html = _table_html(rows, truncated_rows, truncated_cols)
        return _html_response(html, target.stat().st_size, truncated_rows or truncated_cols)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 Excel 文件: {exc}") from exc


def _preview_xls(target: Path) -> dict[str, Any]:
    try:
        import xlrd
    except ImportError:
        raise HTTPException(500, "预览 .xls 需要安装 xlrd：pip install xlrd")
    try:
        book = xlrd.open_workbook(target)
        sheet = book.sheet_by_index(0)
        truncated_rows = sheet.nrows > MAX_SHEET_ROWS
        truncated_cols = sheet.ncols > MAX_SHEET_COLS
        rows: list[list[str]] = []
        for r in range(min(sheet.nrows, MAX_SHEET_ROWS)):
            row: list[str] = []
            for c in range(min(sheet.ncols, MAX_SHEET_COLS)):
                val = sheet.cell_value(r, c)
                row.append("" if val == "" else str(val))
            rows.append(row)
        html = _table_html(rows, truncated_rows, truncated_cols)
        return _html_response(html, target.stat().st_size, truncated_rows or truncated_cols)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 Excel 文件: {exc}") from exc


def _preview_pptx(target: Path) -> dict[str, Any]:
    try:
        from pptx import Presentation
    except ImportError:
        raise HTTPException(500, "预览 .pptx 需要安装 python-pptx：pip install python-pptx")
    try:
        prs = Presentation(target)
        parts = ["<div class=\"files-pptx-preview\">"]
        for i, slide in enumerate(prs.slides, 1):
            texts: list[str] = []
            for shape in slide.shapes:
                text = getattr(shape, "text", "") or ""
                if text.strip():
                    texts.append(text.strip())
            if not texts:
                continue
            parts.append(f"<section class=\"files-pptx-slide\"><h4>幻灯片 {i}</h4>")
            for text in texts:
                parts.append(f"<p>{escape(text)}</p>")
            parts.append("</section>")
        parts.append("</div>")
        html = "".join(parts)
        if html == "<div class=\"files-pptx-preview\"></div>":
            html = "<p class=\"files-preview-hint\">未找到可显示的文本</p>"
        return _html_response(html, target.stat().st_size)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 PowerPoint 文件: {exc}") from exc


def _preview_csv(target: Path) -> dict[str, Any]:
    content, truncated, size = _read_text_limited(target)
    try:
        sample = content[:4096]
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(io.StringIO(content), dialect)
    rows: list[list[str]] = []
    truncated_rows = False
    truncated_cols = False
    for i, row in enumerate(reader):
        if i >= MAX_SHEET_ROWS:
            truncated_rows = True
            break
        if len(row) > MAX_SHEET_COLS:
            truncated_cols = True
            row = row[:MAX_SHEET_COLS]
        rows.append(row)
    html = _table_html(rows, truncated_rows, truncated_cols)
    return _html_response(html, size, truncated or truncated_rows or truncated_cols)


def _preview_rtf(target: Path) -> dict[str, Any]:
    try:
        from striprtf.striprtf import rtf_to_text
    except ImportError:
        raise HTTPException(500, "预览 RTF 需要安装 striprtf：pip install striprtf")
    try:
        raw = target.read_bytes()
        if len(raw) > PREVIEW_MAX_BYTES:
            raise HTTPException(400, f"文件超过 {PREVIEW_MAX_BYTES // 1024}KB，无法预览")
        text = rtf_to_text(raw.decode("utf-8", errors="replace"))
        parts = [f"<p>{escape(line)}</p>" for line in text.splitlines() if line.strip()]
        html = "<div class=\"files-rtf-preview\">" + (
            "".join(parts) if parts else "<p class=\"files-preview-hint\">（空文档）</p>"
        ) + "</div>"
        return _html_response(html, target.stat().st_size)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, f"无法预览 RTF 文件: {exc}") from exc


def _preview_odt(target: Path) -> dict[str, Any]:
    try:
        from odf.opendocument import load
        from odf import text, teletype
    except ImportError:
        raise HTTPException(500, "预览 ODT 需要安装 odfpy：pip install odfpy")
    try:
        doc = load(target)
        parts = []
        for para in doc.getElementsByType(text.P):
            t = teletype.extractText(para).strip()
            if t:
                parts.append(f"<p>{escape(t)}</p>")
        html = "<div class=\"files-odf-preview\">" + (
            "".join(parts) if parts else "<p class=\"files-preview-hint\">（空文档）</p>"
        ) + "</div>"
        return _html_response(html, target.stat().st_size)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 ODT 文件: {exc}") from exc


def _preview_ods(target: Path) -> dict[str, Any]:
    try:
        from odf.opendocument import load
        from odf.table import Table, TableRow, TableCell
        from odf import teletype
    except ImportError:
        raise HTTPException(500, "预览 ODS 需要安装 odfpy：pip install odfpy")
    try:
        doc = load(target)
        tables = doc.getElementsByType(Table)
        if not tables:
            return _html_response("<p class=\"files-preview-hint\">（空表格）</p>", target.stat().st_size)
        table = tables[0]
        rows: list[list[str]] = []
        truncated_rows = False
        truncated_cols = False
        for r_idx, row in enumerate(table.getElementsByType(TableRow)):
            if r_idx >= MAX_SHEET_ROWS:
                truncated_rows = True
                break
            cells: list[str] = []
            for c_idx, cell in enumerate(row.getElementsByType(TableCell)):
                if c_idx >= MAX_SHEET_COLS:
                    truncated_cols = True
                    break
                cells.append(teletype.extractText(cell).strip())
            rows.append(cells)
        html = _table_html(rows, truncated_rows, truncated_cols)
        return _html_response(html, target.stat().st_size, truncated_rows or truncated_cols)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 ODS 文件: {exc}") from exc


def _preview_odp(target: Path) -> dict[str, Any]:
    try:
        from odf.opendocument import load
        from odf import text, teletype
    except ImportError:
        raise HTTPException(500, "预览 ODP 需要安装 odfpy：pip install odfpy")
    try:
        doc = load(target)
        parts = ["<div class=\"files-pptx-preview\">"]
        slide = 0
        for para in doc.getElementsByType(text.P):
            t = teletype.extractText(para).strip()
            if not t:
                continue
            slide += 1
            parts.append(f"<section class=\"files-pptx-slide\"><p>{escape(t)}</p></section>")
        parts.append("</div>")
        html = "".join(parts)
        if slide == 0:
            html = "<p class=\"files-preview-hint\">未找到可显示的文本</p>"
        return _html_response(html, target.stat().st_size)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 ODP 文件: {exc}") from exc


def _strip_html_tags(raw: str) -> str:
    return re.sub(r"<[^>]+>", "", raw)


def _preview_epub(target: Path) -> dict[str, Any]:
    try:
        import ebooklib
        from ebooklib import epub
    except ImportError:
        raise HTTPException(500, "预览 EPUB 需要安装 ebooklib：pip install ebooklib")
    try:
        book = epub.read_epub(str(target))
        parts = ["<div class=\"files-epub-preview\">"]
        count = 0
        for item in book.get_items():
            if item.get_type() != ebooklib.ITEM_DOCUMENT:
                continue
            count += 1
            if count > 30:
                break
            body = item.get_content().decode("utf-8", errors="replace")
            text = _strip_html_tags(body).strip()
            if not text:
                continue
            snippet = text[:4000] + ("…" if len(text) > 4000 else "")
            parts.append(f"<section class=\"files-epub-chapter\"><h4>章节 {count}</h4>")
            parts.append(f"<p>{escape(snippet)}</p></section>")
        parts.append("</div>")
        html = "".join(parts)
        truncated = count > 30
        if count == 0:
            html = "<p class=\"files-preview-hint\">未找到可显示的文本</p>"
        return _html_response(html, target.stat().st_size, truncated, "仅显示前 30 个章节" if truncated else None)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 EPUB 文件: {exc}") from exc


def _archive_list_html(names: list[str], truncated: bool) -> str:
    items = "".join(f"<li>{escape(n)}</li>" for n in names)
    hint = f"<p class=\"files-preview-hint\">仅显示前 {MAX_ARCHIVE_ENTRIES} 项</p>" if truncated else ""
    return f"<div class=\"files-archive-preview\"><ul class=\"files-archive-list\">{items}</ul>{hint}</div>"


def _preview_zip(target: Path) -> dict[str, Any]:
    try:
        with zipfile.ZipFile(target) as zf:
            names = zf.namelist()
        truncated = len(names) > MAX_ARCHIVE_ENTRIES
        if truncated:
            names = names[:MAX_ARCHIVE_ENTRIES]
        return _html_response(_archive_list_html(names, truncated), target.stat().st_size, truncated)
    except Exception as exc:
        raise HTTPException(400, f"无法预览压缩包: {exc}") from exc


def _preview_tar(target: Path) -> dict[str, Any]:
    try:
        with tarfile.open(target) as tf:
            names = tf.getnames()
        truncated = len(names) > MAX_ARCHIVE_ENTRIES
        if truncated:
            names = names[:MAX_ARCHIVE_ENTRIES]
        return _html_response(_archive_list_html(names, truncated), target.stat().st_size, truncated)
    except Exception as exc:
        raise HTTPException(400, f"无法预览压缩包: {exc}") from exc


def _preview_pdf(target: Path) -> dict[str, Any]:
    size = target.stat().st_size
    if size > 32 * 1024 * 1024:
        raise HTTPException(400, "PDF 超过 32MB，请用系统程序打开")
    return {
        "format": "pdf",
        "size": size,
        "hint": "使用内置 PDF 查看器；复杂排版请用系统程序打开",
    }


def _preview_pdf_text(target: Path) -> dict[str, Any]:
    try:
        from pypdf import PdfReader
    except ImportError:
        raise HTTPException(500, "PDF 文本提取需要安装 pypdf：pip install pypdf")
    try:
        reader = PdfReader(str(target))
        truncated = len(reader.pages) > MAX_PDF_PAGES
        parts = ["<div class=\"files-pdf-text-preview\">"]
        for i, page in enumerate(reader.pages[:MAX_PDF_PAGES]):
            text = (page.extract_text() or "").strip()
            if not text:
                continue
            parts.append(f"<section class=\"files-pdf-page\"><h4>第 {i + 1} 页</h4>")
            parts.append(f"<pre class=\"files-preview-text-inline\">{escape(text)}</pre></section>")
        parts.append("</div>")
        html = "".join(parts)
        if html == "<div class=\"files-pdf-text-preview\"></div>":
            html = "<p class=\"files-preview-hint\">未能提取文本，请使用 PDF 查看或系统程序打开</p>"
        hint = f"仅显示前 {MAX_PDF_PAGES} 页文本" if truncated else None
        return _html_response(html, target.stat().st_size, truncated, hint)
    except Exception as exc:
        raise HTTPException(400, f"无法预览 PDF: {exc}") from exc


_EXT_HANDLERS: dict[str, Callable[[Path], dict[str, Any]]] = {
    ".md": _preview_markdown,
    ".markdown": _preview_markdown,
    ".html": _preview_html_file,
    ".htm": _preview_html_file,
    ".json": _preview_json,
    ".docx": _preview_docx,
    ".xlsx": _preview_xlsx,
    ".xlsm": _preview_xlsx,
    ".xls": _preview_xls,
    ".pptx": _preview_pptx,
    ".csv": _preview_csv,
    ".rtf": _preview_rtf,
    ".odt": _preview_odt,
    ".ods": _preview_ods,
    ".odp": _preview_odp,
    ".epub": _preview_epub,
    ".zip": _preview_zip,
    ".tar": _preview_tar,
    ".tgz": _preview_tar,
    ".gz": _preview_tar,
    ".bz2": _preview_tar,
    ".xz": _preview_tar,
    ".pdf": _preview_pdf,
}


def list_preview_extensions() -> list[str]:
    return sorted(_EXT_HANDLERS.keys())


def preview_file(path: str) -> dict[str, Any]:
    target = _resolve_file(path)
    ext = target.suffix.lower()
    name_lower = target.name.lower()

    if ext in _EXT_HANDLERS:
        return _EXT_HANDLERS[ext](target)

    if name_lower.endswith(".tar.gz") or name_lower.endswith(".tar.bz2") or name_lower.endswith(".tar.xz"):
        return _preview_tar(target)

    try:
        content, truncated, size = _read_text_limited(target)
        return _text_response(content, truncated, size)
    except HTTPException:
        raise HTTPException(
            400,
            f"无法预览此格式（可双击或用系统程序打开）: {ext or '无扩展名'}",
        ) from None

"""DevTool - Local development assistant backend."""

import json
import os
import subprocess
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent
DATA_DIR = ROOT_DIR / "data"
NOTES_FILE = DATA_DIR / "notes.json"
FRONTEND_DIR = ROOT_DIR / "frontend"

DATA_DIR.mkdir(exist_ok=True)

app = FastAPI(title="DevTool", description="本地开发助手")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Models ---

class CommandRequest(BaseModel):
    command: str
    cwd: Optional[str] = None
    timeout: int = Field(default=30, ge=1, le=300)


class NoteCreate(BaseModel):
    title: str
    content: str = ""
    tags: list[str] = []


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[list[str]] = None


# --- Notes storage ---

def _load_notes() -> list[dict]:
    if not NOTES_FILE.exists():
        return []
    with open(NOTES_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def _save_notes(notes: list[dict]) -> None:
    with open(NOTES_FILE, "w", encoding="utf-8") as f:
        json.dump(notes, f, ensure_ascii=False, indent=2)


# --- API Routes ---

@app.get("/api/health")
def health():
    return {"status": "ok", "version": "0.1.0"}


@app.post("/api/exec")
def exec_command(req: CommandRequest):
    cwd = req.cwd or str(Path.home())
    if not os.path.isdir(cwd):
        raise HTTPException(400, f"工作目录不存在: {cwd}")

    try:
        result = subprocess.run(
            req.command,
            shell=True,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=req.timeout,
            encoding="utf-8",
            errors="replace",
        )
        return {
            "stdout": result.stdout,
            "stderr": result.stderr,
            "exit_code": result.returncode,
            "cwd": cwd,
        }
    except subprocess.TimeoutExpired:
        raise HTTPException(408, f"命令超时 ({req.timeout}s)")
    except Exception as e:
        raise HTTPException(500, str(e))


@app.get("/api/files")
def list_files(path: str = ""):
    target = Path(path).resolve() if path else Path.home()
    if not target.exists():
        raise HTTPException(404, f"路径不存在: {target}")
    if not target.is_dir():
        raise HTTPException(400, "路径不是目录")

    entries = []
    try:
        for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            try:
                stat = item.stat()
                entries.append({
                    "name": item.name,
                    "path": str(item),
                    "is_dir": item.is_dir(),
                    "size": stat.st_size if item.is_file() else None,
                    "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
                })
            except PermissionError:
                entries.append({
                    "name": item.name,
                    "path": str(item),
                    "is_dir": item.is_dir(),
                    "size": None,
                    "modified": None,
                    "error": "无权限",
                })
    except PermissionError:
        raise HTTPException(403, f"无权限访问: {target}")

    return {
        "path": str(target),
        "parent": str(target.parent) if target.parent != target else None,
        "entries": entries,
    }


@app.get("/api/notes")
def get_notes():
    return _load_notes()


@app.post("/api/notes")
def create_note(note: NoteCreate):
    notes = _load_notes()
    new_note = {
        "id": str(uuid.uuid4()),
        "title": note.title,
        "content": note.content,
        "tags": note.tags,
        "created_at": datetime.now().isoformat(),
        "updated_at": datetime.now().isoformat(),
    }
    notes.insert(0, new_note)
    _save_notes(notes)
    return new_note


@app.put("/api/notes/{note_id}")
def update_note(note_id: str, update: NoteUpdate):
    notes = _load_notes()
    for note in notes:
        if note["id"] == note_id:
            if update.title is not None:
                note["title"] = update.title
            if update.content is not None:
                note["content"] = update.content
            if update.tags is not None:
                note["tags"] = update.tags
            note["updated_at"] = datetime.now().isoformat()
            _save_notes(notes)
            return note
    raise HTTPException(404, "笔记不存在")


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: str):
    notes = _load_notes()
    filtered = [n for n in notes if n["id"] != note_id]
    if len(filtered) == len(notes):
        raise HTTPException(404, "笔记不存在")
    _save_notes(filtered)
    return {"ok": True}


# Serve frontend
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="info")

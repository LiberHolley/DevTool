"""Customer-facing help document (Markdown) for the dashboard."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
USER_GUIDE_PATH = ROOT_DIR / "docs" / "user-guide.md"


def get_user_guide() -> dict:
    rel = "docs/user-guide.md"
    if not USER_GUIDE_PATH.is_file():
        return {
            "content": "",
            "source_file": rel,
            "missing": True,
        }
    try:
        content = USER_GUIDE_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return {
            "content": "",
            "source_file": rel,
            "missing": True,
            "error": str(e),
        }
    return {
        "content": content,
        "source_file": rel,
        "missing": False,
    }

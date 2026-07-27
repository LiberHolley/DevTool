"""Project kanban boards — tabs, columns, cards (per project)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException

import data_layout
import user_manager

DEFAULT_COLUMNS = [
    {"title": "默认", "order": 0},
]
MAX_BOARD_COLUMNS = 5

VALID_PRIORITIES = {"1", "2", "3", "4", "5"}
_LEGACY_PRIORITY_MAP = {
    "low": "1",
    "medium": "3",
    "high": "4",
    "urgent": "5",
}


def _normalize_priority(priority: Any, default: str = "1") -> str:
    if priority is None:
        return default
    raw = str(priority).strip().lower()
    if raw in VALID_PRIORITIES:
        return raw
    if raw in _LEGACY_PRIORITY_MAP:
        return _LEGACY_PRIORITY_MAP[raw]
    if raw.isdigit():
        n = int(raw)
        if 1 <= n <= 5:
            return str(n)
    return default


def _actor_name(session_user_id: Optional[str]) -> str:
    if not session_user_id:
        return ""
    user = user_manager.get_public_user_by_id(session_user_id)
    if not user:
        return ""
    return (user.get("name") or "").strip()


def _cards_in_column(board: dict[str, Any], column_id: str) -> list[dict[str, Any]]:
    return [
        c
        for c in board.get("cards") or []
        if isinstance(c, dict) and c.get("column_id") == column_id
    ]


def _next_card_order(board: dict[str, Any], column_id: str) -> int:
    orders = [int(c.get("order") or 0) for c in _cards_in_column(board, column_id)]
    return (max(orders) if orders else 0) + 1000


def _parse_card_numeric_id(card_id: Any) -> Optional[int]:
    if card_id is None:
        return None
    if isinstance(card_id, int) and card_id > 0:
        return card_id
    raw = str(card_id).strip()
    if raw.startswith("#"):
        raw = raw[1:].strip()
    if raw.isdigit():
        num = int(raw)
        return num if num > 0 else None
    return None


def _collect_used_card_numbers(board: dict[str, Any]) -> set[int]:
    used: set[int] = set()
    for card in board.get("cards") or []:
        if not isinstance(card, dict):
            continue
        num = _parse_card_numeric_id(card.get("id"))
        if num is not None:
            used.add(num)
    return used


def next_card_number(board: dict[str, Any]) -> int:
    """Smallest unused positive integer card id within a board."""
    used = _collect_used_card_numbers(board)
    num = 1
    while num in used:
        num += 1
    return num


def format_card_id_display(card_id: Any) -> str:
    num = _parse_card_numeric_id(card_id)
    if num is not None:
        return f"# {num}"
    return str(card_id or "—")


def _boards_path(project_id: str):
    return data_layout.project_boards_path(project_id)


def _now() -> str:
    return datetime.now().isoformat()


def _load_store(project_id: str) -> dict[str, Any]:
    return data_layout.load_project_boards(project_id)


def _save_store(project_id: str, store: dict[str, Any]) -> None:
    data_layout.save_project_boards(project_id, store)


def _find_board(store: dict[str, Any], board_id: str) -> Optional[dict[str, Any]]:
    for board in store.get("boards") or []:
        if isinstance(board, dict) and board.get("id") == board_id:
            return board
    return None


def _default_columns() -> list[dict[str, Any]]:
    cols: list[dict[str, Any]] = []
    for idx, item in enumerate(DEFAULT_COLUMNS):
        cols.append(
            {
                "id": str(uuid.uuid4()),
                "title": item["title"],
                "order": item["order"],
                "is_default": idx == 0,
            }
        )
    return cols


def _sorted_columns(columns: list[dict]) -> list[dict[str, Any]]:
    return sorted(
        [c for c in columns if isinstance(c, dict)],
        key=lambda c: c.get("order", 0),
    )


def _apply_default_column_flags(columns: list[dict]) -> None:
    valid = [c for c in columns if isinstance(c, dict)]
    if not valid:
        return
    if not any(c.get("is_default") for c in valid):
        sorted_cols = _sorted_columns(valid)
        if sorted_cols:
            sorted_cols[0]["is_default"] = True
    defaults = [c for c in valid if c.get("is_default")]
    if len(defaults) != 1:
        for c in valid:
            c["is_default"] = False
        sorted_cols = _sorted_columns(valid)
        if sorted_cols:
            sorted_cols[0]["is_default"] = True


def _default_column_id(columns: list[dict], board: Optional[dict[str, Any]] = None) -> str:
    _apply_default_column_flags(columns)
    for col in columns:
        if col.get("is_default") and col.get("id"):
            return str(col["id"])
    if board:
        old_cols = _sorted_columns(board.get("columns") or [])
        for col in old_cols:
            if col.get("is_default") and col.get("id"):
                cid = str(col["id"])
                if any(str(c.get("id")) == cid for c in columns):
                    return cid
    sorted_cols = _sorted_columns(columns)
    if not sorted_cols:
        raise HTTPException(400, "至少保留一列")
    return str(sorted_cols[0]["id"])


def _is_default_column(board: dict[str, Any], column_id: str) -> bool:
    cols = board.get("columns") or []
    _apply_default_column_flags(cols)
    for col in cols:
        if isinstance(col, dict) and col.get("id") == column_id:
            return bool(col.get("is_default"))
    sorted_cols = _sorted_columns(cols)
    return bool(sorted_cols and sorted_cols[0].get("id") == column_id)


def _pin_default_column_first(columns: list[dict[str, Any]]) -> None:
    _apply_default_column_flags(columns)
    default_col = next((c for c in columns if c.get("is_default")), None)
    if not default_col:
        return
    default_id = default_col.get("id")
    rest = [c for c in columns if c.get("id") != default_id]
    rest.sort(key=lambda c: c.get("order", 0))
    columns[:] = [default_col, *rest]
    for i, col in enumerate(columns):
        col["order"] = i


def _normalize_columns(columns: list[dict]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for idx, col in enumerate(columns):
        if not isinstance(col, dict):
            continue
        title = (col.get("title") or "").strip()
        if not title:
            raise HTTPException(400, "列名不能为空")
        normalized.append(
            {
                "id": col.get("id") or str(uuid.uuid4()),
                "title": title,
                "order": col.get("order", idx),
                "is_default": bool(col.get("is_default")),
            }
        )
    if not normalized:
        raise HTTPException(400, "至少保留一列")
    if len(normalized) > MAX_BOARD_COLUMNS:
        raise HTTPException(400, f"看板最多 {MAX_BOARD_COLUMNS} 列")
    normalized.sort(key=lambda c: c.get("order", 0))
    for i, col in enumerate(normalized):
        col["order"] = i
    _pin_default_column_first(normalized)
    return normalized


def _board_payload(board: dict[str, Any], project_id: str) -> dict[str, Any]:
    payload = {**board, "project_id": project_id}
    cols = payload.get("columns")
    if isinstance(cols, list):
        _pin_default_column_first(cols)
    return payload


def _new_board_dict(title: str = "默认看板") -> dict[str, Any]:
    now = _now()
    return {
        "id": str(uuid.uuid4()),
        "title": (title or "默认看板").strip() or "默认看板",
        "columns": _default_columns(),
        "cards": [],
        "created_at": now,
        "updated_at": now,
    }


def ensure_default_board(project_id: str, title: str = "默认看板") -> None:
    """Create one default board when a project has none (e.g. new project)."""
    store = _load_store(project_id)
    boards = store.get("boards") or []
    if boards:
        return
    store["boards"] = [_new_board_dict(title)]
    _save_store(project_id, store)


def get_boards(project_id: str) -> dict[str, Any]:
    store = _load_store(project_id)
    boards = store.get("boards") or []
    return {
        "boards": [_board_payload(b, project_id) for b in boards if isinstance(b, dict)],
    }


def create_board(
    project_id: str,
    title: str = "新看板",
    expected_revision: Optional[int] = None,
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _new_board_dict(title or "新看板")
    board["title"] = (title or "新看板").strip() or "新看板"
    boards = store.setdefault("boards", [])
    boards.append(board)
    _save_store(project_id, store)
    return {
        **_board_payload(board, project_id),
        "revision": write_guard.json_file_revision(path),
    }


def rename_board(
    project_id: str,
    board_id: str,
    title: str,
    expected_revision: Optional[int] = None,
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")
    board["title"] = (title or "").strip() or board.get("title") or "未命名看板"
    board["updated_at"] = _now()
    _save_store(project_id, store)
    return {
        **_board_payload(board, project_id),
        "revision": write_guard.json_file_revision(path),
    }


def delete_board(
    project_id: str,
    board_id: str,
    password: str,
    session_user_id: str,
    expected_revision: Optional[int] = None,
) -> dict[str, Any]:
    import write_guard

    user_manager.verify_session_user_password(session_user_id, password or "")

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    boards = store.get("boards") or []
    filtered = [b for b in boards if isinstance(b, dict) and b.get("id") != board_id]
    if len(filtered) == len(boards):
        raise HTTPException(404, "看板不存在")
    store["boards"] = filtered
    _save_store(project_id, store)
    return {"ok": True, "revision": write_guard.json_file_revision(path)}


def update_board_columns(
    project_id: str,
    board_id: str,
    columns: list[dict],
    expected_revision: Optional[int] = None,
    removed_column_actions: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")

    new_columns = _normalize_columns(columns)
    old_ids = {c["id"] for c in board.get("columns") or [] if isinstance(c, dict) and c.get("id")}
    new_ids = {c["id"] for c in new_columns}
    removed = old_ids - new_ids

    action_map: dict[str, str] = {}
    for item in removed_column_actions or []:
        if not isinstance(item, dict):
            continue
        cid = str(item.get("column_id") or "").strip()
        action = str(item.get("card_action") or "move").strip()
        if cid and action in ("move", "delete_cards"):
            action_map[cid] = action

    for cid in removed:
        if _is_default_column(board, cid):
            raise HTTPException(400, "默认列不可删除")

    if removed:
        default_col_id = _default_column_id(new_columns, board)
        cards = board.get("cards") or []
        kept_cards: list[dict[str, Any]] = []
        for card in cards:
            if not isinstance(card, dict):
                continue
            col_id = card.get("column_id")
            if col_id not in removed:
                kept_cards.append(card)
                continue
            action = action_map.get(col_id, "move")
            if action == "delete_cards":
                continue
            card["column_id"] = default_col_id
            card["updated_at"] = _now()
            kept_cards.append(card)
        board["cards"] = kept_cards

    board["columns"] = new_columns
    board["updated_at"] = _now()
    _save_store(project_id, store)
    return {
        **_board_payload(board, project_id),
        "revision": write_guard.json_file_revision(path),
    }


def _find_card(board: dict[str, Any], card_id: str) -> Optional[dict[str, Any]]:
    target = str(card_id).strip()
    for card in board.get("cards") or []:
        if not isinstance(card, dict):
            continue
        cid = card.get("id")
        if cid is None:
            continue
        if str(cid) == target:
            return card
        num = _parse_card_numeric_id(cid)
        if num is not None and str(num) == target:
            return card
    return None


def _validate_column_id(board: dict[str, Any], column_id: str) -> None:
    for col in board.get("columns") or []:
        if isinstance(col, dict) and col.get("id") == column_id:
            return
    raise HTTPException(400, "无效的阶段列")


def create_card(
    project_id: str,
    board_id: str,
    *,
    title: str = "",
    column_id: str,
    priority: str = "1",
    assignee: str = "",
    details: str = "",
    due_at: Optional[str] = None,
    expected_revision: Optional[int] = None,
    actor_name: str = "",
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")

    columns = board.get("columns") or []
    if not column_id and columns:
        column_id = columns[0].get("id", "")
    _validate_column_id(board, column_id)

    pri = _normalize_priority(priority)
    actor = (actor_name or "").strip()

    now = _now()
    card_num = next_card_number(board)
    card = {
        "id": str(card_num),
        "title": (title or "").strip(),
        "column_id": column_id,
        "priority": pri,
        "assignee": (assignee or "").strip(),
        "details": details or "",
        "due_at": due_at or None,
        "order": _next_card_order(board, column_id),
        "created_at": now,
        "updated_at": now,
        "updated_by": actor,
    }
    board.setdefault("cards", []).append(card)
    board["updated_at"] = now
    _save_store(project_id, store)
    return {
        **card,
        "board_id": board_id,
        "project_id": project_id,
        "revision": write_guard.json_file_revision(path),
    }


def update_card(
    project_id: str,
    board_id: str,
    card_id: str,
    *,
    title: Optional[str] = None,
    column_id: Optional[str] = None,
    priority: Optional[str] = None,
    assignee: Optional[str] = None,
    details: Optional[str] = None,
    due_at: Optional[str] = None,
    clear_due_at: bool = False,
    expected_revision: Optional[int] = None,
    actor_name: str = "",
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")
    if str(card_id).strip().lower() == "reorder":
        raise HTTPException(
            409,
            detail={
                "code": "reorder_route_missing",
                "message": "卡片排序接口未生效，请重启 DevTool 服务后重试",
            },
        )
    card = _find_card(board, card_id)
    if not card:
        raise HTTPException(404, "卡片不存在")

    if title is not None:
        card["title"] = title.strip()
    if column_id is not None:
        _validate_column_id(board, column_id)
        card["column_id"] = column_id
    if priority is not None:
        card["priority"] = _normalize_priority(priority)
    if assignee is not None:
        card["assignee"] = assignee.strip()
    if details is not None:
        card["details"] = details
    if clear_due_at:
        card["due_at"] = None
    elif due_at is not None:
        card["due_at"] = due_at or None

    actor = (actor_name or "").strip()
    if actor:
        card["updated_by"] = actor

    card["updated_at"] = _now()
    board["updated_at"] = _now()
    _save_store(project_id, store)
    return {
        **card,
        "board_id": board_id,
        "project_id": project_id,
        "revision": write_guard.json_file_revision(path),
    }


def delete_card(
    project_id: str,
    board_id: str,
    card_id: str,
    expected_revision: Optional[int] = None,
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")
    cards = board.get("cards") or []
    filtered = [c for c in cards if isinstance(c, dict) and c.get("id") != card_id]
    if len(filtered) == len(cards):
        raise HTTPException(404, "卡片不存在")
    board["cards"] = filtered
    board["updated_at"] = _now()
    _save_store(project_id, store)
    return {"ok": True, "revision": write_guard.json_file_revision(path)}


def reorder_cards(
    project_id: str,
    board_id: str,
    items: list[dict],
    expected_revision: Optional[int] = None,
    actor_name: str = "",
) -> dict[str, Any]:
    import write_guard

    path = _boards_path(project_id)
    write_guard.assert_json_revision(path, expected_revision)
    store = _load_store(project_id)
    board = _find_board(store, board_id)
    if not board:
        raise HTTPException(404, "看板不存在")

    actor = (actor_name or "").strip()
    now = _now()
    touched = False
    for item in items:
        if not isinstance(item, dict):
            continue
        card_id = str(item.get("id", "")).strip()
        column_id = str(item.get("column_id", "")).strip()
        if not card_id or not column_id:
            continue
        order = item.get("order")
        if order is None:
            continue
        card = _find_card(board, card_id)
        if not card:
            raise HTTPException(404, "卡片不存在")
        _validate_column_id(board, column_id)
        card["column_id"] = column_id
        card["order"] = int(order)
        card["updated_at"] = now
        if actor:
            card["updated_by"] = actor
        touched = True

    if touched:
        board["updated_at"] = now
        _save_store(project_id, store)
    return {
        **_board_payload(board, project_id),
        "revision": write_guard.json_file_revision(path),
    }

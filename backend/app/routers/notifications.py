from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from ..db import db, now
from ..deps import current_user

router = APIRouter(prefix="/api/notifications", tags=["notifications"])

DEFAULT_PREFS = {
    "task": {"toast": True, "desktop": True, "sound": True},
    "approval": {"toast": True, "desktop": True, "sound": True},
    "agent": {"toast": True, "desktop": False, "sound": True},
    "provider": {"toast": True, "desktop": True, "sound": False},
    "backup": {"toast": True, "desktop": True, "sound": False},
    "storage": {"toast": True, "desktop": True, "sound": True},
    "system": {"toast": True, "desktop": False, "sound": True},
}

NOTIFICATION_LIMIT = 200


class NotificationPrefsIn(BaseModel):
    prefs: dict[str, Any]


def _default_prefs() -> dict[str, Any]:
    return json.loads(json.dumps(DEFAULT_PREFS))


async def _get_prefs() -> dict[str, Any]:
    val = await db.get_setting("notification_prefs")
    if not val:
        return _default_prefs()
    try:
        parsed = json.loads(val)
        if isinstance(parsed, dict):
            return parsed
    except Exception:  # noqa: BLE001
        pass
    return _default_prefs()


@router.get("")
async def list_notifications(
    category: str | None = None,
    level: str | None = None,
    unread: bool | None = None,
    limit: int = Query(default=100, le=NOTIFICATION_LIMIT),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> dict[str, Any]:
    sql = "SELECT id, category, level, title, message, task_id, agent_id, dedupe_key, read_at, created_at FROM notifications WHERE 1=1"
    params: list[Any] = []
    if category:
        sql += " AND category=?"
        params.append(category)
    if level:
        sql += " AND level=?"
        params.append(level)
    if unread:
        sql += " AND read_at IS NULL"
    total_sql = f"SELECT COUNT(*) AS c FROM ({sql})"
    total_row = await db.fetchone(total_sql, params)
    total = int(total_row["c"]) if total_row else 0

    unread_sql = "SELECT COUNT(*) AS c FROM notifications WHERE read_at IS NULL"
    unread_row = await db.fetchone(unread_sql)
    unread_count = int(unread_row["c"]) if unread_row else 0

    sql += " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    rows = await db.fetchall(sql, params)
    return {"items": rows, "total": total, "unread": unread_count, "limit": limit, "offset": offset}


@router.get("/preferences")
async def get_notification_preferences(_: dict = Depends(current_user)) -> dict[str, Any]:
    return await _get_prefs()


@router.put("/preferences")
async def put_notification_preferences(
    payload: NotificationPrefsIn, user: dict = Depends(current_user)
) -> dict[str, Any]:
    prefs = payload.prefs or {}
    await db.set_setting("notification_prefs", json.dumps(prefs, ensure_ascii=False))
    return {"ok": True, "prefs": prefs}


@router.post("/{notification_id}/read")
async def mark_notification_read(notification_id: int, _: dict = Depends(current_user)) -> dict[str, Any]:
    row = await db.fetchone("SELECT id FROM notifications WHERE id=?", (notification_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Notifikasi tidak ditemukan.")
    await db.execute(
        "UPDATE notifications SET read_at=? WHERE id=? AND read_at IS NULL",
        (now(), notification_id),
    )
    return {"ok": True, "id": notification_id}


@router.post("/read-all")
async def mark_all_notifications_read(_: dict = Depends(current_user)) -> dict[str, Any]:
    await db.execute("UPDATE notifications SET read_at=? WHERE read_at IS NULL", (now(),))
    return {"ok": True}


@router.delete("")
async def clear_all_notifications(_: dict = Depends(current_user)) -> dict[str, Any]:
    await db.execute("DELETE FROM notifications")
    return {"ok": True}

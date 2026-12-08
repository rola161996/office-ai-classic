from __future__ import annotations

import asyncio
from urllib.parse import urlparse

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..db import db
from ..deps import user_from_token
from ..events import manager
from ..security import TOKEN_COOKIE

router = APIRouter()

DEV_ORIGIN_HOSTS = {
    "localhost:5173",
    "127.0.0.1:5173",
    "192.168.1.14:5173",
    "localhost:8787",
    "127.0.0.1:8787",
}


def _origin_ok(websocket: WebSocket) -> bool:
    origin = websocket.headers.get("origin")
    if not origin:
        return True
    origin_host = urlparse(origin).netloc.lower()
    if origin_host in DEV_ORIGIN_HOSTS:
        return True
    host = (websocket.headers.get("host") or "").lower()
    forwarded = (websocket.headers.get("x-forwarded-host") or "").split(",")[0].strip().lower()
    return origin_host in {host, forwarded}


async def _watch_session(websocket: WebSocket, username: str, session_version: int) -> None:
    """Tutup feed realtime bila sesi dicabut/berubah (logout, ganti password)."""
    try:
        while True:
            await asyncio.sleep(30)
            row = await db.fetchone("SELECT session_version FROM users WHERE username = ?", (username,))
            if not row or int(row.get("session_version") or 0) != session_version:
                await websocket.close(code=4401)
                return
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001
        return


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    if not _origin_ok(websocket):
        await websocket.close(code=4403)
        return
    tok = websocket.cookies.get(TOKEN_COOKIE)
    user = await user_from_token(tok)
    if not user:
        await websocket.close(code=4401)
        return
    await manager.connect(websocket)
    watcher = asyncio.create_task(
        _watch_session(websocket, str(user["username"]), int(user.get("session_version") or 0))
    )
    try:
        agents = await db.fetchall("SELECT id, status, current_task_id FROM agents")
        await websocket.send_json({"type": "snapshot", "data": {"agents": agents}})
        while True:
            message = await websocket.receive_text()
            if message == "ping":
                await websocket.send_json({"type": "pong", "data": {}})
    except WebSocketDisconnect:
        await manager.disconnect(websocket)
    except Exception:  # noqa: BLE001
        await manager.disconnect(websocket)
    finally:
        watcher.cancel()
        await asyncio.gather(watcher, return_exceptions=True)

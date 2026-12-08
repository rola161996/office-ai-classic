from __future__ import annotations

from fastapi import HTTPException, Request, Depends

from .db import db
from .security import TOKEN_COOKIE, decode_token


def _extract_token(request: Request) -> str | None:
    token = request.cookies.get(TOKEN_COOKIE)
    if token:
        return token
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return None


def session_version_matches(payload: dict, user: dict) -> bool:
    try:
        return int(payload.get("ver", -1)) == int(user.get("session_version", 0))
    except (TypeError, ValueError):
        return False


async def current_user(request: Request) -> dict:
    token = _extract_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Belum login.")
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Sesi tidak valid atau kedaluwarsa.")
    user = await db.fetchone(
        "SELECT id, username, role, session_version FROM users WHERE username = ?",
        (payload.get("sub"),),
    )
    if not user or not session_version_matches(payload, user):
        raise HTTPException(status_code=401, detail="Sesi tidak valid atau telah dicabut.")
    return user


async def user_from_token(token: str | None) -> dict | None:
    if not token:
        return None
    payload = decode_token(token)
    if not payload:
        return None
    user = await db.fetchone(
        "SELECT id, username, role, session_version FROM users WHERE username = ?",
        (payload.get("sub"),),
    )
    return user if user and session_version_matches(payload, user) else None


def require_role(*allowed_roles: str):
    async def dependency(user: dict = Depends(current_user)) -> dict:
        # "admin" is kept as legacy alias for "owner"
        roles = set(allowed_roles) | ({"admin"} if "owner" in allowed_roles else set())
        if user.get("role") not in roles:
            raise HTTPException(status_code=403, detail="Akses ditolak: role tidak diizinkan.")
        return user
    return dependency

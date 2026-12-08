from __future__ import annotations

import ipaddress
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..config import settings
from ..db import db, now
from ..deps import current_user
from ..ratelimit import login_limiter
from ..security import (
    TOKEN_COOKIE,
    create_token,
    decode_token,
    hash_password,
    verify_password,
)
from ..schemas import ChangePasswordIn, LoginIn

router = APIRouter(prefix="/api/auth", tags=["auth"])
log = logging.getLogger("zavro.auth")


def _client_ip(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if peer in {"127.0.0.1", "::1"}:
        forwarded = request.headers.get("x-real-ip", "").strip()
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            pass
    return peer


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip()
    secure = settings.cookie_secure or forwarded_proto == "https"
    response.set_cookie(
        key=TOKEN_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        secure=secure,
        max_age=settings.session_hours * 3600,
        path="/",
    )


@router.post("/login")
async def login(payload: LoginIn, request: Request, response: Response) -> dict:
    ip = _client_ip(request)
    # Per-IP saja: jangan kunci username secara global (mencegah admin terkunci dari IP mana pun).
    key = f"ip:{ip}"
    wait = await login_limiter.retry_after(key)
    if wait:
        log.warning("login rate-limited ip=%s retry_after=%ss", ip, wait)
        raise HTTPException(
            status_code=429,
            detail=f"Terlalu banyak percobaan login. Coba lagi dalam {wait} detik.",
            headers={"Retry-After": str(wait)},
        )
    user = await db.fetchone("SELECT * FROM users WHERE username = ?", (payload.username,))
    if not user or not verify_password(payload.password, user["password_hash"]):
        await login_limiter.fail(key)
        log.warning("login failed ip=%s username=%r", ip, payload.username[:80])
        raise HTTPException(status_code=401, detail="Username atau password salah.")
    await login_limiter.clear(key)
    token = create_token(user["username"], session_version=int(user.get("session_version") or 0))
    _set_session_cookie(response, request, token)
    log.info("login success ip=%s username=%r", ip, user["username"])
    return {"ok": True, "user": {"id": user["id"], "username": user["username"], "role": user["role"]}}


@router.post("/logout")
async def logout(request: Request, response: Response) -> dict:
    token = request.cookies.get(TOKEN_COOKIE)
    if not token:
        auth = request.headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
    payload = decode_token(token) if token else None
    username = payload.get("sub") if payload else None
    if username:
        await db.execute(
            "UPDATE users SET session_version = session_version + 1 WHERE username = ?",
            (username,),
        )
        await db.execute(
            "INSERT INTO activity_logs(level, category, message, created_at) VALUES(?,?,?,?)",
            ("info", "auth", f"Logout oleh {username}; semua sesi dicabut.", now()),
        )
    response.delete_cookie(TOKEN_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(current_user)) -> dict:
    return {"user": user}


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordIn,
    request: Request,
    response: Response,
    user: dict = Depends(current_user),
) -> dict:
    row = await db.fetchone("SELECT * FROM users WHERE id = ?", (user["id"],))
    if not row or not verify_password(payload.old_password, row["password_hash"]):
        raise HTTPException(status_code=400, detail="Password lama salah.")
    await db.execute(
        "UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?",
        (hash_password(payload.new_password), user["id"]),
    )
    new_version = int(user.get("session_version") or 0) + 1
    token = create_token(user["username"], session_version=new_version)
    _set_session_cookie(response, request, token)
    await db.execute(
        "INSERT INTO activity_logs(level, category, message, created_at) VALUES(?,?,?,?)",
        ("info", "auth", f"Password diganti oleh {user['username']}; sesi lain dicabut.", now()),
    )
    return {"ok": True}

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import settings
from .db import db
from .maintenance import maintenance_loop, prune
from .orchestrator import orchestrator
from .routers import agents, artifacts, auth, notifications, providers, system, tasks, ws
from .seed import seed

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("zavro")

# File baru (DB WAL/SHM, backup, artefak) hanya bisa dibaca pemilik proses.
os.umask(0o077)


def _harden_file_permissions() -> None:
    data_dir = Path(str(settings.data_dir))
    db_path = Path(str(settings.db_path))
    candidates = [
        (data_dir, 0o700),
        (data_dir / "backups", 0o700),
        (db_path, 0o600),
        (Path(f"{db_path}-wal"), 0o600),
        (Path(f"{db_path}-shm"), 0o600),
    ]
    for path, mode in candidates:
        try:
            if path.exists():
                os.chmod(path, mode)
        except OSError:
            log.warning("Gagal chmod %s", path)


async def _startup_refresh() -> None:
    from .adapters.model_manager import refresh_models

    try:
        provider = await db.fetchone(
            "SELECT * FROM providers WHERE type='ollama' AND enabled=1 ORDER BY is_default DESC, id LIMIT 1"
        )
        if provider:
            await refresh_models(provider)
            log.info("Katalog model Ollama disegarkan.")
    except Exception as exc:  # noqa: BLE001
        log.warning("Gagal menyegarkan model saat startup: %s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db.connect()
    _harden_file_permissions()
    await seed()
    try:
        await prune()
    except Exception as exc:  # noqa: BLE001
        log.warning("Prune awal gagal: %s", exc)
    maintenance_task = asyncio.create_task(maintenance_loop())
    await orchestrator.start()
    asyncio.create_task(_startup_refresh())
    log.info("Zavro AI Office siap pada http://%s:%s", settings.host, settings.port)
    try:
        yield
    finally:
        maintenance_task.cancel()
        await asyncio.gather(maintenance_task, return_exceptions=True)
        await orchestrator.stop()
        await db.close()


app = FastAPI(title=settings.app_name, version="0.2.5", lifespan=lifespan)

# Origin yang diizinkan untuk request lintas-asal saat pengembangan lokal.
DEV_ORIGIN_HOSTS = {
    "localhost:5173",
    "127.0.0.1:5173",
    "192.168.1.14:5173",
    "localhost:8787",
    "127.0.0.1:8787",
}
STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}
MAX_REQUEST_BYTES = 2 * 1024 * 1024  # 2 MB; cukup untuk task/agent, jauh di bawah nginx 25m.


def _origin_allowed(origin: str | None, request: Request) -> bool:
    if not origin:
        return True
    origin_host = urlparse(origin).netloc.lower()
    if origin_host in DEV_ORIGIN_HOSTS:
        return True
    host = (request.headers.get("host") or "").lower()
    forwarded = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip().lower()
    return origin_host in {host, forwarded}


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://192.168.1.14:5173",
        "http://localhost:8787",
        "http://127.0.0.1:8787",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if request.method in STATE_CHANGING:
        origin = request.headers.get("origin")
        if origin and not _origin_allowed(origin, request):
            return JSONResponse(status_code=403, content={"detail": "Origin tidak diizinkan."})
        # Skip size check for file upload endpoint (has its own validation up to 100MB)
        if not request.url.path.startswith("/api/tasks/") or "/attachments" not in request.url.path:
            declared = request.headers.get("content-length")
            if declared:
                try:
                    size = int(declared)
                except ValueError:
                    size = 0
                if size > MAX_REQUEST_BYTES:
                    return JSONResponse(status_code=413, content={"detail": "Body request terlalu besar."})
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; connect-src 'self' ws: wss:; font-src 'self' data:; "
        "frame-ancestors 'none'; base-uri 'self'"
    )
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Pragma"] = "no-cache"
    return response


app.include_router(auth.router)
app.include_router(agents.router)
app.include_router(tasks.router)
app.include_router(artifacts.router)
app.include_router(providers.router)
app.include_router(system.router)
app.include_router(notifications.router)
app.include_router(ws.router)


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True, "app": settings.app_name, "version": "0.2.4"}


@app.get("/api/health/ready")
async def readiness():
    checks: dict[str, bool] = {"db": False, "ollama": False}
    try:
        checks["db"] = int(await db.scalar("SELECT 1") or 0) == 1
    except Exception:  # noqa: BLE001
        checks["db"] = False
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            resp = await client.get(f"{settings.ollama_base_url.rstrip('/')}/api/tags")
            checks["ollama"] = resp.status_code == 200
    except Exception:  # noqa: BLE001
        checks["ollama"] = False
    ok = all(checks.values())
    return JSONResponse(status_code=200 if ok else 503, content={"ok": ok, "checks": checks})


@app.api_route("/api/{full_path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def api_not_found(full_path: str) -> None:
    raise HTTPException(status_code=404, detail="Endpoint tidak ditemukan.")


if settings.frontend_dist.exists():
    app.mount("/", StaticFiles(directory=str(settings.frontend_dist), html=True), name="frontend")

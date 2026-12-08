from __future__ import annotations

import csv
import io
import json
import os
import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse

from ..backups import create_backup_archive
from ..config import settings
from ..db import db, now
from ..deps import current_user, require_role
from ..events import manager
from ..schemas import (
    BackupRestoreIn,
    BackupVerifyIn,
    FreeModeIn,
    SettingsIn,
    UserCreateIn,
    UserOut,
    UserUpdateIn,
)
from ..services import audit_log, log_activity, notify

router = APIRouter(prefix="/api", tags=["system"])

EDITABLE_SETTINGS = {
    "company_name": str,
    "max_workers": int,
    "default_model": str,
    "fallback_model": str,
    "temperature": float,
    "max_tokens": int,
    "task_timeout": int,
    "require_approval_destructive": str,
    "backup_keep": int,
    "retention_notifications": int,
    "storage_warn_percent": int,
    "retention_logs": int,
    "retention_messages": int,
    "retention_events": int,
    "retention_memory_per_agent": int,
}

EVENT_UNION = """
SELECT 'task' AS source, e.id AS id, e.task_id AS task_id, e.agent_id AS agent_id,
       e.type AS event_type,
       CASE WHEN e.type IN ('error', 'failed') THEN 'error'
            WHEN e.type IN ('completed', 'approved') THEN 'success'
            WHEN e.type IN ('retry', 'cancelled', 'rejected') THEN 'warning'
            ELSE 'info' END AS level,
       e.message AS message, e.tokens AS tokens, e.duration_ms AS duration_ms,
       e.created_at AS created_at, t.title AS task_title,
       a.name AS agent_name, a.avatar AS agent_avatar
FROM task_events e
LEFT JOIN tasks t ON e.task_id = t.id
LEFT JOIN agents a ON e.agent_id = a.id
UNION ALL
SELECT 'activity', l.id, l.task_id, l.actor_agent_id, l.category, l.level,
       l.message, NULL, NULL, l.created_at, t.title, a.name, a.avatar
FROM activity_logs l
LEFT JOIN tasks t ON l.task_id = t.id
LEFT JOIN agents a ON l.actor_agent_id = a.id
UNION ALL
SELECT 'message', m.id, m.task_id, m.from_agent_id, m.role, 'info',
       m.content, NULL, NULL, m.created_at, t.title,
       COALESCE(fa.name, 'Owner'), COALESCE(fa.avatar, '👑')
FROM messages m
LEFT JOIN tasks t ON m.task_id = t.id
LEFT JOIN agents fa ON m.from_agent_id = fa.id
UNION ALL
SELECT 'artifact', ar.id, ar.task_id, ar.agent_id, 'artifact_created', 'success',
       'Artefak ' || ar.filename || ' v' || ar.version || ' tersimpan.',
       NULL, NULL, ar.created_at, t.title, a.name, a.avatar
FROM task_artifacts ar
LEFT JOIN tasks t ON ar.task_id = t.id
LEFT JOIN agents a ON ar.agent_id = a.id
"""


@router.get("/events")
async def events(
    source: str | None = None,
    level: str | None = None,
    task_id: int | None = None,
    agent_id: int | None = None,
    q: str | None = None,
    limit: int = Query(default=200, le=500),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = f"SELECT * FROM ({EVENT_UNION}) WHERE 1=1"
    params: list = []
    if source:
        sql += " AND source=?"
        params.append(source)
    if level:
        sql += " AND level=?"
        params.append(level)
    if task_id:
        sql += " AND task_id=?"
        params.append(task_id)
    if agent_id:
        sql += " AND agent_id=?"
        params.append(agent_id)
    if q:
        sql += " AND (message LIKE ? OR task_title LIKE ? OR agent_name LIKE ? OR event_type LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like, like, like])
    sql += " ORDER BY created_at DESC, source ASC, id DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    return await db.fetchall(sql, params)


@router.get("/overview")
async def overview(_: dict = Depends(current_user)) -> dict:
    total_agents = int(await db.scalar("SELECT COUNT(*) FROM agents") or 0)
    active_agents = int(await db.scalar("SELECT COUNT(*) FROM agents WHERE is_active=1") or 0)
    idle = int(await db.scalar("SELECT COUNT(*) FROM agents WHERE is_active=1 AND status='idle'") or 0)
    busy = int(
        await db.scalar(
            "SELECT COUNT(*) FROM agents WHERE is_active=1 AND status IN ('thinking','working','meeting')"
        )
        or 0
    )
    completed = int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE status='completed'") or 0)
    failed = int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE status='failed'") or 0)
    queued = int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE status IN ('queued','assigned')") or 0)
    running = int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE status='running'") or 0)
    delegated = int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE status='delegated'") or 0)
    tokens = int(await db.scalar("SELECT COALESCE(SUM(token_usage),0) FROM tasks") or 0)
    recent_tasks = await db.fetchall(
        "SELECT t.id, t.title, t.status, t.priority, t.created_at, a.name AS agent_name, a.avatar AS agent_avatar "
        "FROM tasks t LEFT JOIN agents a ON t.assigned_agent_id=a.id ORDER BY t.id DESC LIMIT 8"
    )
    recent_logs = await db.fetchall(
        "SELECT id, level, category, message, created_at FROM activity_logs ORDER BY id DESC LIMIT 12"
    )
    return {
        "agents": {"total": total_agents, "active": active_agents, "idle": idle, "busy": busy},
        "tasks": {
            "completed": completed,
            "failed": failed,
            "queued": queued,
            "running": running,
            "delegated": delegated,
            "workload": queued + running + delegated,
        },
        "tokens": tokens,
        "free_mode": (await db.get_setting("free_mode", "true")) == "true",
        "max_workers": int(await db.get_setting("max_workers", str(settings.max_workers)) or settings.max_workers),
        "recent_tasks": recent_tasks,
        "recent_logs": recent_logs,
    }


@router.get("/logs")
async def logs(
    level: str | None = None,
    category: str | None = None,
    q: str | None = None,
    limit: int = Query(default=120, le=1000),
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = "SELECT l.*, a.name AS agent_name FROM activity_logs l LEFT JOIN agents a ON l.actor_agent_id=a.id WHERE 1=1"
    params: list = []
    if level:
        sql += " AND l.level=?"
        params.append(level)
    if category:
        sql += " AND l.category=?"
        params.append(category)
    if q:
        sql += " AND (l.message LIKE ? OR l.category LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like])
    sql += " ORDER BY l.id DESC LIMIT ?"
    params.append(limit)
    return await db.fetchall(sql, params)


@router.get("/metrics")
async def metrics(_: dict = Depends(current_user)) -> dict:
    statuses = await db.fetchall(
        "SELECT status, COUNT(*) AS count FROM tasks GROUP BY status"
    )
    tokens = int(await db.scalar("SELECT COALESCE(SUM(token_usage),0) FROM tasks") or 0)
    db_path = Path(str(settings.db_path))
    backups = len(list((settings.data_dir / "backups").glob("zavro-backup-*.zip")))
    pending_approvals = int(
        await db.scalar(
            "SELECT COUNT(*) FROM tasks WHERE approval_required=1 AND approval_status='pending'"
        )
        or 0
    )
    retry_backlog = int(await db.scalar("SELECT COALESCE(SUM(retry_count),0) FROM tasks") or 0)
    oldest_queued = await db.scalar(
        "SELECT MAX(0, CAST((julianday('now') - julianday(created_at)) * 86400 AS INTEGER)) "
        "FROM tasks WHERE status='queued'"
    )
    stale = int(
        await db.scalar(
            "SELECT COUNT(*) FROM tasks WHERE status IN ('assigned','running','delegated') "
            "AND julianday('now') - julianday(updated_at) > (15.0 / 1440.0)"
        )
        or 0
    )
    return {
        "tasks_by_status": {r["status"]: int(r["count"]) for r in statuses},
        "total_tokens": tokens,
        "pending_approvals": pending_approvals,
        "retry_backlog": retry_backlog,
        "oldest_queued_seconds": int(oldest_queued or 0),
        "stale_tasks": stale,
        "agents": {
            "total": int(await db.scalar("SELECT COUNT(*) FROM agents") or 0),
            "active": int(await db.scalar("SELECT COUNT(*) FROM agents WHERE is_active=1") or 0),
        },
        "db_size_mb": round(db_path.stat().st_size / 1e6, 2) if db_path.exists() else 0,
        "backups": backups,
        "ws_clients": manager.count,
    }


@router.get("/messages")
async def messages(
    task_id: int | None = None,
    limit: int = Query(default=150, le=500),
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = (
        "SELECT m.*, fa.name AS from_name, fa.avatar AS from_avatar, ta.name AS to_name, ta.avatar AS to_avatar, "
        "t.title AS task_title FROM messages m "
        "LEFT JOIN agents fa ON m.from_agent_id=fa.id LEFT JOIN agents ta ON m.to_agent_id=ta.id "
        "LEFT JOIN tasks t ON m.task_id=t.id WHERE 1=1"
    )
    params: list = []
    if task_id:
        sql += " AND m.task_id=?"
        params.append(task_id)
    sql += " ORDER BY m.id DESC LIMIT ?"
    params.append(limit)
    rows = await db.fetchall(sql, params)
    return list(reversed(rows))


@router.get("/settings")
async def get_settings(_: dict = Depends(current_user)) -> dict:
    rows = await db.fetchall("SELECT key, value FROM settings")
    return {r["key"]: r["value"] for r in rows}


@router.put("/settings")
async def update_settings(payload: SettingsIn, user: dict = Depends(current_user)) -> dict:
    applied = {}
    for key, raw in payload.values.items():
        if key == "free_mode":
            raise HTTPException(status_code=400, detail="Gunakan endpoint /settings/free-mode untuk mengubah Free Mode.")
        if key not in EDITABLE_SETTINGS:
            continue
        caster = EDITABLE_SETTINGS[key]
        try:
            value = caster(raw)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"Nilai tidak valid untuk {key}: {exc}") from exc
        if key == "max_workers" and not (1 <= value <= 8):
            raise HTTPException(status_code=400, detail="max_workers harus 1-8.")
        if key == "temperature" and not (0 <= value <= 2):
            raise HTTPException(status_code=400, detail="temperature harus 0-2.")
        if key == "max_tokens" and not (64 <= value <= 8192):
            raise HTTPException(status_code=400, detail="max_tokens harus 64-8192.")
        if key == "task_timeout" and not (30 <= value <= 3600):
            raise HTTPException(status_code=400, detail="task_timeout harus 30-3600 detik.")
        await db.set_setting(key, str(value))
        applied[key] = value
    await log_activity("info", "settings", f"Pengaturan diperbarui: {', '.join(applied) or '-'}.", None, None)
    return {"ok": True, "applied": applied}


@router.post("/settings/free-mode")
async def set_free_mode(payload: FreeModeIn, user: dict = Depends(current_user)) -> dict:
    if not payload.enabled and not payload.acknowledge_paid:
        raise HTTPException(
            status_code=400,
            detail="Mematikan Free Mode dapat memicu biaya. Kirim acknowledge_paid=true untuk konfirmasi.",
        )
    await db.set_setting("free_mode", "true" if payload.enabled else "false")
    await log_activity(
        "warning" if not payload.enabled else "info",
        "settings",
        f"FREE MODE {'diaktifkan' if payload.enabled else 'DINONAKTIFKAN'} oleh {user['username']}.",
    )
    return {"ok": True, "free_mode": payload.enabled}


@router.get("/system/resources")
async def resources(_: dict = Depends(current_user)) -> dict:
    mem_total = mem_avail = 0
    try:
        with open("/proc/meminfo", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    mem_total = int(line.split()[1]) // 1024
                elif line.startswith("MemAvailable:"):
                    mem_avail = int(line.split()[1]) // 1024
    except Exception:  # noqa: BLE001
        pass
    try:
        load1, load5, load15 = os.getloadavg()
    except Exception:  # noqa: BLE001
        load1 = load5 = load15 = 0.0
    usage = shutil.disk_usage(str(settings.data_dir))
    return {
        "cpu_count": os.cpu_count(),
        "load": {"1m": round(load1, 2), "5m": round(load5, 2), "15m": round(load15, 2)},
        "memory": {"total_mb": mem_total, "available_mb": mem_avail, "used_mb": mem_total - mem_avail},
        "disk": {"total_gb": round(usage.total / 1e9, 1), "free_gb": round(usage.free / 1e9, 1)},
        "db_size_mb": round(Path(str(settings.db_path)).stat().st_size / 1e6, 2)
        if Path(str(settings.db_path)).exists()
        else 0,
    }


@router.post("/settings/backup")
async def create_backup(_: dict = Depends(current_user)) -> FileResponse:
    backup_dir = settings.data_dir / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        backup_dir.chmod(0o700)
    except OSError:
        pass
    stamp = now().replace("-", "").replace(":", "").replace(".", "").replace("+", "")[:20]
    target = backup_dir / f"zavro-backup-{stamp}.zip"
    try:
        create_backup_archive(Path(str(settings.db_path)), settings.workspace_dir, target)
    except Exception as exc:  # noqa: BLE001
        await notify(
            "backup",
            "error",
            "Backup gagal",
            str(exc) or type(exc).__name__,
            dedupe_key=f"backup-failed:{stamp[:8]}",
        )
        raise
    try:
        keep = int(await db.get_setting("backup_keep", "10"))
    except Exception:  # noqa: BLE001
        keep = 10
    keep = max(1, min(keep, 100))
    backups = sorted(backup_dir.glob("zavro-backup-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in backups[keep:]:
        try:
            old.unlink()
        except OSError:
            pass
    await notify(
        "backup",
        "success",
        "Backup berhasil",
        f"Backup dibuat: {target.name} (menyimpan maksimal {keep}).",
        dedupe_key=f"backup-success:{stamp[:8]}",
    )
    await log_activity("info", "backup", f"Backup dibuat: {target.name} (menyimpan maksimal {keep}).")
    return FileResponse(target, filename=target.name, media_type="application/zip")


# ---------------------------------------------------------------------------
# Phase 4 — Data Security: Backup history, verify, restore, users, audit log
# ---------------------------------------------------------------------------


@router.get("/backup/history")
async def backup_history(_: dict = Depends(current_user)) -> dict[str, Any]:
    rows = await db.fetchall("SELECT * FROM backup_history ORDER BY created_at DESC LIMIT 100")
    return {"items": rows}


@router.post("/backup/verify")
async def verify_backup(
    payload: BackupVerifyIn, _: dict = Depends(current_user)
) -> dict[str, Any]:
    backup_dir = settings.data_dir / "backups"
    target = backup_dir / payload.filename
    if not target.exists():
        raise HTTPException(status_code=404, detail="Backup tidak ditemukan.")
    try:
        import zipfile

        with zipfile.ZipFile(target, "r") as zf:
            bad = zf.testzip()
            names = zf.namelist()
            has_db = "zavro.db" in names
            has_restore = "RESTORE.txt" in names
        if bad is not None:
            await audit_log(
                None,
                "backup_verify",
                payload.filename,
                f"Gagal: berkas rusak ({bad})",
            )
            return {"ok": False, "valid": False, "error": f"Berkas rusak: {bad}"}
        await audit_log(
            None,
            "backup_verify",
            payload.filename,
            f"Valid: {has_db=}, {has_restore=}",
        )
        return {"ok": True, "valid": True, "files": names, "has_db": has_db, "has_restore": has_restore}
    except Exception as exc:  # noqa: BLE001
        await audit_log(None, "backup_verify", payload.filename, f"Gagal: {exc}")
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/backup/restore")
async def restore_backup(
    payload: BackupRestoreIn, user: dict = Depends(require_role("owner"))
) -> dict[str, Any]:
    backup_dir = settings.data_dir / "backups"
    target = backup_dir / payload.filename
    if not target.exists():
        raise HTTPException(status_code=404, detail="Backup tidak ditemukan.")
    if not payload.acknowledge:
        raise HTTPException(
            status_code=400,
            detail="Restore membutuhkan acknowledge=true. Ini akan menimpa database saat ini.",
        )
    try:
        import zipfile
        import tempfile

        with zipfile.ZipFile(target, "r") as zf:
            bad = zf.testzip()
            if bad is not None:
                raise HTTPException(status_code=400, detail=f"Berkas rusak: {bad}")
            tmp = Path(tempfile.mkdtemp())
            zf.extractall(tmp)
        db_path = Path(str(settings.db_path))
        src_db = tmp / "zavro.db"
        if not src_db.exists():
            raise HTTPException(status_code=400, detail="Backup tidak berisi zavro.db.")
        # Replace DB
        db_path.unlink(missing_ok=True)
        src_db.replace(db_path)
        await audit_log(
            user.get("id"),
            "backup_restore",
            payload.filename,
            "Restore database dari backup",
        )
        await log_activity(
            "warning",
            "backup",
            f"Database direstore dari {payload.filename} oleh {user.get('username')}.",
        )
        return {"ok": True, "restored": payload.filename}
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        await audit_log(
            user.get("id"),
            "backup_restore",
            payload.filename,
            f"Gagal: {exc}",
        )
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/users")
async def list_users(_: dict = Depends(require_role("owner", "administrator"))) -> dict[str, Any]:
    rows = await db.fetchall(
        "SELECT id, username, role, is_active, created_at FROM users ORDER BY id"
    )
    return {"items": rows}


@router.post("/users", response_model=UserOut)
async def create_user(
    payload: UserCreateIn, _: dict = Depends(require_role("owner", "administrator"))
) -> dict[str, Any]:
    from ..security import hash_password

    exists = await db.fetchone("SELECT id FROM users WHERE username=?", (payload.username,))
    if exists:
        raise HTTPException(status_code=400, detail="Username sudah ada.")
    if payload.role not in ("owner", "administrator", "operator", "viewer"):
        raise HTTPException(status_code=400, detail="Role tidak valid.")
    pwd_hash = hash_password(payload.password)
    user_id = await db.execute(
        "INSERT INTO users(username, password_hash, role, is_active, created_at) "
        "VALUES(?,?,?,?,?)",
        (payload.username, pwd_hash, payload.role, payload.is_active, now()),
    )
    await audit_log(
        None,
        "user_create",
        payload.username,
        f"Role: {payload.role}",
    )
    row = await db.fetchone("SELECT id, username, role, is_active, created_at FROM users WHERE id=?", (user_id,))
    return dict(row)


@router.put("/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    payload: UserUpdateIn,
    _: dict = Depends(require_role("owner", "administrator")),
) -> dict[str, Any]:
    row = await db.fetchone("SELECT id FROM users WHERE id=?", (user_id,))
    if not row:
        raise HTTPException(status_code=404, detail="User tidak ditemukan.")
    fields: dict[str, Any] = {}
    if payload.password is not None:
        from ..security import hash_password

        fields["password_hash"] = hash_password(payload.password)
    if payload.role is not None:
        if payload.role not in ("owner", "administrator", "operator", "viewer"):
            raise HTTPException(status_code=400, detail="Role tidak valid.")
        fields["role"] = payload.role
    if payload.is_active is not None:
        fields["is_active"] = payload.is_active
    if not fields:
        raise HTTPException(status_code=400, detail="Tidak ada field yang diubah.")
    sets = ", ".join(f"{k}=?" for k in fields)
    await db.execute(f"UPDATE users SET {sets} WHERE id=?", (*fields.values(), user_id))
    await audit_log(None, "user_update", str(user_id), f"Fields: {sorted(fields)}")
    row = await db.fetchone("SELECT id, username, role, is_active, created_at FROM users WHERE id=?", (user_id,))
    return dict(row)


@router.delete("/users/{user_id}")
async def delete_user(
    user_id: int, _: dict = Depends(require_role("owner"))
) -> dict[str, Any]:
    row = await db.fetchone("SELECT id, username FROM users WHERE id=?", (user_id,))
    if not row:
        raise HTTPException(status_code=404, detail="User tidak ditemukan.")
    await db.execute("DELETE FROM users WHERE id=?", (user_id,))
    await audit_log(None, "user_delete", str(user_id), row["username"])
    return {"ok": True, "id": user_id}


@router.get("/audit/logs")
async def audit_logs(_: dict = Depends(require_role("owner", "administrator"))) -> dict[str, Any]:
    rows = await db.fetchall("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 200")
    return {"items": rows}


# ---------------------------------------------------------------------------
# Phase 5 — Infrastructure: Export Reports
# ---------------------------------------------------------------------------

_REPORT_TABLES = {
    "tasks": "SELECT * FROM tasks ORDER BY id",
    "agents": "SELECT * FROM agents ORDER BY id",
    "users": "SELECT id, username, role, is_active, created_at FROM users ORDER BY id",
    "audit_logs": "SELECT * FROM audit_log ORDER BY created_at DESC",
    "ai_usage": "SELECT * FROM ai_usage ORDER BY created_at DESC",
    "activity_logs": "SELECT * FROM activity_logs ORDER BY created_at DESC",
    "task_events": "SELECT * FROM task_events ORDER BY created_at DESC",
    "messages": "SELECT * FROM messages ORDER BY created_at DESC",
    "task_comments": "SELECT * FROM task_comments ORDER BY created_at DESC",
    "task_artifacts": "SELECT * FROM task_artifacts ORDER BY created_at DESC",
    "task_assignments": "SELECT * FROM task_assignments ORDER BY created_at DESC",
    "notifications": "SELECT * FROM notifications ORDER BY created_at DESC",
    "providers": "SELECT id, name, type, base_url, is_paid, enabled, is_default, created_at FROM providers ORDER BY id",
    "models": "SELECT * FROM models ORDER BY id",
    "departments": "SELECT * FROM departments ORDER BY id",
}


@router.get("/export/reports")
async def export_reports(
    report: str = Query(..., description="Tipe laporan: tasks, agents, users, audit_logs, ai_usage, activity_logs, task_events, messages, task_comments, task_artifacts, task_assignments, notifications, providers, models, departments"),
    format: str = Query("csv", description="Format output: csv atau json"),
    _: dict = Depends(require_role("owner", "administrator")),
) -> StreamingResponse:
    if report not in _REPORT_TABLES:
        raise HTTPException(status_code=400, detail=f"Tipe laporan tidak valid. Pilihan: {', '.join(sorted(_REPORT_TABLES))}")
    if format not in ("csv", "json"):
        raise HTTPException(status_code=400, detail="Format harus 'csv' atau 'json'.")

    rows = await db.fetchall(_REPORT_TABLES[report])

    if format == "json":
        payload = json.dumps(rows, ensure_ascii=False, default=str).encode("utf-8")
        media_type = "application/json"
        filename = f"zavro-report-{report}.json"
    else:
        buf = io.StringIO()
        if rows:
            writer = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            for r in rows:
                writer.writerow({k: ("" if v is None else v) for k, v in r.items()})
        payload = buf.getvalue().encode("utf-8")
        media_type = "text/csv"
        filename = f"zavro-report-{report}.csv"

    return StreamingResponse(
        io.BytesIO(payload),
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

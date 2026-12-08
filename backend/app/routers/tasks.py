from __future__ import annotations

import os
from datetime import datetime
from hashlib import sha256
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import FileResponse

from ..artifacts import artifact_file, safe_filename
from ..config import settings
from ..db import db, MIME_BY_SUFFIX, now
from ..deps import current_user
from ..orchestrator import orchestrator
from ..policy import approval_required_for
from ..schemas import (
    ApprovalIn,
    TaskAssignIn,
    TaskAttachmentIn,
    TaskCommentIn,
    TaskCreateIn,
    TaskInstructionIn,
    TaskUpdateIn,
)
from ..services import add_task_event, log_activity, notify, post_message, set_agent_status

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

TASK_SELECT = (
    "SELECT t.*, a.name AS agent_name, a.avatar AS agent_avatar, a.job_title AS agent_role, "
    "d.key AS dept_key, d.color AS dept_color "
    "FROM tasks t LEFT JOIN agents a ON t.assigned_agent_id = a.id "
    "LEFT JOIN departments d ON a.department_id = d.id "
)

EDITABLE_STATUSES = ("queued", "assigned", "failed", "cancelled")
ASSIGNABLE_STATUSES = ("queued", "assigned", "failed", "cancelled")
STAGE_BY_STATUS = {
    "queued": "queued",
    "assigned": "delegated",
    "running": "executing",
    "delegated": "delegated",
    "completed": "completed",
    "failed": "failed",
    "cancelled": "cancelled",
}


async def _task_or_404(task_id: int) -> dict:
    task = await db.fetchone("SELECT * FROM tasks WHERE id=? AND deleted_at IS NULL", (task_id,))
    if not task:
        raise HTTPException(status_code=404, detail="Tugas tidak ditemukan.")
    return task


def _date_upper(value: str) -> str:
    return f"{value}T23:59:59.999999+00:00" if len(value) == 10 else value


async def _resolve_assignee(payload: TaskCreateIn) -> dict:
    if payload.assigned_agent_id:
        agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (payload.assigned_agent_id,))
        if agent:
            return agent
    if payload.assign_to:
        agent = await db.fetchone("SELECT * FROM agents WHERE slug=?", (payload.assign_to,))
        if agent:
            return agent
    ceo = await db.fetchone("SELECT * FROM agents WHERE slug='ceo' AND is_active=1")
    if ceo:
        return ceo
    agent = await db.fetchone("SELECT * FROM agents WHERE is_active=1 ORDER BY id LIMIT 1")
    if not agent:
        raise HTTPException(status_code=400, detail="Tidak ada agen aktif.")
    return agent


@router.get("")
async def list_tasks(
    status: str | None = None,
    priority: str | None = None,
    assigned_agent_id: int | None = None,
    created_from: str | None = None,
    created_to: str | None = None,
    sort: str = Query(default="newest", pattern="^(newest|oldest|priority|status)$"),
    q: str | None = None,
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = TASK_SELECT + "WHERE t.deleted_at IS NULL"
    params: list = []
    if status:
        sql += " AND t.status = ?"
        params.append(status)
    if priority:
        sql += " AND t.priority = ?"
        params.append(priority)
    if assigned_agent_id:
        sql += " AND t.assigned_agent_id = ?"
        params.append(assigned_agent_id)
    if created_from:
        sql += " AND t.created_at >= ?"
        params.append(created_from)
    if created_to:
        sql += " AND t.created_at <= ?"
        params.append(_date_upper(created_to))
    if q:
        sql += " AND (t.title LIKE ? OR t.description LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like])
    if sort == "oldest":
        sql += " ORDER BY t.id ASC"
    elif sort == "priority":
        sql += (
            " ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 "
            "WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, t.id DESC"
        )
    elif sort == "status":
        sql += (
            " ORDER BY CASE t.status WHEN 'running' THEN 0 WHEN 'assigned' THEN 1 "
            "WHEN 'queued' THEN 2 WHEN 'delegated' THEN 3 WHEN 'failed' THEN 4 "
            "WHEN 'completed' THEN 5 ELSE 6 END, t.id DESC"
        )
    else:
        sql += " ORDER BY t.id DESC"
    sql += " LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    return await db.fetchall(sql, params)


@router.post("")
async def create_task(payload: TaskCreateIn, user: dict = Depends(current_user)) -> dict:
    agent = await _resolve_assignee(payload)
    needs = await approval_required_for(
        f"{payload.title} {payload.description}", payload.approval_required
    )
    approval_status = "pending" if needs else None
    task_id = await db.execute(
        "INSERT INTO tasks(title, description, priority, delegation_mode, status, requested_by, "
        "assigned_agent_id, retry_count, max_retries, approval_required, approval_status, "
        "created_at, updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            payload.title,
            payload.description,
            payload.priority,
            payload.delegation_mode,
            "queued",
            user["username"],
            agent["id"],
            0,
            max(0, min(payload.max_retries, 5)),
            1 if needs else 0,
            approval_status,
            now(),
            now(),
        ),
    )
    if needs:
        await db.execute(
            "INSERT INTO approvals(task_id, action, payload, status, requested_by, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (task_id, "task_execution", payload.description, "pending", user["username"], now()),
        )
    await db.execute(
        "INSERT INTO task_assignments(task_id, agent_id, role, assigned_at) VALUES(?,?,?,?) "
        "ON CONFLICT(task_id, agent_id) DO UPDATE SET role='assignee', assigned_at=excluded.assigned_at",
        (task_id, agent["id"], "assignee", now()),
    )
    await post_message(
        task_id, None, agent["id"], f"Permintaan dari owner:\n{payload.title}\n\n{payload.description}", role="owner"
    )
    await add_task_event(task_id, agent["id"], "created", f"Tugas dibuat untuk {agent['name']}.")
    await log_activity(
        "info",
        "task",
        f"Tugas baru #{task_id}: {payload.title} → {agent['name']}"
        + (" (menunggu persetujuan)" if needs else ""),
        agent["id"],
        task_id,
    )
    if needs:
        await notify(
            "approval",
            "warning",
            "Persetujuan tugas diperlukan",
            f"Tugas #{task_id}: {payload.title} menunggu persetujuan owner.",
            task_id=task_id,
            agent_id=agent["id"],
            dedupe_key=f"approval-task-{task_id}",
        )

    # Link attachments to task
    if payload.attachments:
        await db.execute(
            "UPDATE task_attachments SET task_id=? WHERE id IN ("
            + ",".join(["?"] * len(payload.attachments))
            + ")",
            [task_id, *payload.attachments],
        )

    return {"ok": True, "id": task_id, "requires_approval": needs}


@router.get("/{task_id}/artifact")
async def get_artifact(task_id: int, _: dict = Depends(current_user)) -> FileResponse:
    task = await _task_or_404(task_id)
    if not task.get("artifact_path"):
        raise HTTPException(status_code=404, detail="Artefak belum tersedia.")
    try:
        path = artifact_file(str(task["artifact_path"]))
    except (ValueError, FileNotFoundError):
        raise HTTPException(status_code=404, detail="Artefak tidak ditemukan.") from None
    filename = safe_filename(str(task["artifact_path"]), f"task_{task_id}_result.md")
    return FileResponse(path, filename=f"task_{task_id}_{filename}", media_type="text/markdown")


@router.get("/{task_id}/artifacts")
async def list_task_artifacts(task_id: int, _: dict = Depends(current_user)) -> list[dict]:
    await _task_or_404(task_id)
    return await db.fetchall(
        "SELECT * FROM task_artifacts WHERE task_id=? ORDER BY version DESC, id DESC", (task_id,)
    )


@router.get("/{task_id}/comments")
async def list_task_comments(task_id: int, _: dict = Depends(current_user)) -> list[dict]:
    await _task_or_404(task_id)
    return await db.fetchall(
        "SELECT c.*, a.name AS author_agent_name, a.avatar AS author_agent_avatar "
        "FROM task_comments c LEFT JOIN agents a ON c.author_agent_id=a.id "
        "WHERE c.task_id=? ORDER BY c.id",
        (task_id,),
    )


@router.post("/{task_id}/comments")
async def add_task_comment(
    task_id: int, payload: TaskCommentIn, user: dict = Depends(current_user)
) -> dict:
    await _task_or_404(task_id)
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Komentar tidak boleh kosong.")
    created = now()
    comment_id = await db.execute(
        "INSERT INTO task_comments(task_id, author_type, author_agent_id, author_user, body, created_at) "
        "VALUES(?,?,?,?,?,?)",
        (task_id, "owner", None, user["username"], body, created),
    )
    await add_task_event(
        task_id, None, "comment", f"Komentar baru dari {user['username']}.", {"comment_id": comment_id}
    )
    await log_activity(
        "info", "task", f"Komentar ditambahkan pada tugas #{task_id} oleh {user['username']}.", None, task_id
    )
    comment = await db.fetchone(
        "SELECT c.*, a.name AS author_agent_name, a.avatar AS author_agent_avatar "
        "FROM task_comments c LEFT JOIN agents a ON c.author_agent_id=a.id WHERE c.id=?",
        (comment_id,),
    )
    return {"ok": True, "comment": comment}


# ---------------------------------------------------------------------------
# Task attachments (input/reference files for tasks)
# ---------------------------------------------------------------------------

@router.get("/{task_id}/attachments")
async def list_task_attachments(task_id: int, _: dict = Depends(current_user)) -> list[dict]:
    await _task_or_404(task_id)
    return await db.fetchall(
        "SELECT * FROM task_attachments WHERE task_id=? ORDER BY created_at DESC, id DESC",
        (task_id,),
    )


@router.post("/{task_id}/attachments")
async def upload_task_attachment(
    task_id: int,
    file: UploadFile = File(...),
    _: dict = Depends(current_user),
) -> dict:
    await _task_or_404(task_id)

    # Validate file size
    max_size_mb = int(await db.get_setting("attachment_max_size_mb", "100"))
    max_size_bytes = max_size_mb * 1024 * 1024

    content = await file.read()
    if len(content) > max_size_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File terlalu besar. Maksimum {max_size_mb}MB, file Anda {len(content) / (1024*1024):.1f}MB.",
        )

    # Compute SHA256
    file_hash = sha256(content).hexdigest()

    # Determine MIME type
    mime_type = file.content_type or "application/octet-stream"
    ext = Path(file.filename or "").suffix.lower()
    if ext and ext in MIME_BY_SUFFIX:
        mime_type = MIME_BY_SUFFIX[ext]

    # Determine stored path
    task_folder = settings.workspace_dir / f"task_{task_id}" / "attachments"
    task_folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        task_folder.chmod(0o700)
    except OSError:
        pass

    safe_name = safe_filename(file.filename or "attachment")
    stored_path = f"task_{task_id}/attachments/{safe_name}"
    full_path = task_folder / safe_name

    # Handle duplicate filenames
    counter = 1
    while full_path.exists():
        stem = Path(safe_name).stem
        suffix = Path(safe_name).suffix
        stored_path = f"task_{task_id}/attachments/{stem}_{counter}{suffix}"
        full_path = task_folder / stored_path.replace(f"task_{task_id}/attachments/", "")
        counter += 1

    full_path.write_bytes(content)
    try:
        os.chmod(full_path, 0o600)
    except OSError:
        pass

    created = now()
    attachment_id = await db.execute(
        "INSERT INTO task_attachments(task_id, filename, stored_path, mime_type, size_bytes, sha256, uploaded_by, created_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (
            task_id,
            file.filename or "attachment",
            stored_path,
            mime_type,
            len(content),
            file_hash,
            "owner",
            created,
        ),
    )

    await add_task_event(
        task_id, None, "attachment_added", f"Lampiran ditambahkan: {file.filename}", None
    )
    await log_activity(
        "info", "task", f"Lampiran ditambahkan pada tugas #{task_id}: {file.filename}", None, task_id
    )

    row = await db.fetchone(
        "SELECT * FROM task_attachments WHERE id=?", (attachment_id,)
    )
    return {"ok": True, "attachment": dict(row)}


@router.get("/{task_id}/attachments/{attachment_id}")
async def download_task_attachment(task_id: int, attachment_id: int, _: dict = Depends(current_user)):
    await _task_or_404(task_id)
    row = await db.fetchone(
        "SELECT * FROM task_attachments WHERE id=? AND task_id=?", (attachment_id, task_id)
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan.")
    try:
        path = artifact_file(row["stored_path"])
    except (ValueError, FileNotFoundError):
        raise HTTPException(status_code=404, detail="File lampiran tidak ditemukan.") from None
    return FileResponse(
        path,
        filename=row["filename"],
        media_type=row["mime_type"] or "application/octet-stream",
    )


@router.delete("/{task_id}/attachments/{attachment_id}")
async def delete_task_attachment(task_id: int, attachment_id: int, _: dict = Depends(current_user)):
    await _task_or_404(task_id)
    row = await db.fetchone(
        "SELECT * FROM task_attachments WHERE id=? AND task_id=?", (attachment_id, task_id)
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan.")
    try:
        path = artifact_file(row["stored_path"])
        path.unlink(missing_ok=True)
    except (ValueError, FileNotFoundError):
        pass
    await db.execute("DELETE FROM task_attachments WHERE id=? AND task_id=?", (attachment_id, task_id))
    await add_task_event(
        task_id, None, "attachment_deleted", f"Lampiran dihapus: {row['filename']}", None
    )
    return {"ok": True}


@router.get("/active")
async def list_active_tasks(_: dict = Depends(current_user)) -> list[dict]:
    sql = (
        TASK_SELECT
        + "WHERE t.deleted_at IS NULL AND t.status IN ('queued','assigned','running','delegated','waiting','failed','cancelled')"
    )
    sql += (
        " ORDER BY CASE t.status WHEN 'running' THEN 0 WHEN 'assigned' THEN 1 "
        "WHEN 'delegated' THEN 2 WHEN 'waiting' THEN 3 WHEN 'queued' THEN 4 "
        "WHEN 'failed' THEN 5 WHEN 'cancelled' THEN 6 ELSE 7 END, t.id DESC LIMIT 100"
    )
    return await db.fetchall(sql)


@router.get("/{task_id}")
async def get_task(task_id: int, _: dict = Depends(current_user)) -> dict:
    task = await db.fetchone(
        TASK_SELECT + "WHERE t.id = ? AND t.deleted_at IS NULL", (task_id,)
    )
    if not task:
        raise HTTPException(status_code=404, detail="Tugas tidak ditemukan.")
    events = await db.fetchall(
        "SELECT e.*, a.name AS agent_name FROM task_events e LEFT JOIN agents a ON e.agent_id=a.id "
        "WHERE e.task_id=? ORDER BY e.id",
        (task_id,),
    )
    messages = await db.fetchall(
        "SELECT m.*, fa.name AS from_name, ta.name AS to_name FROM messages m "
        "LEFT JOIN agents fa ON m.from_agent_id=fa.id LEFT JOIN agents ta ON m.to_agent_id=ta.id "
        "WHERE m.task_id=? ORDER BY m.id",
        (task_id,),
    )
    comments = await db.fetchall(
        "SELECT c.*, a.name AS author_agent_name, a.avatar AS author_agent_avatar "
        "FROM task_comments c LEFT JOIN agents a ON c.author_agent_id=a.id "
        "WHERE c.task_id=? ORDER BY c.id",
        (task_id,),
    )
    artifacts = await db.fetchall(
        "SELECT * FROM task_artifacts WHERE task_id=? ORDER BY version DESC, id DESC", (task_id,)
    )
    collaborators = await db.fetchall(
        "SELECT ta.role, ta.assigned_at, a.id AS agent_id, a.name, a.slug, a.avatar, a.job_title "
        "FROM task_assignments ta JOIN agents a ON ta.agent_id=a.id WHERE ta.task_id=? "
        "ORDER BY CASE ta.role WHEN 'assignee' THEN 0 WHEN 'reviewer' THEN 1 ELSE 2 END, a.name",
        (task_id,),
    )
    children = await db.fetchall(
        "SELECT id, title, status, assigned_agent_id, result, error FROM tasks "
        "WHERE parent_task_id=? AND deleted_at IS NULL",
        (task_id,),
    )
    parent = None
    if task.get("parent_task_id"):
        parent = await db.fetchone(
            "SELECT id, title, status FROM tasks WHERE id=? AND deleted_at IS NULL",
            (task["parent_task_id"],),
        )
    approval = await db.fetchone(
        "SELECT * FROM approvals WHERE task_id=? ORDER BY id DESC LIMIT 1", (task_id,)
    )
    task["stage"] = STAGE_BY_STATUS.get(task["status"], "unknown")
    return {
        "task": task,
        "events": events,
        "messages": messages,
        "comments": comments,
        "artifacts": artifacts,
        "collaborators": collaborators,
        "children": children,
        "parent": parent,
        "approval": approval,
        "counts": {
            "comments": len(comments),
            "artifacts": len(artifacts),
            "collaborators": len(collaborators),
        },
    }


@router.patch("/{task_id}")
async def update_task(
    task_id: int, payload: TaskUpdateIn, user: dict = Depends(current_user)
) -> dict:
    task = await _task_or_404(task_id)
    if task["status"] not in EDITABLE_STATUSES:
        raise HTTPException(
            status_code=400, detail="Tugas yang sedang berjalan/selesai tidak bisa diedit."
        )
    fields = payload.model_dump(exclude_unset=True)
    if not fields:
        raise HTTPException(status_code=400, detail="Tidak ada perubahan.")
    if "deadline" in fields:
        value = fields["deadline"]
        if value is not None:
            value = value.strip()
            if value:
                try:
                    datetime.fromisoformat(value.replace("Z", "+00:00"))
                except ValueError:
                    raise HTTPException(status_code=400, detail="Format deadline tidak valid.") from None
            else:
                value = None
        fields["deadline"] = value
    for key, value in fields.items():
        if key != "deadline" and value is None:
            raise HTTPException(status_code=400, detail=f"Nilai {key} tidak boleh kosong.")

    sets = [f"{key}=?" for key in fields]
    params = list(fields.values())
    sets.append("updated_at=?")
    params.append(now())
    params.append(task_id)
    changed = await db.execute_count(
        f"UPDATE tasks SET {', '.join(sets)} WHERE id=? AND deleted_at IS NULL "
        "AND status IN ('queued','assigned','failed','cancelled')",
        params,
    )
    if changed != 1:
        raise HTTPException(status_code=409, detail="Status tugas berubah; muat ulang lalu coba lagi.")
    changed_fields = sorted(fields)
    await add_task_event(
        task_id,
        task["assigned_agent_id"],
        "updated",
        f"Tugas diperbarui oleh {user['username']}: {', '.join(changed_fields)}.",
        {"fields": changed_fields},
    )
    await log_activity(
        "info", "task", f"Tugas #{task_id} diperbarui oleh {user['username']}.", None, task_id
    )

    # Link attachments to task
    if "attachments" in fields and fields["attachments"] is not None:
        attachment_ids = fields["attachments"]
        if attachment_ids:
            await db.execute(
                "UPDATE task_attachments SET task_id=? WHERE id IN ("
                + ",".join(["?"] * len(attachment_ids))
                + ")",
                [task_id, *attachment_ids],
            )

    return {"ok": True, "updated": changed_fields}


@router.post("/{task_id}/assign")
async def assign_task(
    task_id: int, payload: TaskAssignIn, user: dict = Depends(current_user)
) -> dict:
    task = await _task_or_404(task_id)
    if task["status"] not in ASSIGNABLE_STATUSES:
        raise HTTPException(
            status_code=400, detail="Tugas yang sedang berjalan/delegasi/selesai tidak bisa dipindah."
        )
    agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (payload.agent_id,))
    if not agent or not int(agent.get("is_active") or 0):
        raise HTTPException(status_code=400, detail="Agen tujuan tidak ditemukan atau nonaktif.")
    needs_approval = bool(int(task.get("approval_required") or 0))
    reset_approval = needs_approval and task.get("approval_status") != "approved"
    approval_status = "pending" if reset_approval else task.get("approval_status")
    changed = await db.execute_count(
        "UPDATE tasks SET assigned_agent_id=?, status='queued', started_at=NULL, duration_ms=NULL, "
        "finished_at=NULL, error=NULL, next_attempt_at=NULL, retry_count=0, approval_status=?, updated_at=? "
        "WHERE id=? AND deleted_at IS NULL AND status IN ('queued','assigned','failed','cancelled')",
        (agent["id"], approval_status, now(), task_id),
    )
    if changed != 1:
        raise HTTPException(status_code=409, detail="Status tugas berubah; muat ulang lalu coba lagi.")
    await db.execute(
        "UPDATE task_assignments SET role='collaborator' WHERE task_id=? AND agent_id<>?",
        (task_id, agent["id"]),
    )
    await db.execute(
        "INSERT INTO task_assignments(task_id, agent_id, role, assigned_at) VALUES(?,?,?,?) "
        "ON CONFLICT(task_id, agent_id) DO UPDATE SET role='assignee', assigned_at=excluded.assigned_at",
        (task_id, agent["id"], "assignee", now()),
    )
    if reset_approval and task.get("approval_status") != "pending":
        await db.execute(
            "INSERT INTO approvals(task_id, action, payload, status, requested_by, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (task_id, "task_execution", task["description"], "pending", user["username"], now()),
        )
    await post_message(
        task_id, None, agent["id"], f"Tugas dipindahkan oleh owner:\n{task['title']}", role="owner"
    )
    await add_task_event(
        task_id,
        agent["id"],
        "assigned",
        f"Ditugaskan ulang ke {agent['name']} oleh {user['username']}."
        + (" Menunggu persetujuan ulang." if reset_approval else ""),
    )
    await log_activity(
        "info",
        "task",
        f"Tugas #{task_id} dipindahkan ke {agent['name']} oleh {user['username']}.",
        agent["id"],
        task_id,
    )
    if reset_approval:
        await notify(
            "approval",
            "warning",
            "Persetujuan tugas diperlukan ulang",
            f"Tugas #{task_id}: {task['title']} ditugaskan ulang dan menunggu persetujuan owner.",
            task_id=task_id,
            agent_id=agent["id"],
            dedupe_key=f"approval-task-{task_id}",
        )
    return {
        "ok": True,
        "assigned_agent_id": agent["id"],
        "agent_name": agent["name"],
        "requires_approval": reset_approval,
    }


@router.post("/{task_id}/instructions")
async def add_task_instruction(
    task_id: int, payload: TaskInstructionIn, user: dict = Depends(current_user)
) -> dict:
    task = await _task_or_404(task_id)
    instruction = payload.instruction.strip()
    if not instruction:
        raise HTTPException(status_code=400, detail="Instruksi tidak boleh kosong.")
    created = now()
    comment_id = await db.execute(
        "INSERT INTO task_comments(task_id, author_type, author_agent_id, author_user, body, created_at) "
        "VALUES(?,?,?,?,?,?)",
        (task_id, "owner", None, user["username"], instruction, created),
    )
    applied = False
    requires_approval = False
    if payload.apply_to_description and task["status"] in ("queued", "assigned"):
        description = (task.get("description") or "").rstrip()
        new_description = f"{description}\n\n[Instruksi {created} oleh {user['username']}]\n{instruction}".strip()
        requires_approval = await approval_required_for(f"{task['title']} {instruction}", None)
        if requires_approval:
            changed = await db.execute_count(
                "UPDATE tasks SET description=?, approval_required=1, approval_status='pending', "
                "status='queued', updated_at=? WHERE id=? AND deleted_at IS NULL "
                "AND status IN ('queued','assigned')",
                (new_description, now(), task_id),
            )
        else:
            changed = await db.execute_count(
                "UPDATE tasks SET description=?, updated_at=? WHERE id=? AND deleted_at IS NULL "
                "AND status IN ('queued','assigned')",
                (new_description, now(), task_id),
            )
        applied = changed == 1
        if applied and requires_approval:
            await db.execute(
                "INSERT INTO approvals(task_id, action, payload, status, requested_by, created_at) "
                "VALUES(?,?,?,?,?,?)",
                (task_id, "task_execution", new_description, "pending", user["username"], now()),
            )
    await add_task_event(
        task_id,
        task["assigned_agent_id"],
        "instruction",
        f"Instruksi ditambahkan oleh {user['username']}"
        + (" dan diterapkan." if applied else " (hanya sebagai komentar)."),
        {"comment_id": comment_id, "applied": applied, "requires_approval": requires_approval},
    )
    await log_activity(
        "info", "task", f"Instruksi pada tugas #{task_id} oleh {user['username']}.", None, task_id
    )
    comment = await db.fetchone(
        "SELECT c.*, a.name AS author_agent_name, a.avatar AS author_agent_avatar "
        "FROM task_comments c LEFT JOIN agents a ON c.author_agent_id=a.id WHERE c.id=?",
        (comment_id,),
    )
    return {
        "ok": True,
        "comment": comment,
        "applied": applied,
        "requires_approval": requires_approval and applied,
    }


@router.delete("/{task_id}")
async def delete_task(task_id: int, user: dict = Depends(current_user)) -> dict:
    task = await _task_or_404(task_id)
    if task["status"] not in ("completed", "failed", "cancelled"):
        raise HTTPException(status_code=400, detail="Batalkan tugas terlebih dahulu sebelum menghapus.")
    changed = await db.execute_count(
        "UPDATE tasks SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL",
        (now(), now(), task_id),
    )
    if changed != 1:
        raise HTTPException(status_code=404, detail="Tugas tidak ditemukan.")
    await add_task_event(
        task_id, None, "deleted", f"Tugas dihapus (soft delete) oleh {user['username']}."
    )
    await log_activity(
        "warning", "task", f"Tugas #{task_id} dihapus oleh {user['username']}.", None, task_id
    )
    return {"ok": True, "deleted": task_id}


@router.post("/{task_id}/retry")
async def retry_task(task_id: int, user: dict = Depends(current_user)) -> dict:
    task = await _task_or_404(task_id)
    if task["status"] not in ("failed", "cancelled"):
        raise HTTPException(status_code=400, detail="Hanya tugas gagal/batal yang bisa diulang.")
    agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (task["assigned_agent_id"],))
    if not agent or not int(agent["is_active"]):
        raise HTTPException(status_code=400, detail="Agen penerima nonaktif; aktifkan dulu.")
    needs_approval = bool(int(task.get("approval_required") or 0))
    approval_status = task.get("approval_status")
    if needs_approval and approval_status != "approved":
        approval_status = "pending"
        await db.execute(
            "INSERT INTO approvals(task_id, action, payload, status, requested_by, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (task_id, "task_execution", task["description"], "pending", user["username"], now()),
        )
    await db.execute(
        "UPDATE tasks SET status='queued', retry_count=0, error=NULL, finished_at=NULL, "
        "approval_status=?, next_attempt_at=NULL, updated_at=? WHERE id=?",
        (approval_status, now(), task_id),
    )
    await add_task_event(task_id, agent["id"], "retry", f"Diulang oleh {user['username']}.")
    await log_activity("info", "task", f"Tugas #{task_id} diulang oleh {user['username']}.", agent["id"], task_id)
    if needs_approval and approval_status == "pending":
        await notify(
            "approval",
            "warning",
            "Persetujuan tugas diperlukan ulang",
            f"Tugas #{task_id}: {task['title']} diulang dan menunggu persetujuan owner.",
            task_id=task_id,
            agent_id=agent["id"],
            dedupe_key=f"approval-task-{task_id}",
        )
    return {"ok": True, "requires_approval": needs_approval and approval_status == "pending"}


@router.post("/{task_id}/cancel")
async def cancel_task(task_id: int, user: dict = Depends(current_user)) -> dict:
    task = await _task_or_404(task_id)
    if task["status"] in ("completed", "failed", "cancelled"):
        raise HTTPException(status_code=400, detail="Tugas sudah selesai.")
    tree = await db.fetchall(
        "WITH RECURSIVE tree(id) AS ("
        "SELECT id FROM tasks WHERE id=? "
        "UNION ALL SELECT t.id FROM tasks t JOIN tree ON t.parent_task_id=tree.id"
        ") SELECT id, status, assigned_agent_id FROM tasks WHERE id IN (SELECT id FROM tree)",
        (task_id,),
    )
    targets = [r for r in tree if r["status"] not in ("completed", "failed", "cancelled")]
    # Kunci status di DB dulu agar worker yang sedang berjalan tidak bisa menimpa jadi completed.
    for row in targets:
        await db.execute(
            "UPDATE tasks SET status='cancelled', next_attempt_at=NULL, updated_at=? "
            "WHERE id=? AND status NOT IN ('completed','failed','cancelled')",
            (now(), row["id"]),
        )
    for row in targets:
        active = orchestrator._active.get(row["id"])
        if active and not active.done():
            active.cancel()
    for row in targets:
        await add_task_event(
            row["id"],
            row["assigned_agent_id"],
            "cancelled",
            f"Dibatalkan oleh {user['username']} (termasuk rantai subtask).",
        )
        if row["assigned_agent_id"]:
            agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (row["assigned_agent_id"],))
            if agent and agent.get("current_task_id") == row["id"]:
                await set_agent_status(agent["id"], "idle", None)
    await log_activity(
        "warning",
        "task",
        f"Tugas #{task_id} dibatalkan oleh {user['username']} ({len(targets)} tugas termasuk subtask).",
        None,
        task_id,
    )
    await notify(
        "task",
        "warning",
        f"Tugas #{task_id} dibatalkan",
        f"Dibatalkan oleh {user['username']} ({len(targets)} tugas termasuk subtask).",
        task_id=task_id,
        agent_id=task.get("assigned_agent_id"),
        dedupe_key=f"task-cancelled:{task_id}",
    )
    return {"ok": True, "cancelled": len(targets)}


@router.post("/{task_id}/approval")
async def decide_approval(
    task_id: int, payload: ApprovalIn, user: dict = Depends(current_user)
) -> dict:
    task = await _task_or_404(task_id)
    if not int(task.get("approval_required") or 0):
        raise HTTPException(status_code=400, detail="Tugas ini tidak memerlukan persetujuan.")
    new_status = "approved" if payload.approve else "rejected"
    task_status = "queued" if payload.approve else "cancelled"
    changed = await db.execute_count(
        "UPDATE tasks SET approval_status=?, status=?, updated_at=? "
        "WHERE id=? AND status NOT IN ('completed','failed','cancelled')",
        (new_status, task_status, now(), task_id),
    )
    if changed != 1:
        raise HTTPException(status_code=400, detail="Tugas sudah selesai/batal; keputusan approval tidak berlaku.")
    await db.execute(
        "UPDATE approvals SET status=?, decided_by=?, decided_at=? WHERE task_id=?",
        (new_status, user["username"], now(), task_id),
    )
    await add_task_event(
        task_id,
        task["assigned_agent_id"],
        "approved" if payload.approve else "rejected",
        f"{'Disetujui' if payload.approve else 'Ditolak'} oleh {user['username']}.",
    )
    await log_activity(
        "info",
        "approval",
        f"Tugas #{task_id} {'disetujui' if payload.approve else 'ditolak'} oleh {user['username']}.",
        None,
        task_id,
    )
    await notify(
        "task",
        "success" if payload.approve else "warning",
        f"Tugas #{task_id} {'disetujui' if payload.approve else 'ditolak'}",
        f"{'Disetujui' if payload.approve else 'Ditolak'} oleh {user['username']}.",
        task_id=task_id,
        agent_id=task["assigned_agent_id"],
        dedupe_key=f"approval-decision-{task_id}",
    )
    return {"ok": True, "approval_status": new_status}

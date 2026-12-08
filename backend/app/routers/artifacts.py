from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse

from ..artifacts import PREVIEWABLE_MIME, artifact_file, safe_filename
from ..db import db
from ..deps import current_user

router = APIRouter(prefix="/api/artifacts", tags=["artifacts"])

ARTIFACT_SELECT = (
    "SELECT ar.*, t.title AS task_title, t.status AS task_status, "
    "a.name AS agent_name, a.avatar AS agent_avatar "
    "FROM task_artifacts ar JOIN tasks t ON ar.task_id=t.id "
    "LEFT JOIN agents a ON ar.agent_id=a.id "
)


async def _artifact_or_404(artifact_id: int) -> dict:
    row = await db.fetchone(
        ARTIFACT_SELECT + "WHERE ar.id=? AND t.deleted_at IS NULL", (artifact_id,)
    )
    if not row:
        raise HTTPException(status_code=404, detail="Artefak tidak ditemukan.")
    return row


@router.get("")
async def list_artifacts(
    task_id: int | None = None,
    agent_id: int | None = None,
    mime: str | None = None,
    q: str | None = None,
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = ARTIFACT_SELECT + "WHERE t.deleted_at IS NULL"
    params: list = []
    if task_id:
        sql += " AND ar.task_id=?"
        params.append(task_id)
    if agent_id:
        sql += " AND ar.agent_id=?"
        params.append(agent_id)
    if mime:
        sql += " AND ar.mime_type=?"
        params.append(mime)
    if q:
        sql += " AND (ar.filename LIKE ? OR t.title LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like])
    sql += " ORDER BY ar.id DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    return await db.fetchall(sql, params)


@router.get("/{artifact_id}")
async def get_artifact_detail(artifact_id: int, _: dict = Depends(current_user)) -> dict:
    return await _artifact_or_404(artifact_id)


@router.get("/{artifact_id}/preview")
async def preview_artifact(artifact_id: int, _: dict = Depends(current_user)) -> FileResponse:
    row = await _artifact_or_404(artifact_id)
    mime = str(row.get("mime_type") or "application/octet-stream")
    if mime not in PREVIEWABLE_MIME:
        raise HTTPException(
            status_code=415, detail="Pratinjau tidak tersedia untuk tipe file ini; gunakan unduhan."
        )
    try:
        path = artifact_file(str(row["stored_path"]))
    except (ValueError, FileNotFoundError):
        raise HTTPException(status_code=404, detail="File artefak tidak ditemukan.") from None
    filename = safe_filename(str(row["filename"]))
    return FileResponse(
        path,
        media_type=mime,
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.get("/{artifact_id}/download")
async def download_artifact(artifact_id: int, _: dict = Depends(current_user)) -> FileResponse:
    row = await _artifact_or_404(artifact_id)
    try:
        path = artifact_file(str(row["stored_path"]))
    except (ValueError, FileNotFoundError):
        raise HTTPException(status_code=404, detail="File artefak tidak ditemukan.") from None
    return FileResponse(
        path,
        filename=safe_filename(str(row["filename"])),
        media_type=str(row.get("mime_type") or "application/octet-stream"),
    )

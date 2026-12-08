from __future__ import annotations

import hashlib
import os
from pathlib import Path

from .config import settings
from .db import MIME_BY_SUFFIX, db, now
from .events import broadcast

PREVIEWABLE_MIME = {
    "text/plain",
    "text/markdown",
    "text/csv",
    "application/json",
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "application/pdf",
}


class ArtifactSecurityError(ValueError):
    pass


def resolve_workspace_path(stored_path: str) -> Path:
    rel = str(stored_path or "").strip().replace("\\", "/")
    if not rel:
        raise ArtifactSecurityError("Path artefak kosong.")
    pure = Path(rel)
    if pure.is_absolute() or any(part == ".." for part in pure.parts):
        raise ArtifactSecurityError("Path artefak tidak valid.")
    root = settings.workspace_dir.resolve()
    path = (root / pure).resolve()
    if path == root or root not in path.parents:
        raise ArtifactSecurityError("Path artefak keluar dari workspace.")
    return path


def artifact_file(stored_path: str) -> Path:
    path = resolve_workspace_path(stored_path)
    if not path.is_file():
        raise FileNotFoundError("File artefak tidak ditemukan.")
    return path


def safe_filename(filename: str, fallback: str = "artifact") -> str:
    name = Path(str(filename or "")).name.strip()
    name = "".join(
        ch if 32 <= ord(ch) < 127 and ch not in '"\\;,' else "_"
        for ch in name
    ).strip(" ._")
    return name or fallback


async def save_result_artifact(task: dict, agent: dict, text: str) -> str:
    task_id = int(task["id"])
    folder = settings.workspace_dir / f"task_{task_id}"
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        folder.chmod(0o700)
    except OSError:
        pass

    version = int(await db.scalar("SELECT COALESCE(MAX(version),0) FROM task_artifacts WHERE task_id=?", (task_id,)) or 0) + 1
    while True:
        filename = "result.md" if version == 1 else f"result-v{version}.md"
        path = folder / filename
        if not path.exists():
            break
        version += 1

    created = now()
    body = (
        f"# {task['title']}\n\n"
        f"- Agen: {agent['name']} ({agent['job_title']})\n"
        f"- Tugas #{task_id}\n"
        f"- Waktu: {created}\n"
        f"- Versi: {version}\n\n---\n\n{text}\n"
    )
    data = body.encode("utf-8")
    path.write_bytes(data)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass

    stored_path = f"task_{task_id}/{filename}"
    try:
        artifact_id = await db.execute(
            "INSERT INTO task_artifacts(task_id, agent_id, filename, stored_path, mime_type, "
            "size_bytes, sha256, version, created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                task_id,
                agent.get("id"),
                filename,
                stored_path,
                MIME_BY_SUFFIX.get(path.suffix.lower(), "application/octet-stream"),
                len(data),
                hashlib.sha256(data).hexdigest(),
                version,
                created,
            ),
        )
    except Exception:
        try:
            path.unlink()
        except OSError:
            pass
        raise

    await broadcast(
        "task.artifact_created",
        {
            "id": artifact_id,
            "task_id": task_id,
            "agent_id": agent.get("id"),
            "filename": filename,
            "stored_path": stored_path,
            "mime_type": MIME_BY_SUFFIX.get(path.suffix.lower(), "application/octet-stream"),
            "size_bytes": len(data),
            "version": version,
            "created_at": created,
        },
    )
    return stored_path

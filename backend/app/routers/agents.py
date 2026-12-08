from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException

from ..db import db, now
from ..deps import current_user
from ..schemas import AgentCreateIn, AgentUpdateIn
from ..services import log_activity, notify

router = APIRouter(prefix="/api", tags=["agents"])

AGENT_SELECT = (
    "SELECT a.*, d.name AS dept_name, d.key AS dept_key, d.color AS dept_color, "
    "d.emoji AS dept_emoji, d.desk_x, d.desk_y, p.name AS provider_name, p.type AS provider_type "
    "FROM agents a LEFT JOIN departments d ON a.department_id = d.id "
    "LEFT JOIN providers p ON a.provider_id = p.id "
)


async def _resolve_provider_for_agent(provider_id: int | None) -> dict | None:
    if provider_id is not None:
        provider = await db.fetchone("SELECT * FROM providers WHERE id=? AND enabled=1", (provider_id,))
        if not provider:
            return None
        return provider
    return await db.fetchone("SELECT * FROM providers WHERE enabled=1 AND is_default=1 ORDER BY id LIMIT 1")


async def _validate_agent_provider_model(provider_id: int | None, model: str | None) -> None:
    provider = await _resolve_provider_for_agent(provider_id)
    if provider is None:
        raise HTTPException(status_code=400, detail="Provider aktif tidak ditemukan. Konfigurasikan di AI Settings.")
    if model:
        model_row = await db.fetchone(
            "SELECT m.id FROM models m WHERE m.provider_id=? AND m.name=? LIMIT 1",
            (provider["id"], model),
        )
        if not model_row:
            raise HTTPException(
                status_code=400,
                detail=f"Model '{model}' tidak terdaftar untuk provider '{provider['name']}'."
                " Unduh (pull) model terlebih dahulu di AI Settings.",
            )


@router.get("/departments")
async def list_departments(_: dict = Depends(current_user)) -> list[dict]:
    return await db.fetchall("SELECT * FROM departments ORDER BY id")


@router.get("/agents")
async def list_agents(_: dict = Depends(current_user)) -> list[dict]:
    agents = await db.fetchall(AGENT_SELECT + "ORDER BY a.id")
    for a in agents:
        a["active_tasks"] = int(
            await db.scalar(
                "SELECT COUNT(*) FROM tasks WHERE assigned_agent_id=? AND status IN ('assigned','running','queued')",
                (a["id"],),
            )
            or 0
        )
    return agents


@router.get("/agents/{agent_id}")
async def get_agent(agent_id: int, _: dict = Depends(current_user)) -> dict:
    agent = await db.fetchone(AGENT_SELECT + "WHERE a.id = ?", (agent_id,))
    if not agent:
        raise HTTPException(status_code=404, detail="Agen tidak ditemukan.")
    tasks = await db.fetchall(
        "SELECT id, title, status, priority, created_at, finished_at, duration_ms, token_usage "
        "FROM tasks WHERE assigned_agent_id=? ORDER BY id DESC LIMIT 15",
        (agent_id,),
    )
    logs = await db.fetchall(
        "SELECT * FROM activity_logs WHERE actor_agent_id=? ORDER BY id DESC LIMIT 15",
        (agent_id,),
    )
    messages = await db.fetchall(
        "SELECT * FROM messages WHERE from_agent_id=? OR to_agent_id=? ORDER BY id DESC LIMIT 15",
        (agent_id, agent_id),
    )
    stats = {
        "completed": int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE assigned_agent_id=? AND status='completed'", (agent_id,)) or 0),
        "failed": int(await db.scalar("SELECT COUNT(*) FROM tasks WHERE assigned_agent_id=? AND status='failed'", (agent_id,)) or 0),
        "tokens": int(await db.scalar("SELECT COALESCE(SUM(token_usage),0) FROM tasks WHERE assigned_agent_id=?", (agent_id,)) or 0),
        "avg_duration_ms": float(await db.scalar("SELECT COALESCE(AVG(duration_ms),0) FROM tasks WHERE assigned_agent_id=? AND duration_ms IS NOT NULL", (agent_id,)) or 0),
    }
    return {"agent": agent, "tasks": tasks, "logs": logs, "messages": messages, "stats": stats}


@router.post("/agents")
async def create_agent(payload: AgentCreateIn, user: dict = Depends(current_user)) -> dict:
    exists = await db.fetchone("SELECT id FROM agents WHERE slug=?", (payload.slug,))
    if exists:
        raise HTTPException(status_code=400, detail="Slug agen sudah dipakai.")
    dept = await db.fetchone("SELECT id FROM departments WHERE id=?", (payload.department_id,))
    if not dept:
        raise HTTPException(status_code=400, detail="Departemen tidak ditemukan.")
    await _validate_agent_provider_model(payload.provider_id, payload.model)
    agent_id = await db.execute(
        "INSERT INTO agents(name, slug, department_id, job_title, avatar, personality, system_prompt, "
        "capabilities, provider_id, model, memory_config, status, is_active, created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            payload.name,
            payload.slug,
            payload.department_id,
            payload.job_title,
            payload.avatar,
            payload.personality,
            payload.system_prompt,
            payload.capabilities,
            payload.provider_id,
            payload.model,
            payload.memory_config,
            "idle",
            payload.is_active,
            now(),
        ),
    )
    await log_activity("info", "employee", f"Agen baru dibuat: {payload.name}.", meta={"agent_id": agent_id})
    return {"ok": True, "id": agent_id}


@router.put("/agents/{agent_id}")
async def update_agent(
    agent_id: int, payload: AgentUpdateIn, user: dict = Depends(current_user)
) -> dict:
    existing = await db.fetchone("SELECT * FROM agents WHERE id=?", (agent_id,))
    if not existing:
        raise HTTPException(status_code=404, detail="Agen tidak ditemukan.")
    fields = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if not fields:
        return {"ok": True}
    if "memory_config" in fields and isinstance(fields["memory_config"], (dict, list)):
        fields["memory_config"] = json.dumps(fields["memory_config"])
    new_provider_id = fields.get("provider_id", existing["provider_id"])
    new_model = fields.get("model", existing["model"])
    await _validate_agent_provider_model(new_provider_id, new_model)
    sets = ", ".join(f"{k} = ?" for k in fields)
    await db.execute(f"UPDATE agents SET {sets} WHERE id = ?", (*fields.values(), agent_id))
    await log_activity("info", "employee", f"Profil agen diperbarui: {existing['name']}.", meta={"agent_id": agent_id})
    return {"ok": True}


@router.post("/agents/{agent_id}/toggle")
async def toggle_agent(agent_id: int, user: dict = Depends(current_user)) -> dict:
    agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (agent_id,))
    if not agent:
        raise HTTPException(status_code=404, detail="Agen tidak ditemukan.")
    new_active = 0 if int(agent["is_active"]) else 1
    new_status = "inactive" if new_active == 0 else "idle"
    await db.execute(
        "UPDATE agents SET is_active=?, status=? WHERE id=?", (new_active, new_status, agent_id)
    )
    await log_activity(
        "info",
        "employee",
        f"Agen {agent['name']} {'diaktifkan' if new_active else 'dinonaktifkan'}.",
        meta={"agent_id": agent_id},
    )
    await notify(
        "agent",
        "info" if new_active else "warning",
        f"Agen {agent['name']} {'diaktifkan' if new_active else 'dinonaktifkan'}",
        f"Agen {agent['name']} {'diaktifkan' if new_active else 'dinonaktifkan'} oleh owner.",
        agent_id=agent_id,
        dedupe_key=f"agent-toggle:{agent_id}:{new_active}",
    )
    return {"ok": True, "is_active": new_active}


@router.delete("/agents/{agent_id}")
async def delete_agent(agent_id: int, user: dict = Depends(current_user)) -> dict:
    agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (agent_id,))
    if not agent:
        raise HTTPException(status_code=404, detail="Agen tidak ditemukan.")
    if agent["slug"] == "ceo":
        raise HTTPException(status_code=400, detail="CEO/Orchestrator tidak bisa dihapus.")
    active_tasks = int(await db.scalar(
        "SELECT COUNT(*) FROM tasks WHERE assigned_agent_id=? AND status IN ('assigned','running','queued')",
        (agent_id,),
    ) or 0)
    if active_tasks > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Tidak bisa menghapus {agent['name']}: masih memiliki {active_tasks} tugas aktif.",
        )
    await db.execute("DELETE FROM agent_memory WHERE agent_id=?", (agent_id,))
    await db.execute("DELETE FROM messages WHERE from_agent_id=? OR to_agent_id=?", (agent_id, agent_id))
    await db.execute("DELETE FROM task_assignments WHERE agent_id=?", (agent_id,))
    await db.execute("DELETE FROM tasks WHERE assigned_agent_id=?", (agent_id,))
    await db.execute("DELETE FROM agents WHERE id=?", (agent_id,))
    await log_activity(
        "warning",
        "employee",
        f"Agen {agent['name']} ({agent['slug']}) dihapus/dipecat oleh owner.",
        meta={"agent_id": agent_id},
    )
    await notify(
        "employee",
        "warning",
        f"Agen {agent['name']} dipecat",
        f"Agen {agent['name']} telah dihapus dari kantor oleh owner.",
        agent_id=None,
        dedupe_key=f"agent-delete:{agent_id}",
    )
    return {"ok": True, "name": agent["name"]}

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from ..adapters import AdapterError
from ..adapters.model_manager import (
    delete_model,
    list_loaded,
    provider_health,
    pull_status,
    refresh_models,
    start_pull,
)
from ..db import db, now
from ..deps import current_user
from ..schemas import (
    DefaultModelIn,
    ProviderCreateIn,
    ProviderUpdateIn,
    PullModelIn,
    PromptTemplateIn,
    PromptTemplateOut,
    ProviderQuotaIn,
    ProviderQuotaOut,
    UsageAlertOut,
)
from ..services import log_activity, notify

router = APIRouter(prefix="/api", tags=["ai"])


def _mask_provider(row: dict) -> dict:
    out = dict(row)
    out["has_api_key"] = bool(out.pop("api_key", None))
    return out


def _prompt_row(row: dict[str, Any]) -> dict[str, Any]:
    out = dict(row)
    try:
        out["variables"] = json.loads(out.get("variables") or "[]")
    except Exception:  # noqa: BLE001
        out["variables"] = []
    return out


async def _is_free_mode() -> bool:
    return (await db.get_setting("free_mode", "true")) == "true"


@router.get("/providers")
async def list_providers(_: dict = Depends(current_user)) -> list[dict]:
    rows = await db.fetchall("SELECT * FROM providers ORDER BY is_default DESC, id")
    return [_mask_provider(r) for r in rows]


@router.post("/providers")
async def create_provider(payload: ProviderCreateIn, _: dict = Depends(current_user)) -> dict:
    if payload.is_paid and await _is_free_mode():
        raise HTTPException(
            status_code=400,
            detail="FREE MODE aktif: provider berbayar ditolak. Nonaktifkan Free Mode secara eksplisit terlebih dahulu.",
        )
    if not payload.base_url:
        raise HTTPException(status_code=400, detail="base_url wajib diisi.")
    exists = await db.fetchone("SELECT id FROM providers WHERE name=?", (payload.name,))
    if exists:
        raise HTTPException(status_code=400, detail="Nama provider sudah ada.")
    pid = await db.execute(
        "INSERT INTO providers(name, type, base_url, api_key, is_paid, enabled, is_default, created_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (payload.name, payload.type, payload.base_url, payload.api_key, int(payload.is_paid), int(payload.enabled), 0, now()),
    )
    await log_activity("info", "provider", f"Provider AI ditambahkan: {payload.name} ({payload.type}).")
    return {"ok": True, "id": pid}


@router.put("/providers/{provider_id}")
async def update_provider(
    provider_id: int, payload: ProviderUpdateIn, _: dict = Depends(current_user)
) -> dict:
    existing = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not existing:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_paid") and await _is_free_mode():
        raise HTTPException(status_code=400, detail="FREE MODE aktif: tidak bisa menandai provider berbayar.")
    if "api_key" in data and data["api_key"] == "":
        data.pop("api_key")
    if not data:
        return {"ok": True}
    if "enabled" in data:
        data["enabled"] = int(data["enabled"])
    if "is_paid" in data:
        data["is_paid"] = int(data["is_paid"])
    sets = ", ".join(f"{k}=?" for k in data)
    await db.execute(f"UPDATE providers SET {sets} WHERE id=?", (*data.values(), provider_id))
    await log_activity("info", "provider", f"Provider diperbarui: {existing['name']}.")
    return {"ok": True}


@router.delete("/providers/{provider_id}")
async def delete_provider(provider_id: int, _: dict = Depends(current_user)) -> dict:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    if int(provider.get("is_default") or 0):
        raise HTTPException(status_code=400, detail="Provider default tidak bisa dihapus. Ganti default dulu.")
    used = int(await db.scalar("SELECT COUNT(*) FROM agents WHERE provider_id=?", (provider_id,)) or 0)
    if used:
        raise HTTPException(
            status_code=400, detail=f"Provider masih dipakai {used} agen. Pindahkan agen ke provider lain dulu."
        )
    await db.execute("DELETE FROM models WHERE provider_id=?", (provider_id,))
    await db.execute("DELETE FROM providers WHERE id=?", (provider_id,))
    await log_activity("warning", "provider", f"Provider dihapus: {provider['name']}.")
    return {"ok": True}


@router.post("/providers/{provider_id}/test")
async def test_provider(provider_id: int, _: dict = Depends(current_user)) -> dict:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    result = await provider_health(provider)
    if not result.get("ok"):
        await notify(
            "provider",
            "warning",
            f"Provider {provider['name']} tidak tersedia",
            result.get("detail", "Pemeriksaan provider gagal."),
            agent_id=None,
            dedupe_key=f"provider-unavailable:{provider_id}",
        )
    return result


@router.post("/providers/{provider_id}/refresh")
async def refresh_provider_models(provider_id: int, _: dict = Depends(current_user)) -> dict:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    try:
        models = await refresh_models(provider)
    except AdapterError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Gagal mengambil model: {exc}") from exc
    await log_activity("info", "model", f"{len(models)} model ditemukan pada {provider['name']}.")
    return {"ok": True, "count": len(models)}


@router.get("/models")
async def list_models(
    provider_id: int | None = None,
    _: dict = Depends(current_user),
) -> list[dict]:
    sql = (
        "SELECT m.*, p.name AS provider_name, p.type AS provider_type, p.is_paid AS provider_is_paid "
        "FROM models m LEFT JOIN providers p ON m.provider_id=p.id WHERE 1=1"
    )
    params: list = []
    if provider_id is not None:
        sql += " AND m.provider_id=?"
        params.append(provider_id)
    sql += " ORDER BY m.installed DESC, m.name"
    rows = await db.fetchall(sql, params)
    for r in rows:
        r.pop("raw", None)
    return rows


@router.post("/models/pull")
async def pull_model(payload: PullModelIn, _: dict = Depends(current_user)) -> dict:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (payload.provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    result = start_pull(provider, payload.name)
    await log_activity("info", "model", f"Mulai mengunduh model '{payload.name}'.")
    return result


@router.get("/models/pull-status")
async def get_pull_status(provider_id: int, name: str, _: dict = Depends(current_user)) -> dict:
    return pull_status(provider_id, name) or {"status": "unknown"}


@router.delete("/models/{provider_id}/{name}")
async def remove_model(provider_id: int, name: str, _: dict = Depends(current_user)) -> dict:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    model = await db.fetchone("SELECT * FROM models WHERE provider_id=? AND name=?", (provider_id, name))
    if model and int(model.get("is_default") or 0):
        raise HTTPException(status_code=400, detail="Model default tidak bisa dihapus. Ganti default dulu.")
    try:
        return await delete_model(provider, name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/models/default")
async def set_default_model(payload: DefaultModelIn, _: dict = Depends(current_user)) -> dict:
    model = await db.fetchone("SELECT * FROM models WHERE name=?", (payload.model,))
    if not model:
        raise HTTPException(status_code=404, detail="Model tidak ditemukan pada katalog.")
    if not int(model.get("installed") or 0):
        raise HTTPException(status_code=400, detail="Model belum terpasang. Unduh (pull) terlebih dahulu.")
    await db.execute("UPDATE models SET is_default=0")
    await db.execute("UPDATE models SET is_default=1 WHERE name=?", (payload.model,))
    await db.set_setting("default_model", payload.model)
    await log_activity("info", "model", f"Model default diubah ke '{payload.model}'.")
    return {"ok": True}


@router.get("/models/loaded")
async def loaded_models(provider_id: int, _: dict = Depends(current_user)) -> list[dict]:
    provider = await db.fetchone("SELECT * FROM providers WHERE id=?", (provider_id,))
    if not provider:
        return []
    return await list_loaded(provider)


@router.get("/ai/usage")
async def ai_usage(
    agent_id: int | None = None,
    provider_id: int | None = None,
    model: str | None = None,
    from_: str | None = Query(None, alias="from"),
    to: str | None = None,
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> dict:
    sql = "SELECT * FROM ai_usage WHERE 1=1"
    params: list[Any] = []
    if agent_id is not None:
        sql += " AND agent_id=?"
        params.append(agent_id)
    if provider_id is not None:
        sql += " AND provider_id=?"
        params.append(provider_id)
    if model:
        sql += " AND model=?"
        params.append(model)
    if from_:
        sql += " AND created_at >= ?"
        params.append(from_)
    if to:
        sql += " AND created_at <= ?"
        params.append(to)

    count_row = await db.fetchone(f"SELECT COUNT(*) AS c FROM ({sql})", params)
    total = int(count_row["c"]) if count_row else 0

    summary_row = await db.fetchone(
        "SELECT COALESCE(SUM(total_tokens),0) AS total_tokens, COALESCE(SUM(input_tokens),0) AS input_tokens, "
        "COALESCE(SUM(output_tokens),0) AS output_tokens, COUNT(*) AS requests, "
        "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS failures, "
        "ROUND(AVG(latency_ms),1) AS avg_latency_ms FROM ai_usage"
    )
    summary = dict(summary_row) if summary_row else {}

    by_agent = await db.fetchall(
        "SELECT a.id, a.name, a.slug, "
        "COALESCE(SUM(u.total_tokens),0) AS tokens, COALESCE(SUM(u.input_tokens),0) AS input_tokens, "
        "COALESCE(SUM(u.output_tokens),0) AS output_tokens, COUNT(u.id) AS requests, "
        "SUM(CASE WHEN u.status='error' THEN 1 ELSE 0 END) AS failures, "
        "ROUND(AVG(u.latency_ms),1) AS avg_latency_ms "
        "FROM agents a LEFT JOIN ai_usage u ON u.agent_id=a.id "
        "GROUP BY a.id ORDER BY tokens DESC"
    )
    by_provider = await db.fetchall(
        "SELECT p.id, p.name, p.type, "
        "COALESCE(SUM(u.total_tokens),0) AS tokens, COALESCE(SUM(u.input_tokens),0) AS input_tokens, "
        "COALESCE(SUM(u.output_tokens),0) AS output_tokens, COUNT(u.id) AS requests, "
        "SUM(CASE WHEN u.status='error' THEN 1 ELSE 0 END) AS failures "
        "FROM providers p LEFT JOIN ai_usage u ON u.provider_id=p.id "
        "GROUP BY p.id ORDER BY tokens DESC"
    )
    by_model = await db.fetchall(
        "SELECT u.model, u.provider_type, "
        "COALESCE(SUM(u.total_tokens),0) AS tokens, COALESCE(SUM(u.input_tokens),0) AS input_tokens, "
        "COALESCE(SUM(u.output_tokens),0) AS output_tokens, COUNT(u.id) AS requests, "
        "SUM(CASE WHEN u.status='error' THEN 1 ELSE 0 END) AS failures, "
        "ROUND(AVG(u.latency_ms),1) AS avg_latency_ms "
        "FROM ai_usage u GROUP BY u.model, u.provider_type ORDER BY tokens DESC"
    )

    sql += " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    rows = await db.fetchall(sql, params)

    loaded = []
    provider = await db.fetchone("SELECT * FROM providers WHERE type='ollama' AND enabled=1 ORDER BY id LIMIT 1")
    if provider:
        loaded = await list_loaded(provider)

    return {
        "items": rows,
        "total": total,
        "limit": limit,
        "offset": offset,
        "summary": summary,
        "by_agent": by_agent,
        "by_provider": by_provider,
        "by_model": by_model,
        "loaded_models": [
            {"name": m.get("name"), "size_vram": m.get("size_vram"), "size": m.get("size")} for m in loaded
        ],
        "free_mode": await _is_free_mode(),
    }


@router.get("/ai/prompts")
async def list_prompts(
    category: str | None = None,
    q: str | None = None,
    favorite: bool | None = None,
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0, ge=0),
    _: dict = Depends(current_user),
) -> dict[str, Any]:
    sql = "SELECT * FROM prompt_templates WHERE 1=1"
    params: list[Any] = []
    if category:
        sql += " AND category=?"
        params.append(category)
    if q:
        sql += " AND (name LIKE ? OR content LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like])
    if favorite is not None:
        sql += " AND is_favorite=?"
        params.append(1 if favorite else 0)
    count_row = await db.fetchone(f"SELECT COUNT(*) AS c FROM ({sql})", params)
    total = int(count_row["c"]) if count_row else 0
    sql += " ORDER BY is_favorite DESC, name ASC, id DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])
    rows = await db.fetchall(sql, params)
    return {"items": [_prompt_row(r) for r in rows], "total": total, "limit": limit, "offset": offset}


@router.post("/ai/prompts", response_model=PromptTemplateOut)
async def create_prompt(payload: PromptTemplateIn, _: dict = Depends(current_user)) -> dict[str, Any]:
    created = now()
    prompt_id = await db.execute(
        "INSERT INTO prompt_templates(name, category, content, variables, is_favorite, version, created_at, updated_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (
            payload.name,
            payload.category,
            payload.content,
            json.dumps(payload.variables, ensure_ascii=False),
            1 if payload.is_favorite else 0,
            1,
            created,
            created,
        ),
    )
    row = await db.fetchone("SELECT * FROM prompt_templates WHERE id=?", (prompt_id,))
    return _prompt_row(row)


@router.get("/ai/prompts/{prompt_id}", response_model=PromptTemplateOut)
async def get_prompt(prompt_id: int, _: dict = Depends(current_user)) -> dict[str, Any]:
    row = await db.fetchone("SELECT * FROM prompt_templates WHERE id=?", (prompt_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Template prompt tidak ditemukan.")
    return _prompt_row(row)


@router.put("/ai/prompts/{prompt_id}", response_model=PromptTemplateOut)
async def update_prompt(
    prompt_id: int, payload: PromptTemplateIn, _: dict = Depends(current_user)
) -> dict[str, Any]:
    row = await db.fetchone("SELECT * FROM prompt_templates WHERE id=?", (prompt_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Template prompt tidak ditemukan.")
    updated = now()
    await db.execute(
        "UPDATE prompt_templates SET name=?, category=?, content=?, variables=?, is_favorite=?, "
        "version=version+1, updated_at=? WHERE id=?",
        (
            payload.name,
            payload.category,
            payload.content,
            json.dumps(payload.variables, ensure_ascii=False),
            1 if payload.is_favorite else 0,
            updated,
            prompt_id,
        ),
    )
    row = await db.fetchone("SELECT * FROM prompt_templates WHERE id=?", (prompt_id,))
    return _prompt_row(row)


@router.delete("/ai/prompts/{prompt_id}")
async def delete_prompt(prompt_id: int, _: dict = Depends(current_user)) -> dict[str, Any]:
    row = await db.fetchone("SELECT id FROM prompt_templates WHERE id=?", (prompt_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Template prompt tidak ditemukan.")
    await db.execute("DELETE FROM prompt_templates WHERE id=?", (prompt_id,))
    return {"ok": True, "id": prompt_id}


# ---------------------------------------------------------------------------
# Free-tier Monitoring: quotas & alerts
# ---------------------------------------------------------------------------


def _quota_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "provider_id": row["provider_id"],
        "quota_type": row["quota_type"],
        "quota_value": row["quota_value"],
        "used_value": row["used_value"],
        "reset_period": row["reset_period"],
        "alert_threshold": row["alert_threshold"],
        "cost_per_token_input": row["cost_per_token_input"],
        "cost_per_token_output": row["cost_per_token_output"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("/ai/quotas")
async def list_quotas(_: dict = Depends(current_user)) -> dict[str, Any]:
    rows = await db.fetchall("SELECT * FROM provider_quotas ORDER BY provider_id, quota_type")
    return {"items": [_quota_row(r) for r in rows]}


@router.put("/ai/quotas/{provider_id}")
async def update_quota(
    provider_id: int,
    payload: ProviderQuotaIn,
    _: dict = Depends(current_user),
) -> dict[str, Any]:
    provider = await db.fetchone("SELECT id FROM providers WHERE id=?", (provider_id,))
    if not provider:
        raise HTTPException(status_code=404, detail="Provider tidak ditemukan.")
    existing = await db.fetchone(
        "SELECT id FROM provider_quotas WHERE provider_id=? AND quota_type=?",
        (provider_id, payload.quota_type),
    )
    created = now()
    if existing:
        await db.execute(
            "UPDATE provider_quotas SET quota_value=?, reset_period=?, alert_threshold=?, "
            "cost_per_token_input=?, cost_per_token_output=?, updated_at=? "
            "WHERE id=?",
            (
                payload.quota_value,
                payload.reset_period,
                payload.alert_threshold,
                payload.cost_per_token_input,
                payload.cost_per_token_output,
                created,
                existing["id"],
            ),
        )
        row = await db.fetchone("SELECT * FROM provider_quotas WHERE id=?", (existing["id"],))
    else:
        quota_id = await db.execute(
            "INSERT INTO provider_quotas(provider_id, quota_type, quota_value, used_value, "
            "reset_period, alert_threshold, cost_per_token_input, cost_per_token_output, "
            "created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                provider_id,
                payload.quota_type,
                payload.quota_value,
                0,
                payload.reset_period,
                payload.alert_threshold,
                payload.cost_per_token_input,
                payload.cost_per_token_output,
                created,
                created,
            ),
        )
        row = await db.fetchone("SELECT * FROM provider_quotas WHERE id=?", (quota_id,))
    return _quota_row(row)


@router.get("/ai/alerts")
async def list_alerts(_: dict = Depends(current_user)) -> dict[str, Any]:
    rows = await db.fetchall(
        "SELECT * FROM ai_usage_alerts ORDER BY created_at DESC LIMIT 100"
    )
    return {
        "items": [
            {
                "id": r["id"],
                "provider_id": r["provider_id"],
                "alert_type": r["alert_type"],
                "message": r["message"],
                "severity": r["severity"],
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }

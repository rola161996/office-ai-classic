from __future__ import annotations

import json
from typing import Any

from .db import db, now
from .events import broadcast

_UNSET = object()


async def log_activity(
    level: str,
    category: str,
    message: str,
    actor_agent_id: int | None = None,
    task_id: int | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    created = now()
    row_id = await db.execute(
        "INSERT INTO activity_logs(level, category, actor_agent_id, task_id, message, meta, created_at) "
        "VALUES(?,?,?,?,?,?,?)",
        (
            level,
            category,
            actor_agent_id,
            task_id,
            message,
            json.dumps(meta) if meta else None,
            created,
        ),
    )
    await broadcast(
        "activity",
        {
            "id": row_id,
            "level": level,
            "category": category,
            "actor_agent_id": actor_agent_id,
            "task_id": task_id,
            "message": message,
            "meta": meta,
            "created_at": created,
        },
    )


async def add_task_event(
    task_id: int,
    agent_id: int | None,
    type_: str,
    message: str = "",
    payload: Any = None,
    tokens: int | None = None,
    duration_ms: int | None = None,
) -> None:
    created = now()
    row_id = await db.execute(
        "INSERT INTO task_events(task_id, agent_id, type, message, payload, tokens, duration_ms, created_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (
            task_id,
            agent_id,
            type_,
            message,
            json.dumps(payload, ensure_ascii=False) if payload is not None else None,
            tokens,
            duration_ms,
            created,
        ),
    )
    await broadcast(
        "task_event",
        {
            "id": row_id,
            "task_id": task_id,
            "agent_id": agent_id,
            "type": type_,
            "message": message,
            "tokens": tokens,
            "duration_ms": duration_ms,
            "created_at": created,
        },
    )


async def set_agent_status(agent_id: int, status: str, current_task_id: Any = _UNSET) -> None:
    if current_task_id is _UNSET:
        await db.execute("UPDATE agents SET status = ? WHERE id = ?", (status, agent_id))
        row = await db.fetchone("SELECT current_task_id FROM agents WHERE id = ?", (agent_id,))
        task_id = row["current_task_id"] if row else None
    else:
        await db.execute(
            "UPDATE agents SET status = ?, current_task_id = ? WHERE id = ?",
            (status, current_task_id, agent_id),
        )
        task_id = current_task_id
    await broadcast("agent_status", {"id": agent_id, "status": status, "current_task_id": task_id})


async def post_message(
    task_id: int | None,
    from_agent_id: int | None,
    to_agent_id: int | None,
    content: str,
    role: str = "agent",
) -> None:
    created = now()
    row_id = await db.execute(
        "INSERT INTO messages(task_id, from_agent_id, to_agent_id, role, content, created_at) "
        "VALUES(?,?,?,?,?,?)",
        (task_id, from_agent_id, to_agent_id, role, content, created),
    )
    await broadcast(
        "message",
        {
            "id": row_id,
            "task_id": task_id,
            "from_agent_id": from_agent_id,
            "to_agent_id": to_agent_id,
            "role": role,
            "content": content,
            "created_at": created,
        },
    )


async def save_memory(agent_id: int, task_id: int | None, content: str, key: str = "note") -> None:
    await db.execute(
        "INSERT INTO agent_memory(agent_id, task_id, key, content, created_at) VALUES(?,?,?,?,?)",
        (agent_id, task_id, key, content, now()),
    )


async def notify(
    category: str,
    level: str = "info",
    title: str = "",
    message: str = "",
    task_id: int | None = None,
    agent_id: int | None = None,
    dedupe_key: str | None = None,
) -> int:
    created = now()
    row_id = await db.execute(
        "INSERT INTO notifications(category, level, title, message, task_id, agent_id, dedupe_key, read_at, created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?)",
        (category, level, title, message, task_id, agent_id, dedupe_key, None, created),
    )
    await broadcast(
        "notification",
        {
            "id": row_id,
            "category": category,
            "level": level,
            "title": title,
            "message": message,
            "task_id": task_id,
            "agent_id": agent_id,
            "dedupe_key": dedupe_key,
            "read_at": None,
            "created_at": created,
        },
    )
    return row_id


def _usage_from_result(result: Any) -> tuple[int, int, int]:
    raw = result.raw or {}
    usage = raw.get("usage") or {}
    input_tokens = int(
        raw.get("prompt_eval_count")
        or usage.get("prompt_tokens")
        or 0
    )
    output_tokens = int(
        raw.get("eval_count")
        or usage.get("completion_tokens")
        or 0
    )
    total_tokens = int(result.tokens or input_tokens + output_tokens)
    return input_tokens, output_tokens, total_tokens


async def record_ai_usage(
    task_id: int | None,
    agent_id: int | None,
    provider_id: int | None,
    model: str,
    provider_type: str,
    request_kind: str = "chat",
    input_tokens: int = 0,
    output_tokens: int = 0,
    total_tokens: int = 0,
    latency_ms: int = 0,
    status: str = "success",
    error: str | None = None,
) -> None:
    await db.execute(
        "INSERT INTO ai_usage(task_id, agent_id, provider_id, model, provider_type, request_kind, "
        "input_tokens, output_tokens, total_tokens, latency_ms, status, error, created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            task_id,
            agent_id,
            provider_id,
            model,
            provider_type,
            request_kind,
            input_tokens,
            output_tokens,
            total_tokens,
            latency_ms,
            status,
            error,
            now(),
        ),
    )
    await _check_quota_alerts(provider_id, total_tokens)


async def _check_quota_alerts(provider_id: int | None, tokens_added: int) -> None:
    if not provider_id or tokens_added <= 0:
        return
    row = await db.fetchone(
        "SELECT * FROM provider_quotas WHERE provider_id=? AND quota_type='tokens'",
        (provider_id,),
    )
    if not row:
        return
    quota_value = int(row["quota_value"] or 0)
    if quota_value <= 0:
        return
    # Recompute used for this reset period
    reset_period = row["reset_period"] or "monthly"
    if reset_period == "daily":
        start = now()[:10] + "T00:00:00+00:00"
    elif reset_period == "weekly":
        start = now()[:10] + "T00:00:00+00:00"
    else:
        start = now()[:7] + "-01T00:00:00+00:00"
    used_row = await db.fetchone(
        "SELECT COALESCE(SUM(total_tokens),0) AS total FROM ai_usage "
        "WHERE provider_id=? AND created_at>=?",
        (provider_id, start),
    )
    used = int(used_row["total"]) if used_row else 0
    await db.execute(
        "UPDATE provider_quotas SET used_value=?, updated_at=? WHERE id=?",
        (used, now(), row["id"]),
    )
    threshold = float(row["alert_threshold"] or 0.8)
    ratio = used / quota_value
    severity = "critical" if ratio >= 1.0 else ("warning" if ratio >= threshold else "info")
    if ratio < threshold:
        return
    await db.execute(
        "INSERT INTO ai_usage_alerts(provider_id, alert_type, message, severity, created_at) "
        "VALUES(?,?,?,?,?)",
        (
            provider_id,
            "tokens",
            f"Kuota token provider #{provider_id} tercapai {ratio:.0%} "
            f"({used:,} / {quota_value:,}).",
            severity,
            now(),
        ),
    )


async def audit_log(
    user_id: int | None,
    action: str,
    target: str,
    details: str | None = None,
) -> None:
    await db.execute(
        "INSERT INTO audit_log(user_id, action, target, details, created_at) "
        "VALUES(?,?,?,?,?)",
        (user_id, action, target, details, now()),
    )

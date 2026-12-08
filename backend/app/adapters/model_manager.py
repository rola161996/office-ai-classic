from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx

from .base import AdapterError
from .registry import build_adapter
from ..db import db, now
from ..services import log_activity

PULL_STATUS: dict[str, dict[str, Any]] = {}


def _key(provider_id: int, name: str) -> str:
    return f"{provider_id}:{name}"


def _infer_capabilities(name: str) -> str:
    n = name.lower()
    caps = ["text"]
    if "embed" in n:
        caps = ["embedding"]
    if any(k in n for k in ("vision", "llava", "llama3.2-vision", "qwen2.5vl", "minicpm-v")):
        caps.append("vision")
    if "coder" in n or "code" in n:
        caps.append("code")
    return ",".join(caps)


async def provider_health(provider: dict) -> dict[str, Any]:
    free_mode = (await db.get_setting("free_mode", "true")) == "true"
    try:
        adapter = build_adapter(provider, free_mode)
        return await adapter.health()
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "latency_ms": None, "models": 0, "detail": str(exc)}


async def refresh_models(provider: dict) -> list[dict[str, Any]]:
    free_mode = (await db.get_setting("free_mode", "true")) == "true"
    adapter = build_adapter(provider, free_mode)
    remote = await adapter.list_models()
    # tandai semua model provider ini belum terpasang
    await db.execute("UPDATE models SET installed = 0 WHERE provider_id = ?", (provider["id"],))
    for m in remote:
        name = m.get("name")
        if not name:
            continue
        await db.execute(
            "INSERT INTO models(provider_id, name, display_name, capabilities, installed, size_mb, modified_at, raw) "
            "VALUES(?,?,?,?,?,?,?,?) "
            "ON CONFLICT(provider_id, name) DO UPDATE SET display_name=excluded.display_name, "
            "capabilities=excluded.capabilities, installed=1, size_mb=excluded.size_mb, "
            "modified_at=excluded.modified_at, raw=excluded.raw",
            (
                provider["id"],
                name,
                name,
                _infer_capabilities(name),
                1,
                m.get("size_mb"),
                m.get("modified_at"),
                json.dumps(m),
            ),
        )
    return remote


async def _ollama_pull(provider_id: int, base_url: str, name: str) -> None:
    key = _key(provider_id, name)
    PULL_STATUS[key] = {"status": "pulling", "model": name, "percent": 0, "detail": "Memulai..."}
    base = base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=None) as client:
            async with client.stream(
                "POST", f"{base}/api/pull", json={"model": name, "stream": True}
            ) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        data = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    total = data.get("total") or 0
                    completed = data.get("completed") or 0
                    percent = int(completed / total * 100) if total else 0
                    PULL_STATUS[key] = {
                        "status": "pulling",
                        "model": name,
                        "percent": percent,
                        "detail": data.get("status") or "",
                    }
        PULL_STATUS[key] = {"status": "done", "model": name, "percent": 100, "detail": "Selesai"}
        provider = await db.fetchone("SELECT * FROM providers WHERE id = ?", (provider_id,))
        if provider:
            await refresh_models(provider)
        await log_activity("info", "model", f"Model '{name}' selesai diunduh.", meta={"model": name})
    except Exception as exc:  # noqa: BLE001
        PULL_STATUS[key] = {"status": "error", "model": name, "percent": 0, "detail": str(exc)}
        await log_activity("error", "model", f"Gagal mengunduh model '{name}': {exc}")


def start_pull(provider: dict, name: str) -> dict[str, Any]:
    if (provider.get("type") or "").lower() != "ollama":
        return {"status": "error", "detail": "Unduh model hanya didukung untuk Ollama."}
    key = _key(provider["id"], name)
    existing = PULL_STATUS.get(key)
    if existing and existing.get("status") == "pulling":
        return existing
    asyncio.create_task(_ollama_pull(provider["id"], provider["base_url"], name))
    return {"status": "pulling", "model": name, "percent": 0, "detail": "Dimulai"}


def pull_status(provider_id: int, name: str) -> dict[str, Any] | None:
    return PULL_STATUS.get(_key(provider_id, name))


async def delete_model(provider: dict, name: str) -> dict[str, Any]:
    free_mode = (await db.get_setting("free_mode", "true")) == "true"
    adapter = build_adapter(provider, free_mode)
    if (provider.get("type") or "").lower() != "ollama":
        raise AdapterError("Hapus model hanya didukung untuk Ollama.")
    base = (provider.get("base_url") or "").rstrip("/")
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.request("DELETE", f"{base}/api/delete", json={"model": name})
        resp.raise_for_status()
    await db.execute(
        "DELETE FROM models WHERE provider_id = ? AND name = ?", (provider["id"], name)
    )
    await log_activity("warning", "model", f"Model '{name}' dihapus.", meta={"model": name})
    return {"ok": True}


async def list_loaded(provider: dict) -> list[dict[str, Any]]:
    if (provider.get("type") or "").lower() != "ollama":
        return []
    base = (provider.get("base_url") or "").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{base}/api/ps")
            resp.raise_for_status()
            return resp.json().get("models", [])
    except Exception:  # noqa: BLE001
        return []

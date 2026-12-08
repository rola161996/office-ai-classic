from __future__ import annotations

import time
from typing import Any

import httpx

from ..config import settings
from .base import AdapterError, BaseAdapter, ChatResult


class OllamaAdapter(BaseAdapter):
    type = "ollama"

    def __init__(self, provider: dict, free_mode: bool = True) -> None:
        super().__init__(provider, free_mode)
        self.base_url = (provider.get("base_url") or "http://127.0.0.1:11434").rstrip("/")

    async def health(self) -> dict[str, Any]:
        self.ensure_allowed()
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                resp = await client.get(f"{self.base_url}/api/tags")
                resp.raise_for_status()
                data = resp.json()
            latency = round((time.perf_counter() - started) * 1000, 1)
            models = data.get("models", [])
            return {
                "ok": True,
                "latency_ms": latency,
                "models": len(models),
                "detail": f"{len(models)} model terpasang",
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "latency_ms": None, "models": 0, "detail": str(exc)}

    async def list_models(self) -> list[dict[str, Any]]:
        self.ensure_allowed()
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(f"{self.base_url}/api/tags")
            resp.raise_for_status()
            data = resp.json()
        result = []
        for m in data.get("models", []):
            details = m.get("details") or {}
            result.append(
                {
                    "name": m.get("name") or m.get("model"),
                    "size_mb": int((m.get("size") or 0) / (1024 * 1024)),
                    "modified_at": m.get("modified_at"),
                    "family": details.get("family"),
                    "parameter_size": details.get("parameter_size"),
                    "quantization": details.get("quantization_level"),
                }
            )
        return result

    async def list_loaded(self) -> list[dict[str, Any]]:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{self.base_url}/api/ps")
            resp.raise_for_status()
            return resp.json().get("models", [])

    async def chat(
        self,
        messages: list[dict[str, str]],
        model: str,
        temperature: float = 0.4,
        max_tokens: int = 2048,
        timeout: float = 600.0,
    ) -> ChatResult:
        self.ensure_allowed()
        payload = {
            "model": model,
            "messages": messages,
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens,
                "num_thread": settings.ollama_num_thread,
                "num_ctx": settings.ollama_num_ctx,
            },
        }
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=15.0)) as client:
                resp = await client.post(f"{self.base_url}/api/chat", json=payload)
                resp.raise_for_status()
                data = resp.json()
        except httpx.TimeoutException as exc:
            raise AdapterError(
                f"Model '{model}' tidak merespons dalam {int(timeout)} detik. "
                "Kurangi beban/worker atau naikkan timeout."
            ) from exc
        except httpx.HTTPStatusError as exc:
            body = (exc.response.text or "").strip()[:200]
            status = exc.response.status_code
            retryable = status not in (400, 401, 403, 404, 422)
            raise AdapterError(f"Ollama HTTP {status}: {body}", retryable=retryable) from exc
        except httpx.HTTPError as exc:
            raise AdapterError(f"Gagal menghubungi Ollama: {exc or type(exc).__name__}") from exc
        message = data.get("message") or {}
        text = (message.get("content") or "").strip()
        tokens = int(data.get("eval_count") or 0) + int(data.get("prompt_eval_count") or 0)
        return ChatResult(text=text, tokens=tokens, model=data.get("model") or model, raw=data)

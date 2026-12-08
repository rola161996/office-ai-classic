from __future__ import annotations

import time
from typing import Any

import httpx

from .base import AdapterError, BaseAdapter, ChatResult


class OpenAICompatibleAdapter(BaseAdapter):
    type = "openai"

    def __init__(self, provider: dict, free_mode: bool = True) -> None:
        super().__init__(provider, free_mode)
        self.base_url = (provider.get("base_url") or "").rstrip("/")
        self.api_key = provider.get("api_key") or ""

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    async def health(self) -> dict[str, Any]:
        self.ensure_allowed()
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                resp = await client.get(f"{self.base_url}/models", headers=self._headers())
                resp.raise_for_status()
                data = resp.json()
            latency = round((time.perf_counter() - started) * 1000, 1)
            models = data.get("data", data.get("models", []))
            return {"ok": True, "latency_ms": latency, "models": len(models), "detail": "Terhubung"}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "latency_ms": None, "models": 0, "detail": str(exc)}

    async def list_models(self) -> list[dict[str, Any]]:
        self.ensure_allowed()
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.get(f"{self.base_url}/models", headers=self._headers())
            resp.raise_for_status()
            data = resp.json()
        out = []
        for m in data.get("data", data.get("models", [])):
            out.append(
                {
                    "name": m.get("id") or m.get("name"),
                    "size_mb": None,
                    "modified_at": m.get("created"),
                    "family": None,
                    "parameter_size": None,
                    "quantization": None,
                }
            )
        return out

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
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=15.0)) as client:
                resp = await client.post(
                    f"{self.base_url}/chat/completions", json=payload, headers=self._headers()
                )
                resp.raise_for_status()
                data = resp.json()
        except httpx.TimeoutException as exc:
            raise AdapterError(
                f"Provider OpenAI-compatible tidak merespons dalam {int(timeout)} detik."
            ) from exc
        except httpx.HTTPStatusError as exc:
            body = (exc.response.text or "").strip()[:200]
            status = exc.response.status_code
            retryable = status not in (400, 401, 403, 404, 422)
            raise AdapterError(
                f"Provider HTTP {status}: {body}", retryable=retryable
            ) from exc
        except httpx.HTTPError as exc:
            raise AdapterError(
                f"Gagal menghubungi provider OpenAI-compatible: {exc or type(exc).__name__}"
            ) from exc
        choices = data.get("choices") or []
        text = ""
        if choices:
            text = (choices[0].get("message") or {}).get("content") or ""
        usage = data.get("usage") or {}
        tokens = int(usage.get("total_tokens") or 0)
        return ChatResult(text=text.strip(), tokens=tokens, model=data.get("model") or model, raw=data)

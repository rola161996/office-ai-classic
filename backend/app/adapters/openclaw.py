from __future__ import annotations

import asyncio
import json
import time
from typing import Any

from .base import AdapterError, BaseAdapter, ChatResult


class OpenClawAdapter(BaseAdapter):
    """Adapter opsional. OpenClaw harus sudah dikonfigurasi (`openclaw configure`).
    Nonaktif secara default; tidak disentuh oleh sistem ini."""

    type = "openclaw"

    async def _run(self, args: list[str], timeout: float) -> tuple[int, str, str]:
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except asyncio.TimeoutError:
            proc.kill()
            raise AdapterError("OpenClaw timeout")
        return proc.returncode or 0, out.decode(errors="replace"), err.decode(errors="replace")

    async def health(self) -> dict[str, Any]:
        try:
            started = time.perf_counter()
            code, out, _ = await self._run(["openclaw", "--version"], timeout=15)
            latency = round((time.perf_counter() - started) * 1000, 1)
            return {
                "ok": code == 0,
                "latency_ms": latency,
                "models": 0,
                "detail": out.strip() or "OpenClaw tidak merespons",
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "latency_ms": None, "models": 0, "detail": str(exc)}

    async def chat(
        self,
        messages: list[dict[str, str]],
        model: str,
        temperature: float = 0.4,
        max_tokens: int = 2048,
        timeout: float = 600.0,
    ) -> ChatResult:
        self.ensure_allowed()
        text = "\n\n".join(f"[{m.get('role')}] {m.get('content')}" for m in messages)
        args = ["openclaw", "agent", "--local", "--json", "--message", text]
        if model:
            args += ["--model", model]
        code, out, err = await self._run(args, timeout=timeout)
        if code != 0:
            raise AdapterError(err.strip() or "OpenClaw gagal mengeksekusi agent")
        try:
            data = json.loads(out)
            reply = data.get("text") or data.get("message") or json.dumps(data)
        except json.JSONDecodeError:
            reply = out.strip()
        return ChatResult(text=reply.strip(), tokens=0, model=model, raw={})

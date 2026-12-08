from __future__ import annotations

from .base import AdapterError, BaseAdapter, PaidProviderBlocked
from .ollama import OllamaAdapter
from .openai_compat import OpenAICompatibleAdapter
from .openclaw import OpenClawAdapter


def build_adapter(provider: dict, free_mode: bool = True) -> BaseAdapter:
    ptype = (provider.get("type") or "").lower()
    if ptype == "ollama":
        return OllamaAdapter(provider, free_mode)
    if ptype in ("openai", "openai-compatible", "openaicompat", "openrouter"):
        return OpenAICompatibleAdapter(provider, free_mode)
    if ptype == "openclaw":
        return OpenClawAdapter(provider, free_mode)
    raise AdapterError(f"Tipe provider tidak didukung: {ptype}")

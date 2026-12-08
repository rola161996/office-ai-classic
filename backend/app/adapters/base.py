from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


class AdapterError(Exception):
    """Kesalahan umum adapter AI."""

    def __init__(self, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


class PaidProviderBlocked(AdapterError):
    """Ditolak karena FREE MODE aktif dan provider berbayar."""


@dataclass
class ChatResult:
    text: str
    tokens: int = 0
    model: str = ""
    raw: dict[str, Any] = field(default_factory=dict)


class BaseAdapter:
    type = "base"

    def __init__(self, provider: dict, free_mode: bool = True) -> None:
        self.provider = provider
        self.free_mode = free_mode

    def ensure_allowed(self) -> None:
        if self.free_mode and int(self.provider.get("is_paid") or 0) == 1:
            raise PaidProviderBlocked(
                f"Provider '{self.provider.get('name')}' ditandai berbayar dan FREE MODE aktif."
            )

    async def health(self) -> dict[str, Any]:
        raise NotImplementedError

    async def list_models(self) -> list[dict[str, Any]]:
        return []

    async def chat(
        self,
        messages: list[dict[str, str]],
        model: str,
        temperature: float = 0.4,
        max_tokens: int = 2048,
        timeout: float = 600.0,
    ) -> ChatResult:
        raise NotImplementedError

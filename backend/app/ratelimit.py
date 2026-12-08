from __future__ import annotations

import asyncio
import math
import time
from collections import OrderedDict


class RateLimiter:
    """Pembatas percobaan sederhana (in-memory, per proses), dibatasi agar tidak tumbuh tanpa batas."""

    def __init__(
        self,
        max_attempts: int = 8,
        window: int = 300,
        block_seconds: int = 600,
        max_keys: int = 4096,
    ) -> None:
        self.max_attempts = max_attempts
        self.window = window
        self.block_seconds = block_seconds
        self.max_keys = max_keys
        self._hits: OrderedDict[str, list[float]] = OrderedDict()
        self._blocked_until: OrderedDict[str, float] = OrderedDict()
        self._lock = asyncio.Lock()

    def _evict(self) -> None:
        while len(self._hits) > self.max_keys:
            self._hits.popitem(last=False)
        while len(self._blocked_until) > self.max_keys:
            self._blocked_until.popitem(last=False)

    def _prune(self, key: str, now: float) -> None:
        hits = [t for t in self._hits.get(key, []) if now - t <= self.window]
        if hits:
            self._hits[key] = hits
            self._hits.move_to_end(key)
        else:
            self._hits.pop(key, None)
        until = self._blocked_until.get(key)
        if until and until <= now:
            self._blocked_until.pop(key, None)

    async def retry_after(self, key: str) -> int | None:
        async with self._lock:
            now = time.monotonic()
            self._prune(key, now)
            until = self._blocked_until.get(key)
            if until and until > now:
                self._blocked_until.move_to_end(key)
                return max(1, math.ceil(until - now))
            self._evict()
            return None

    async def fail(self, key: str) -> bool:
        """Catat kegagalan; kembalikan True bila kini diblokir."""
        async with self._lock:
            now = time.monotonic()
            self._prune(key, now)
            hits = [t for t in self._hits.get(key, []) if now - t <= self.window]
            hits.append(now)
            if len(hits) >= self.max_attempts:
                self._blocked_until[key] = now + self.block_seconds
                self._blocked_until.move_to_end(key)
                self._hits.pop(key, None)
                self._evict()
                return True
            self._hits[key] = hits
            self._hits.move_to_end(key)
            self._evict()
            return False

    async def clear(self, key: str) -> None:
        async with self._lock:
            self._hits.pop(key, None)
            self._blocked_until.pop(key, None)


login_limiter = RateLimiter(max_attempts=8, window=300, block_seconds=600, max_keys=4096)

from __future__ import annotations

import re

from .db import db

# Tindakan yang berpotensi merusak/mengubah sistem atau memicu biaya.
DESTRUCTIVE_RE = re.compile(
    r"\b("
    r"hapus|menghapus|delete|remove|drop\s+(?:table|database)|truncate|wipe|format|overwrite|timpa|"
    r"rm\s+-[a-z]*r|deploy|publish|publikasi|transfer|bayar|payment|kirim\s+email|send\s+email|"
    r"upload|unggah|execute|eksekusi|jalankan\s+perintah|run\s+command|"
    r"sudo|systemctl|iptables|ufw|reboot|shutdown|chmod\s+777|"
    r"api\s*key|kredensial|credentials|password\s+admin|private\s+key"
    r")\b",
    re.IGNORECASE,
)


def is_destructive(text: str) -> bool:
    return bool(DESTRUCTIVE_RE.search(text or ""))


def resolve_approval_required(text: str, requested: bool | None, enabled: bool) -> bool:
    """User override may require approval, but cannot bypass an enabled risk gate."""
    return requested is True or (enabled and is_destructive(text))


async def approval_required_for(text: str, requested: bool | None = None) -> bool:
    """True when user explicitly requests approval or risk policy detects a match."""
    enabled = (await db.get_setting("require_approval_destructive", "true") or "true").strip().lower()
    gate_enabled = enabled not in ("0", "false", "no", "off")
    return resolve_approval_required(text, requested, gate_enabled)

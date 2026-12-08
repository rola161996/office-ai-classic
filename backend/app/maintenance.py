from __future__ import annotations

import asyncio
import logging
import shutil
import zipfile
from datetime import date, datetime
from pathlib import Path

from .backups import create_backup_archive
from .config import settings
from .db import db, now
from .services import log_activity, notify

log = logging.getLogger("zavro.maintenance")

DEFAULTS = {
    "retention_logs": 5000,
    "retention_messages": 5000,
    "retention_events": 20000,
    "retention_memory_per_agent": 20,
    "backup_keep": 10,
    "retention_notifications": 1000,
    "storage_warn_percent": 10,
    "retention_ai_usage": 10000,
    "backup_schedule": "daily",
    "backup_last_run": "",
}


async def _limit(key: str, minimum: int = 10) -> int:
    raw = await db.get_setting(key, str(DEFAULTS[key]))
    try:
        value = int(raw or DEFAULTS[key])
    except (TypeError, ValueError):
        value = DEFAULTS[key]
    return max(minimum, value)


async def prune() -> dict:
    """Hapus data lama agar DB & disk tidak tumbuh tanpa batas."""
    removed: dict[str, int] = {}
    for table, key, minimum in (
        ("activity_logs", "retention_logs", 100),
        ("messages", "retention_messages", 100),
        ("task_events", "retention_events", 100),
        ("notifications", "retention_notifications", 100),
        ("ai_usage", "retention_ai_usage", 100),
    ):
        limit = await _limit(key, minimum)
        before = int(await db.scalar(f"SELECT COUNT(*) FROM {table}") or 0)
        await db.execute(
            f"DELETE FROM {table} WHERE id NOT IN "
            f"(SELECT id FROM {table} ORDER BY id DESC LIMIT ?)",
            (limit,),
        )
        after = int(await db.scalar(f"SELECT COUNT(*) FROM {table}") or 0)
        if before != after:
            removed[table] = before - after

    per_agent = await _limit("retention_memory_per_agent", 2)
    agents = await db.fetchall("SELECT id FROM agents")
    mem_removed = 0
    for agent in agents:
        before = int(
            await db.scalar("SELECT COUNT(*) FROM agent_memory WHERE agent_id=?", (agent["id"],)) or 0
        )
        await db.execute(
            "DELETE FROM agent_memory WHERE agent_id=? AND id NOT IN "
            "(SELECT id FROM agent_memory WHERE agent_id=? ORDER BY id DESC LIMIT ?)",
            (agent["id"], agent["id"], per_agent),
        )
        after = int(
            await db.scalar("SELECT COUNT(*) FROM agent_memory WHERE agent_id=?", (agent["id"],)) or 0
        )
        mem_removed += before - after
    if mem_removed:
        removed["agent_memory"] = mem_removed

    backup_dir = Path(settings.data_dir) / "backups"
    keep = await _limit("backup_keep", 1)
    backups = sorted(
        backup_dir.glob("zavro-backup-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True
    )
    old = backups[keep:]
    for path in old:
        try:
            path.unlink()
        except OSError:
            pass
    if old:
        removed["backups"] = len(old)

    warn_percent = await _limit("storage_warn_percent", 10)
    usage = shutil.disk_usage(str(settings.data_dir))
    free_percent = (usage.free / usage.total * 100) if usage.total else 100
    if free_percent < warn_percent:
        await notify(
            "storage",
            "warning",
            "Storage hampir penuh",
            f"Tersisa {round(usage.free / 1e9, 2)} GB ({free_percent:.0f}%) di {settings.data_dir}.",
            dedupe_key=f"storage-low:{date.today().isoformat()}",
        )

    # Automated backup scheduler
    schedule = await db.get_setting("backup_schedule", "daily")
    last_run = await db.get_setting("backup_last_run", "")
    today = date.today().isoformat()
    should_run = False
    if schedule == "daily" and last_run != today:
        should_run = True
    elif schedule == "weekly":
        # Run on Monday if not run this week
        weekday = date.today().weekday()
        if weekday == 0 and (not last_run or last_run < today):
            should_run = True
    if should_run:
        try:
            backup_dir = settings.data_dir / "backups"
            backup_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            stamp = now().replace("-", "").replace(":", "").replace(".", "").replace("+", "")[:20]
            target = backup_dir / f"zavro-backup-{stamp}.zip"
            create_backup_archive(Path(str(settings.db_path)), settings.workspace_dir, target)
            keep = await _limit("backup_keep", 1)
            keep = max(1, min(keep, 100))
            backups = sorted(
                backup_dir.glob("zavro-backup-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True
            )
            for old in backups[keep:]:
                try:
                    old.unlink()
                except OSError:
                    pass
            await db.set_setting("backup_last_run", today)
            size = target.stat().st_size
            await db.execute(
                "INSERT INTO backup_history(filename, size_bytes, status, triggered_by, verified, created_at) "
                "VALUES(?,?,?,?,?,?)",
                (target.name, size, "success", "system", 0, now()),
            )
            await log_activity(
                "info",
                "backup",
                f"Backup otomatis dibuat: {target.name} ({size / 1e6:.1f} MB).",
            )
        except Exception as exc:  # noqa: BLE001
            await log_activity(
                "error",
                "backup",
                f"Backup otomatis gagal: {exc}",
            )
            log.warning("Backup otomatis gagal: %s", exc)

    if removed:
        detail = ", ".join(f"{k}={v}" for k, v in removed.items())
        await log_activity("info", "maintenance", f"Pembersihan data lama: {detail}.")
        log.info("Prune selesai: %s", detail)
    return removed


async def maintenance_loop(interval_seconds: int = 6 * 3600) -> None:
    while True:
        try:
            await asyncio.sleep(interval_seconds)
            await prune()
        except asyncio.CancelledError:
            break
        except Exception as exc:  # noqa: BLE001
            log.warning("Prune gagal: %s", exc)

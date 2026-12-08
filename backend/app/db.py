from __future__ import annotations

import asyncio
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional

import aiosqlite

from .config import settings

SCHEMA_PATH = Path(__file__).with_name("schema.sql")

MIME_BY_SUFFIX = {
    ".md": "text/markdown",
    ".txt": "text/plain",
    ".json": "application/json",
    ".csv": "text/csv",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        self._conn: Optional[aiosqlite.Connection] = None
        self._write_lock = asyncio.Lock()

    async def connect(self) -> None:
        if self._conn is not None:
            return
        self._conn = await aiosqlite.connect(self.path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        await self._migrate()
        await self._conn.commit()

    async def _migrate(self) -> None:
        """Migrasi idempoten untuk DB lama (tanpa tabel versi terpisah)."""
        cur = await self.conn.execute("PRAGMA table_info(tasks)")
        cols = {row[1] for row in await cur.fetchall()}
        await cur.close()
        if "next_attempt_at" not in cols:
            await self.conn.execute("ALTER TABLE tasks ADD COLUMN next_attempt_at TEXT")
        if "delegation_mode" not in cols:
            await self.conn.execute(
                "ALTER TABLE tasks ADD COLUMN delegation_mode TEXT NOT NULL DEFAULT 'auto'"
            )
        if "deadline" not in cols:
            await self.conn.execute("ALTER TABLE tasks ADD COLUMN deadline TEXT")
        if "verification_status" not in cols:
            await self.conn.execute(
                "ALTER TABLE tasks ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified'"
            )
        if "deleted_at" not in cols:
            await self.conn.execute("ALTER TABLE tasks ADD COLUMN deleted_at TEXT")
        cur = await self.conn.execute("PRAGMA table_info(users)")
        user_cols = {row[1] for row in await cur.fetchall()}
        await cur.close()
        if "session_version" not in user_cols:
            await self.conn.execute(
                "ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0"
            )
        await self._backfill_phase1()
        version = await self.scalar("PRAGMA user_version") or 0
        if int(version) < 4:
            cur = await self.conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'"
            )
            if not await cur.fetchone():
                await cur.close()
                await self.conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS notifications (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        category TEXT NOT NULL DEFAULT 'system',
                        level TEXT NOT NULL DEFAULT 'info',
                        title TEXT NOT NULL DEFAULT '',
                        message TEXT NOT NULL DEFAULT '',
                        task_id INTEGER REFERENCES tasks(id),
                        agent_id INTEGER REFERENCES agents(id),
                        dedupe_key TEXT,
                        read_at TEXT,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                await self.conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC)"
                )
                await self.conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read_at)"
                )
                await self.conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_notifications_category ON notifications(category)"
                )
            await self.conn.execute("PRAGMA user_version = 4")
        if int(await self.scalar("PRAGMA user_version") or 0) < 5:
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ai_usage (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id INTEGER REFERENCES tasks(id),
                    agent_id INTEGER REFERENCES agents(id),
                    provider_id INTEGER REFERENCES providers(id),
                    model TEXT NOT NULL DEFAULT '',
                    provider_type TEXT NOT NULL DEFAULT '',
                    request_kind TEXT NOT NULL DEFAULT 'chat',
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'success',
                    error TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at DESC)"
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ai_usage_agent ON ai_usage(agent_id, created_at DESC)"
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ai_usage_model ON ai_usage(model, created_at DESC)"
            )
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompt_templates (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT 'general',
                    content TEXT NOT NULL DEFAULT '',
                    variables TEXT NOT NULL DEFAULT '[]',
                    is_favorite INTEGER NOT NULL DEFAULT 0,
                    version INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_prompt_templates_category ON prompt_templates(category, name)"
            )
            await self.conn.execute("PRAGMA user_version = 5")
        if int(await self.scalar("PRAGMA user_version") or 0) < 6:
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS provider_quotas (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
                    quota_type TEXT NOT NULL DEFAULT 'tokens',
                    quota_value INTEGER NOT NULL DEFAULT 0,
                    used_value INTEGER NOT NULL DEFAULT 0,
                    reset_period TEXT NOT NULL DEFAULT 'monthly',
                    alert_threshold REAL NOT NULL DEFAULT 0.8,
                    cost_per_token_input REAL NOT NULL DEFAULT 0,
                    cost_per_token_output REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE(provider_id, quota_type)
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_provider_quotas_provider ON provider_quotas(provider_id)"
            )
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ai_usage_alerts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
                    alert_type TEXT NOT NULL DEFAULT 'tokens',
                    message TEXT NOT NULL DEFAULT '',
                    severity TEXT NOT NULL DEFAULT 'warning',
                    created_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ai_usage_alerts_created ON ai_usage_alerts(created_at DESC)"
            )
            await self.conn.execute("PRAGMA user_version = 6")
        if int(await self.scalar("PRAGMA user_version") or 0) < 7:
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS backup_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    filename TEXT NOT NULL DEFAULT '',
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending',
                    triggered_by TEXT,
                    verified INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_backup_history_created ON backup_history(created_at DESC)"
            )
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER REFERENCES users(id),
                    action TEXT NOT NULL DEFAULT '',
                    target TEXT NOT NULL DEFAULT '',
                    details TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC)"
            )
            await self.conn.execute("PRAGMA user_version = 7")
        if int(await self.scalar("PRAGMA user_version") or 0) < 8:
            await self.conn.execute(
                "ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"
            )
            await self.conn.execute("PRAGMA user_version = 8")
        if int(await self.scalar("PRAGMA user_version") or 0) < 9:
            await self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS task_attachments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    filename TEXT NOT NULL,
                    stored_path TEXT NOT NULL,
                    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    sha256 TEXT,
                    uploaded_by TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            await self.conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_task_attachments_task ON task_attachments(task_id)"
            )
            await self.conn.execute("PRAGMA user_version = 9")

    async def _backfill_phase1(self) -> None:
        await self.conn.execute(
            "INSERT OR IGNORE INTO task_assignments(task_id, agent_id, role, assigned_at) "
            "SELECT id, assigned_agent_id, 'assignee', created_at FROM tasks "
            "WHERE assigned_agent_id IS NOT NULL "
            "AND assigned_agent_id IN (SELECT id FROM agents)"
        )
        root = settings.workspace_dir.resolve()
        cur = await self.conn.execute(
            "SELECT id, assigned_agent_id, artifact_path, finished_at, created_at FROM tasks "
            "WHERE artifact_path IS NOT NULL AND artifact_path <> ''"
        )
        rows = await cur.fetchall()
        await cur.close()
        for row in rows:
            rel = str(row["artifact_path"]).strip().replace("\\", "/")
            path = (root / rel).resolve()
            if root not in path.parents or not path.is_file():
                continue
            try:
                data = path.read_bytes()
            except OSError:
                continue
            agent_id = row["assigned_agent_id"]
            if agent_id is not None:
                agent_cur = await self.conn.execute("SELECT 1 FROM agents WHERE id=?", (agent_id,))
                agent_exists = await agent_cur.fetchone()
                await agent_cur.close()
                if not agent_exists:
                    agent_id = None
            await self.conn.execute(
                "INSERT OR IGNORE INTO task_artifacts(task_id, agent_id, filename, stored_path, "
                "mime_type, size_bytes, sha256, version, created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    row["id"],
                    agent_id,
                    path.name,
                    rel,
                    MIME_BY_SUFFIX.get(path.suffix.lower(), "application/octet-stream"),
                    len(data),
                    hashlib.sha256(data).hexdigest(),
                    1,
                    row["finished_at"] or row["created_at"] or now(),
                ),
            )

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("Database not connected")
        return self._conn

    async def execute(self, sql: str, params: Iterable[Any] = ()) -> int:
        async with self._write_lock:
            cur = await self.conn.execute(sql, tuple(params))
            await self.conn.commit()
            last = cur.lastrowid or 0
            await cur.close()
            return last

    async def execute_count(self, sql: str, params: Iterable[Any] = ()) -> int:
        """Seperti execute(), tetapi mengembalikan jumlah baris yang terpengaruh."""
        async with self._write_lock:
            cur = await self.conn.execute(sql, tuple(params))
            await self.conn.commit()
            count = cur.rowcount
            await cur.close()
            return int(count if count is not None else 0)

    async def executemany(self, sql: str, seq: Iterable[Iterable[Any]]) -> None:
        async with self._write_lock:
            await self.conn.executemany(sql, [tuple(p) for p in seq])
            await self.conn.commit()

    async def fetchall(self, sql: str, params: Iterable[Any] = ()) -> list[dict]:
        cur = await self.conn.execute(sql, tuple(params))
        rows = await cur.fetchall()
        await cur.close()
        return [dict(r) for r in rows]

    async def fetchone(self, sql: str, params: Iterable[Any] = ()) -> Optional[dict]:
        cur = await self.conn.execute(sql, tuple(params))
        row = await cur.fetchone()
        await cur.close()
        return dict(row) if row else None

    async def scalar(self, sql: str, params: Iterable[Any] = ()) -> Any:
        row = await self.fetchone(sql, params)
        if not row:
            return None
        return next(iter(row.values()))

    async def get_setting(self, key: str, default: Optional[str] = None) -> Optional[str]:
        row = await self.fetchone("SELECT value FROM settings WHERE key = ?", (key,))
        return row["value"] if row else default

    async def set_setting(self, key: str, value: str) -> None:
        await self.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )

    async def get_json_setting(self, key: str, default: Any = None) -> Any:
        import json

        val = await self.get_setting(key)
        if val is None:
            return default
        try:
            return json.loads(val)
        except Exception:
            return default


db = Database(settings.db_path)

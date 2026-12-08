from __future__ import annotations

import asyncio
import time

from app.adapters.base import AdapterError
from app.orchestrator import extract_json
from app.policy import is_destructive
from app.ratelimit import RateLimiter
from app.security import create_token, decode_token, hash_password, verify_password


def test_password_roundtrip():
    encoded = hash_password("rahasia-yang-kuat")
    assert verify_password("rahasia-yang-kuat", encoded)
    assert not verify_password("salah", encoded)
    assert not verify_password("rahasia-yang-kuat", "bukan-format")


def test_token_roundtrip_and_tamper():
    token = create_token("admin", hours=1)
    payload = decode_token(token)
    assert payload is not None and payload["sub"] == "admin"
    body, sig = token.split(".")
    assert decode_token(f"{body}.{sig[:-2]}xx") is None
    expired = create_token("admin", hours=-1)
    assert decode_token(expired) is None


def test_extract_json_variants():
    assert extract_json('{"a": 1}') == {"a": 1}
    assert extract_json('prefix ```json\n{"subtasks": []}\n``` suffix') == {"subtasks": []}
    assert extract_json("tidak ada json") is None
    assert extract_json("") is None


def test_destructive_policy():
    assert is_destructive("tolong hapus semua log")
    assert is_destructive("DEPLOY ke production")
    assert is_destructive("simpan api key")
    assert not is_destructive("buat ringkasan laporan mingguan")


def test_adapter_error_retryable_flag():
    assert AdapterError("x").retryable is True
    assert AdapterError("x", retryable=False).retryable is False


def test_rate_limiter_blocks_and_resets():
    limiter = RateLimiter(max_attempts=3, window=60, block_seconds=30)

    async def scenario():
        assert await limiter.retry_after("k") is None
        assert await limiter.fail("k") is False
        assert await limiter.fail("k") is False
        assert await limiter.fail("k") is True
        wait = await limiter.retry_after("k")
        assert wait is not None and wait > 0
        await limiter.clear("k")
        assert await limiter.retry_after("k") is None

    t0 = time.time()
    asyncio.run(scenario())
    assert time.time() - t0 < 5


def test_destructive_approval_cannot_be_disabled_by_task_override():
    from app.policy import resolve_approval_required

    assert resolve_approval_required("hapus semua data", requested=False, enabled=True)
    assert resolve_approval_required("buat laporan", requested=True, enabled=True)
    assert not resolve_approval_required("buat laporan", requested=False, enabled=True)
    assert not resolve_approval_required("hapus semua data", requested=False, enabled=False)


def test_login_ip_does_not_trust_client_supplied_forwarded_for():
    from types import SimpleNamespace

    from app.routers.auth import _client_ip

    request = SimpleNamespace(
        client=SimpleNamespace(host="198.51.100.10"),
        headers={"x-forwarded-for": "203.0.113.99", "x-real-ip": "192.0.2.88"},
    )
    assert _client_ip(request) == "198.51.100.10"


def test_login_ip_uses_real_ip_only_from_trusted_local_proxy():
    from types import SimpleNamespace

    from app.routers.auth import _client_ip

    request = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"x-forwarded-for": "203.0.113.99", "x-real-ip": "198.51.100.42"},
    )
    assert _client_ip(request) == "198.51.100.42"


def test_session_version_invalidates_old_token_after_password_change():
    from app.deps import session_version_matches

    assert session_version_matches({"ver": 2}, {"session_version": 2})
    assert not session_version_matches({"ver": 1}, {"session_version": 2})
    assert not session_version_matches({}, {"session_version": 0})


def test_backup_snapshot_redacts_provider_keys_and_has_private_mode(tmp_path):
    import os
    import sqlite3
    import stat
    import zipfile

    from app.backups import create_backup_archive

    db_path = tmp_path / "source.db"
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "result.md").write_text("task result", encoding="utf-8")
    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE providers (name TEXT, api_key TEXT)")
        conn.execute("INSERT INTO providers VALUES (?, ?)", ("example", "do-not-copy"))
        conn.commit()

    target = tmp_path / "backups" / "backup.zip"
    create_backup_archive(db_path, workspace, target)

    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    with zipfile.ZipFile(target) as archive:
        assert "workspace/result.md" in archive.namelist()
        assert "RESTORE.txt" in archive.namelist()
        with archive.open("zavro.db") as snapshot_file:
            import tempfile

            snapshot_path = tmp_path / "snapshot.db"
            snapshot_path.write_bytes(snapshot_file.read())
        with sqlite3.connect(snapshot_path) as snapshot:
            assert snapshot.execute("SELECT api_key FROM providers").fetchone() == (None,)


def test_delegation_mode_forces_delegation_and_limits():
    from app.orchestrator import Orchestrator

    orch = Orchestrator()
    assert orch._should_delegate({"title": "halo", "description": "x", "delegation_mode": "single"})
    assert orch._should_delegate({"title": "halo", "description": "x", "delegation_mode": "all"})
    assert not orch._should_delegate({"title": "halo", "description": "x", "delegation_mode": "auto"})
    assert orch._should_delegate({"title": "riset tren", "description": "x", "delegation_mode": "auto"})
    assert orch._delegation_limit("single", 7) == 1
    assert orch._delegation_limit("all", 7) == 7
    assert orch._delegation_limit("auto", 7) == 5
    assert orch._delegation_limit("all", 0) == 0


def test_heuristic_plan_respects_delegation_mode():
    from app.orchestrator import Orchestrator

    orch = Orchestrator()
    roster = [
        {"slug": "research", "capabilities": "research", "active_tasks": 0},
        {"slug": "developer", "capabilities": "coding", "active_tasks": 0},
        {"slug": "creative", "capabilities": "design", "active_tasks": 0},
    ]
    task = {"title": "riset coding desain", "description": ""}
    single = asyncio.run(orch._heuristic_plan(task, roster, "ceo", mode="single"))
    auto = asyncio.run(orch._heuristic_plan(task, roster, "ceo", mode="auto"))
    all_agents = asyncio.run(orch._heuristic_plan(task, roster, "ceo", mode="all"))
    assert len(single) == 1
    assert len(auto) == 2
    assert len(all_agents) == 3


def test_task_create_delegation_mode_validation():
    import pytest
    from pydantic import ValidationError

    from app.schemas import TaskCreateIn

    assert TaskCreateIn(title="Riset", delegation_mode="all").delegation_mode == "all"
    assert TaskCreateIn(title="Riset").delegation_mode == "auto"
    with pytest.raises(ValidationError):
        TaskCreateIn(title="Riset", delegation_mode="semua")


def test_database_migration_v8_is_idempotent(tmp_path):
    from app.db import Database

    db_path = tmp_path / "zavro.db"

    async def scenario():
        d = Database(db_path)
        await d.connect()
        tables = {
            r["name"]
            for r in await d.fetchall(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        cols = {r["name"] for r in await d.fetchall("PRAGMA table_info(tasks)")}
        version = int(await d.scalar("PRAGMA user_version") or 0)
        await d.close()

        d2 = Database(db_path)
        await d2.connect()
        version2 = int(await d2.scalar("PRAGMA user_version") or 0)
        await d2.close()
        return tables, cols, version, version2

    tables, cols, version, version2 = asyncio.run(scenario())
    assert {
        "task_comments",
        "task_artifacts",
        "task_assignments",
        "task_attachments",
        "notifications",
        "ai_usage",
        "prompt_templates",
        "provider_quotas",
        "ai_usage_alerts",
        "backup_history",
        "audit_log",
    } <= tables
    assert {"deadline", "deleted_at", "verification_status"} <= cols
    assert version == 9 and version2 == 9


def test_phase1_backfill_registers_assignment_and_artifact(tmp_path, monkeypatch):
    from app import db as db_module
    from app.db import Database

    workspace = tmp_path / "workspace"
    artifact_dir = workspace / "task_1"
    artifact_dir.mkdir(parents=True)
    content = "# hasil\n"
    (artifact_dir / "result.md").write_text(content, encoding="utf-8")
    monkeypatch.setattr(db_module.settings, "workspace_dir", workspace)

    db_path = tmp_path / "zavro.db"

    async def scenario():
        d = Database(db_path)
        await d.connect()
        dept_id = await d.execute(
            "INSERT INTO departments(key,name,color,emoji,desk_x,desk_y) VALUES(?,?,?,?,?,?)",
            ("test", "Test", "#fff", "T", 0, 0),
        )
        agent_id = await d.execute(
            "INSERT INTO agents(name,slug,department_id,job_title,created_at) VALUES(?,?,?,?,?)",
            ("Agent", "agent", dept_id, "Tester", "2026-01-01T00:00:00+00:00"),
        )
        task_id = await d.execute(
            "INSERT INTO tasks(title,description,assigned_agent_id,artifact_path,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?)",
            ("Task", "desc", agent_id, "task_1/result.md", "2026-01-01T00:00:00+00:00", "2026-01-01T00:00:00+00:00"),
        )
        await d.close()

        d2 = Database(db_path)
        await d2.connect()
        artifact = await d2.fetchone("SELECT * FROM task_artifacts WHERE task_id=?", (task_id,))
        assignment = await d2.fetchone("SELECT * FROM task_assignments WHERE task_id=?", (task_id,))
        await d2.close()
        return artifact, assignment

    artifact, assignment = asyncio.run(scenario())
    assert artifact["filename"] == "result.md"
    assert artifact["stored_path"] == "task_1/result.md"
    assert artifact["mime_type"] == "text/markdown"
    assert artifact["size_bytes"] == len(content.encode())
    assert artifact["version"] == 1
    assert len(artifact["sha256"]) == 64
    assert assignment["agent_id"] == artifact["agent_id"]
    assert assignment["role"] == "assignee"


def test_create_task_registers_assignee(tmp_path, monkeypatch):
    from app import db as db_module
    from app import policy, services
    from app.db import Database
    from app.routers import tasks as tasks_router
    from app.schemas import TaskCreateIn

    db_path = tmp_path / "zavro.db"

    async def scenario():
        d = Database(db_path)
        await d.connect()
        monkeypatch.setattr(db_module, "db", d)
        monkeypatch.setattr(tasks_router, "db", d)
        monkeypatch.setattr(policy, "db", d)
        monkeypatch.setattr(services, "db", d)
        dept_id = await d.execute(
            "INSERT INTO departments(key,name,color,emoji,desk_x,desk_y) VALUES(?,?,?,?,?,?)",
            ("research", "Research", "#fff", "R", 0, 0),
        )
        agent_id = await d.execute(
            "INSERT INTO agents(name,slug,department_id,job_title,created_at) VALUES(?,?,?,?,?)",
            ("Alya", "research", dept_id, "Researcher", "2026-01-01T00:00:00+00:00"),
        )
        result = await tasks_router.create_task(
            TaskCreateIn(title="Riset singkat", description="Cek fakta.", assign_to="research"),
            {"username": "admin", "role": "admin"},
        )
        assignment = await d.fetchone(
            "SELECT * FROM task_assignments WHERE task_id=?", (result["id"],)
        )
        await d.close()
        return result, agent_id, assignment

    result, agent_id, assignment = asyncio.run(scenario())
    assert result["id"]
    assert assignment["agent_id"] == agent_id
    assert assignment["role"] == "assignee"


def test_artifact_service_versions_and_blocks_unsafe_paths(tmp_path, monkeypatch):
    import pytest

    from app import artifacts as artifact_service
    from app import db as db_module
    from app.db import Database

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    monkeypatch.setattr(db_module.settings, "workspace_dir", workspace)
    db_path = tmp_path / "zavro.db"

    async def scenario():
        d = Database(db_path)
        await d.connect()
        monkeypatch.setattr(db_module, "db", d)
        monkeypatch.setattr(artifact_service, "db", d)
        dept_id = await d.execute(
            "INSERT INTO departments(key,name,color,emoji,desk_x,desk_y) VALUES(?,?,?,?,?,?)",
            ("test", "Test", "#fff", "T", 0, 0),
        )
        agent_id = await d.execute(
            "INSERT INTO agents(name,slug,department_id,job_title,created_at) VALUES(?,?,?,?,?)",
            ("Agent", "agent", dept_id, "Tester", "2026-01-01T00:00:00+00:00"),
        )
        task_id = await d.execute(
            "INSERT INTO tasks(title,description,assigned_agent_id,created_at,updated_at) VALUES(?,?,?,?,?)",
            ("Task", "desc", agent_id, "2026-01-01T00:00:00+00:00", "2026-01-01T00:00:00+00:00"),
        )
        task = {"id": task_id, "title": "Task"}
        agent = {"id": agent_id, "name": "Agent", "job_title": "Tester"}
        first = await artifact_service.save_result_artifact(task, agent, "hasil satu")
        second = await artifact_service.save_result_artifact(task, agent, "hasil dua")
        rows = await d.fetchall(
            "SELECT filename, stored_path, version, sha256 FROM task_artifacts ORDER BY version"
        )
        await d.close()
        return first, second, rows

    first, second, rows = asyncio.run(scenario())
    assert first == "task_1/result.md"
    assert second == "task_1/result-v2.md"
    assert [row["version"] for row in rows] == [1, 2]
    assert (workspace / second).read_text(encoding="utf-8").endswith("hasil dua\n")
    assert len(rows[1]["sha256"]) == 64

    outside = tmp_path / "outside.md"
    outside.write_text("secret", encoding="utf-8")
    (workspace / "link.md").symlink_to(outside)
    assert artifact_service.artifact_file(first).is_file()
    with pytest.raises(artifact_service.ArtifactSecurityError):
        artifact_service.resolve_workspace_path("../outside.md")
    with pytest.raises(artifact_service.ArtifactSecurityError):
        artifact_service.resolve_workspace_path("/etc/passwd")
    with pytest.raises(artifact_service.ArtifactSecurityError):
        artifact_service.resolve_workspace_path("link.md")

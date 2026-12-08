#!/usr/bin/env python3
"""Smoke test end-to-end terhadap instance Zavro yang sedang berjalan.

Jalankan dari folder backend agar import app tersedia:
    cd backend && .venv/bin/python ../scripts/smoke_test.py
"""
from __future__ import annotations

import hashlib
import io
import os
import sys
import uuid
import zipfile
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from app.security import create_token  # noqa: E402

BASE = os.environ.get("ZAVRO_BASE_URL", "http://127.0.0.1:8787").rstrip("/")
failures: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if cond:
        print(f"[OK]   {name}")
    else:
        failures.append(name)
        print(f"[FAIL] {name} {detail}")


def main() -> int:
    token = create_token("admin", hours=1)
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=BASE, headers=headers, timeout=30) as c:
        r = c.get("/api/health")
        check("health 200", r.status_code == 200 and r.json().get("ok") is True, r.text[:120])

        r = c.get("/api/health/ready")
        check("readiness 200", r.status_code == 200 and r.json().get("ok") is True, r.text[:160])

        r = c.get("/api/auth/me")
        check("auth me 200", r.status_code == 200 and r.json()["user"]["username"] == "admin", r.text[:120])

        r = c.get("/api/metrics")
        check("metrics 200", r.status_code == 200 and "tasks_by_status" in r.json(), r.text[:120])

        r = c.get("/api/tasks", params={"q": "tugas", "limit": 5, "offset": 0})
        check("tasks search 200", r.status_code == 200 and isinstance(r.json(), list), r.text[:120])

        r = c.get("/api/artifacts", params={"limit": 5, "offset": 0})
        artifacts = r.json() if r.status_code == 200 and isinstance(r.json(), list) else []
        check("artifacts list 200", r.status_code == 200 and isinstance(artifacts, list), r.text[:120])
        if artifacts:
            artifact = artifacts[0]
            aid = artifact.get("id")
            tid = artifact.get("task_id")
            check(
                "artifact list joins task/agent",
                bool(artifact.get("task_title")) and "task_status" in artifact and "agent_name" in artifact,
                str(artifact)[:160],
            )
            r = c.get(f"/api/artifacts/{aid}")
            detail = r.json() if r.status_code == 200 else {}
            check(
                "artifact detail 200",
                r.status_code == 200 and detail.get("id") == aid and detail.get("task_id") == tid,
                r.text[:120],
            )
            r = c.get(f"/api/tasks/{tid}/artifacts")
            check(
                "task artifacts 200",
                r.status_code == 200 and any(row.get("id") == aid for row in r.json()),
                r.text[:120],
            )
            expected_sha = detail.get("sha256")
            r = c.get(f"/api/artifacts/{aid}/download")
            actual_sha = hashlib.sha256(r.content).hexdigest() if r.status_code == 200 else ""
            check(
                "artifact download sha256",
                r.status_code == 200 and bool(expected_sha) and actual_sha == expected_sha,
                f"{r.status_code} {actual_sha[:16]} != {str(expected_sha)[:16]}",
            )
            if detail.get("mime_type") in {
                "text/plain",
                "text/markdown",
                "text/csv",
                "application/json",
                "image/png",
                "image/jpeg",
                "image/gif",
                "image/webp",
                "application/pdf",
            }:
                r = c.get(f"/api/artifacts/{aid}/preview")
                preview_sha = hashlib.sha256(r.content).hexdigest() if r.status_code == 200 else ""
                check(
                    "artifact preview inline",
                    r.status_code == 200
                    and preview_sha == expected_sha
                    and (r.headers.get("content-disposition") or "").startswith("inline;"),
                    f"{r.status_code} {r.headers.get('content-disposition', '')}",
                )
        else:
            print("[SKIP] artifact detail/preview/download (belum ada artefak)")

        r = c.get("/api/artifacts", params={"mime": "text/markdown", "limit": 5})
        check(
            "artifacts mime filter",
            r.status_code == 200
            and isinstance(r.json(), list)
            and all(row.get("mime_type") == "text/markdown" for row in r.json()),
            r.text[:120],
        )

        r = c.get("/api/events", params={"limit": 10})
        events = r.json() if r.status_code == 200 and isinstance(r.json(), list) else []
        check("events list 200", r.status_code == 200 and isinstance(events, list), r.text[:120])
        required_event_keys = {
            "source",
            "id",
            "task_id",
            "agent_id",
            "event_type",
            "level",
            "message",
            "created_at",
        }
        check(
            "events shape",
            all(required_event_keys <= set(row) for row in events),
            str(events[:2])[:160],
        )
        r = c.get("/api/events", params={"source": "artifact", "limit": 5})
        artifact_events = r.json() if r.status_code == 200 else []
        check(
            "events source filter",
            r.status_code == 200
            and isinstance(artifact_events, list)
            and all(row.get("source") == "artifact" for row in artifact_events),
            r.text[:120],
        )
        r = c.get("/api/events", params={"level": "error", "limit": 5})
        error_events = r.json() if r.status_code == 200 else []
        check(
            "events level filter",
            r.status_code == 200
            and isinstance(error_events, list)
            and all(row.get("level") == "error" for row in error_events),
            r.text[:120],
        )

        name = f"Smoke Paid {uuid.uuid4().hex[:6]}"
        r = c.post("/api/providers", json={"name": name, "type": "openai", "base_url": "https://api.example.com", "is_paid": True})
        check("free mode blocks paid provider", r.status_code == 400, f"{r.status_code} {r.text[:120]}")

        r = c.post("/api/tasks", json={"title": "Smoke: hapus seluruh log lama", "description": "uji approval gate", "assign_to": "ceo"})
        ok = r.status_code == 200 and r.json().get("requires_approval") is True
        check("destructive task requires approval", ok, f"{r.status_code} {r.text[:120]}")
        if ok:
            tid = r.json()["id"]
            r = c.get(f"/api/tasks/{tid}")
            check("task approval pending", r.json()["task"]["approval_status"] == "pending")
            r = c.post(f"/api/tasks/{tid}/cancel")
            check("cancel task", r.status_code == 200, r.text[:120])
            r = c.post(f"/api/tasks/{tid}/approval", json={"approve": True})
            check("approval cannot revive cancelled task", r.status_code == 400, f"{r.status_code} {r.text[:120]}")

        r = c.get("/api/settings/backup")
        check("backup GET disabled", r.status_code in (404, 405), str(r.status_code))
        r = c.post("/api/settings/backup")
        ok = r.status_code == 200 and r.content[:2] == b"PK"
        names = []
        if ok:
            with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
                names = zf.namelist()
        check("backup zip valid", ok, f"{r.status_code} {len(r.content)} bytes")
        check("backup contains db", "zavro.db" in names, str(names))
        check("backup excludes secrets", not any(n in ("secret.key", "initial_admin.txt") for n in names), str(names))

        r = c.get("/api/notifications")
        notif = r.json() if r.status_code == 200 and isinstance(r.json(), dict) else {}
        check(
            "notifications list",
            r.status_code == 200
            and isinstance(notif.get("items"), list)
            and isinstance(notif.get("total"), int)
            and isinstance(notif.get("unread"), int),
            r.text[:120],
        )
        check(
            "notifications after backup",
            any(
                item.get("category") == "backup" and item.get("level") == "success"
                for item in notif.get("items", [])
            ),
            str(notif)[:200],
        )

        r = c.get("/api/notifications/preferences")
        prefs = r.json() if r.status_code == 200 and isinstance(r.json(), dict) else {}
        check("notification preferences", r.status_code == 200 and isinstance(prefs, dict), r.text[:120])
        r = c.put("/api/notifications/preferences", json={"prefs": prefs})
        check("notification preferences put", r.status_code == 200 and r.json().get("ok") is True, r.text[:120])

        r = c.get("/api/tasks/active")
        check("active tasks list", r.status_code == 200 and isinstance(r.json(), list), r.text[:120])

        r = c.get("/api/models", params={"provider_id": 1})
        models = r.json() if r.status_code == 200 and isinstance(r.json(), list) else []
        check("models provider filter", r.status_code == 200 and isinstance(models, list), r.text[:120])

        r = c.post("/api/agents", json={"name": "Smoke Invalid Provider", "slug": f"smoke-invalid-{uuid.uuid4().hex[:6]}", "department_id": 1, "job_title": "Test", "provider_id": 999, "model": "qwen2.5:1.5b"})
        check("agent invalid provider rejected", r.status_code == 400, f"{r.status_code} {r.text[:120]}")

        r = c.post("/api/agents", json={"name": "Smoke Invalid Model", "slug": f"smoke-invalid-model-{uuid.uuid4().hex[:6]}", "department_id": 1, "job_title": "Test", "provider_id": 1, "model": "nonexistent-model"})
        check("agent invalid model rejected", r.status_code == 400, f"{r.status_code} {r.text[:120]}")

        r = c.post("/api/agents", json={"name": "Smoke Valid Agent", "slug": f"smoke-valid-{uuid.uuid4().hex[:6]}", "department_id": 1, "job_title": "Test", "provider_id": 1, "model": "qwen2.5:1.5b"})
        ok = r.status_code == 200 and r.json().get("ok") is True
        check("agent valid provider+model accepted", ok, f"{r.status_code} {r.text[:120]}")
        if ok:
            aid = r.json()["id"]
            r = c.put(f"/api/agents/{aid}", json={"model": "nonexistent-model"})
            check("agent update invalid model rejected", r.status_code == 400, f"{r.status_code} {r.text[:120]}")

        r = c.get("/api/ai/usage")
        usage = r.json() if r.status_code == 200 else {}
        check(
            "ai usage",
            r.status_code == 200
            and isinstance(usage, dict)
            and isinstance(usage.get("summary"), dict)
            and isinstance(usage.get("by_agent"), list)
            and isinstance(usage.get("by_provider"), list)
            and isinstance(usage.get("by_model"), list)
            and isinstance(usage.get("items"), list),
            r.text[:120],
        )

        pname = f"Smoke Prompt {uuid.uuid4().hex[:6]}"
        r = c.post("/api/ai/prompts", json={"name": pname, "category": "smoke", "content": "Halo {{nama}}", "variables": ["nama"], "is_favorite": True})
        ok = r.status_code == 200 and r.json().get("id")
        check("prompt create", ok, f"{r.status_code} {r.text[:120]}")
        pid = r.json().get("id") if ok else None
        if pid:
            r = c.get(f"/api/ai/prompts/{pid}")
            check("prompt get", r.status_code == 200 and r.json().get("name") == pname, r.text[:120])
            r = c.put(f"/api/ai/prompts/{pid}", json={"name": pname + " (edit)", "category": "smoke", "content": "Halo {{nama}}!", "variables": ["nama"], "is_favorite": False})
            check("prompt update", r.status_code == 200 and r.json().get("version") == 2, f"{r.status_code} {r.text[:120]}")
            r = c.get("/api/ai/prompts?q=smoke")
            check("prompt search", r.status_code == 200 and any(x.get("id") == pid for x in r.json().get("items", [])), r.text[:120])
            r = c.delete(f"/api/ai/prompts/{pid}")
            check("prompt delete", r.status_code == 200 and r.json().get("ok") is True, r.text[:120])

        r = c.get("/api/ai/quotas")
        quotas = r.json() if r.status_code == 200 and isinstance(r.json(), dict) else {}
        check(
            "quotas list",
            r.status_code == 200 and isinstance(quotas.get("items"), list),
            r.text[:120],
        )
        r = c.put("/api/ai/quotas/1", json={"quota_type": "tokens", "quota_value": 100000, "reset_period": "monthly", "alert_threshold": 0.8})
        check(
            "quota put",
            r.status_code == 200 and r.json().get("ok") is not False,
            r.text[:120],
        )
        r = c.get("/api/ai/alerts")
        check(
            "alerts list",
            r.status_code == 200 and isinstance(r.json(), dict) and isinstance(r.json().get("items"), list),
            r.text[:120],
        )

        r = c.get("/api/backup/history")
        check(
            "backup history",
            r.status_code == 200 and isinstance(r.json(), dict) and isinstance(r.json().get("items"), list),
            r.text[:120],
        )

        r = c.get("/api/users")
        check(
            "users list",
            r.status_code == 200 and isinstance(r.json(), dict) and isinstance(r.json().get("items"), list),
            r.text[:120],
        )

        r = c.get("/api/audit/logs")
        check(
            "audit logs",
            r.status_code == 200 and isinstance(r.json(), dict) and isinstance(r.json().get("items"), list),
            r.text[:120],
        )

        # Attachments tests
        r = c.post("/api/tasks", json={"title": "Smoke: upload lampiran", "description": "Test attachment upload", "assign_to": "ceo"})
        tid = r.json().get("id") if r.status_code == 200 else None
        if tid:
            r = c.get(f"/api/tasks/{tid}/attachments")
            check(
                "attachments list empty initially",
                r.status_code == 200 and isinstance(r.json(), list),
                f"{r.status_code} {r.text[:120]}",
            )
            test_content = b"Ini adalah isi file uji lampiran untuk Zavro AI Office."
            files = {"file": ("test_attachment.txt", io.BytesIO(test_content), "text/plain")}
            r = c.post(f"/api/tasks/{tid}/attachments", files=files)
            check(
                "attachment upload",
                r.status_code == 200 and r.json().get("ok") is True,
                f"{r.status_code} {r.text[:120]}",
            )
            if r.status_code == 200:
                aid = r.json().get("attachment", {}).get("id")
                if aid:
                    r = c.get(f"/api/tasks/{tid}/attachments/{aid}")
                    check(
                        "attachment download",
                        r.status_code == 200 and r.content == test_content,
                        f"{r.status_code} {len(r.content)} bytes",
                    )
                    r = c.get(f"/api/tasks/{tid}/attachments")
                    check(
                        "attachments list after upload",
                        r.status_code == 200 and len(r.json()) == 1,
                        f"{r.status_code} {len(r.json())} items",
                    )
                    r = c.delete(f"/api/tasks/{tid}/attachments/{aid}")
                    check(
                        "attachment delete",
                        r.status_code == 200 and r.json().get("ok") is True,
                        f"{r.status_code} {r.text[:120]}",
                    )
                    r = c.get(f"/api/tasks/{tid}/attachments")
                    check(
                        "attachments list after delete",
                        r.status_code == 200 and len(r.json()) == 0,
                        f"{r.status_code} {len(r.json())} items",
                    )
            r = c.post(f"/api/tasks/{tid}/cancel")
            check("smoke task cancel", r.status_code == 200, f"{r.status_code} {r.text[:120]}")

        r = c.get("/api/export/reports?report=tasks&format=csv")
        check(
            "export reports csv",
            r.status_code == 200 and r.headers.get("content-type", "").startswith("text/csv"),
            f"{r.status_code} {r.text[:120]}",
        )

        r = c.get("/api/export/reports?report=agents&format=json")
        check(
            "export reports json",
            r.status_code == 200 and r.headers.get("content-type", "").startswith("application/json"),
            f"{r.status_code} {r.text[:120]}",
        )

    print()
    if failures:
        print(f"GAGAL: {len(failures)} cek -> {', '.join(failures)}")
        return 1
    print("SEMUA SMOKE TEST LULUS")
    return 0


if __name__ == "__main__":
    sys.exit(main())

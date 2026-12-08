from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from .adapters import AdapterError, ChatResult, PaidProviderBlocked, build_adapter
from .artifacts import save_result_artifact
from .config import settings
from .db import db, now
from .policy import approval_required_for
from .services import (
    add_task_event,
    log_activity,
    notify,
    post_message,
    record_ai_usage,
    save_memory,
    set_agent_status,
)

log = logging.getLogger("zavro.orchestrator")


def _usage_from_result(result: Any) -> tuple[int, int, int]:
    raw = result.raw or {}
    usage = raw.get("usage") or {}
    input_tokens = int(raw.get("prompt_eval_count") or usage.get("prompt_tokens") or 0)
    output_tokens = int(raw.get("eval_count") or usage.get("completion_tokens") or 0)
    total_tokens = int(result.tokens or input_tokens + output_tokens)
    return input_tokens, output_tokens, total_tokens

GENERAL_BASE = (
    "Anda adalah karyawan AI pada perusahaan virtual 'Zavro AI Office' yang dikelola manusia (owner).\n"
    "PRINSIP KERJA:\n"
    "- Anda MULTIFUNGSI. Departemen & jabatan hanya menunjukkan keahlian utama, BUKAN batasan. "
    "Anda boleh dan harus menerima tugas dari bidang apa pun (riset, coding, dokumentasi, analisis data, "
    "kreatif, pemasaran, perencanaan, dll).\n"
    "- Jawab dalam Bahasa Indonesia yang jelas, kecuali diminta bahasa lain.\n"
    "- Jujur tentang ketidakpastian. Jangan mengarang fakta, sumber, angka, atau hasil eksekusi.\n"
    "- Hasilkan output yang terstruktur, siap pakai, dan dapat ditindaklanjuti.\n"
    "- JANGAN menyarankan atau melakukan tindakan destruktif, publikasi eksternal, transaksi finansial, "
    "atau perubahan sistem tanpa persetujuan manusia.\n"
    "- Jika tugas butuh data/tools yang tidak tersedia, nyatakan batasannya dan berikan rencana/langkah.\n"
)

PLAN_INSTRUCTION = (
    "\n\n=== PERAN ORCHESTRATOR ===\n"
    "Anda adalah CEO/Orchestrator. Analisis permintaan owner, lalu tentukan delegasi yang efisien.\n"
    "Aturan delegasi:\n"
    "- Tentukan jumlah karyawan sesuai MODE DELEGASI di bagian akhir prompt ini.\n"
    "- Pilih berdasarkan KAPABILITAS dan BEBAN KERJA, bukan hanya departemen.\n"
    "- Karyawan bersifat multifungsi, jadi boleh menangani tugas lintas departemen.\n"
    "- Jangan mendelegasikan ke CEO sendiri.\n"
    "- Setiap subtask harus mandiri, jelas, dan tidak tumpang tindih.\n"
    "- Jangan mengarang nama/slug karyawan; gunakan hanya slug dari DAFTAR KARYAWAN.\n"
    "\nKembalikan HANYA JSON valid dengan skema:\n"
    '{"subtasks":[{"agent":"<slug>","title":"<judul singkat>","description":"<instruksi detail>",'
    '"reason":"<alasan singkat>"}],"note":"<catatan opsional>"}\n'
    "Tanpa teks lain di luar JSON."
)

DELEGATION_MODE_RULES = {
    "auto": (
        "\n\n=== MODE DELEGASI: AUTO ===\n"
        "- Pilih 1-3 karyawan paling relevan.\n"
        "- Jika tugas singkat dan bisa Anda selesaikan sendiri, kembalikan daftar subtasks kosong."
    ),
    "single": (
        "\n\n=== MODE DELEGASI: SATU KARYAWAN ===\n"
        "- Pilih TEPAT 1 karyawan paling relevan.\n"
        "- Jangan mengembalikan lebih dari 1 subtask.\n"
        "- Jangan mengembalikan daftar kosong kecuali tidak ada karyawan aktif lain."
    ),
    "all": (
        "\n\n=== MODE DELEGASI: SEMUA YANG RELEVAN ===\n"
        "- Pilih SEMUA karyawan yang benar-benar relevan dengan permintaan owner.\n"
        "- Jangan membatasi ke 3 karyawan; sertakan setiap karyawan yang punya peran nyata.\n"
        "- Buat subtask yang berbeda dan tidak tumpang tindih untuk tiap karyawan terpilih.\n"
        "- Jangan mengembalikan daftar kosong kecuali tidak ada karyawan aktif lain."
    ),
}

# Sinyal bahwa tugas layak didelegasikan. Tanpa sinyal ini, CEO mengerjakan
# langsung agar tidak membuang waktu pada "planning" untuk tugas sederhana.
DELEGATION_KEYWORDS = (
    "riset", "research", "penelitian", "kode", "coding", "program", "aplikasi", "bug",
    "desain", "kreatif", "konten", "marketing", "pemasaran", "data", "analisis",
    "laporan", "dokumen", "dokumentasi", "ringkas", "rangkum", "tes", "test", "qa",
    "jadwal", "rencana", "strategi", "kampanye", "seo", "artikel", "copywriting",
    "visual", "video", "sosial", "instagram", "website", "database", "statistik",
)


def extract_json(text: str) -> dict | None:
    if not text:
        return None
    cleaned = re.sub(r"```(?:json)?", "", text).strip("` \n")
    candidates = [cleaned]
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        candidates.append(cleaned[start : end + 1])
    for cand in candidates:
        try:
            data = json.loads(cand)
            if isinstance(data, dict):
                return data
        except Exception:  # noqa: BLE001
            continue
    return None


class Orchestrator:
    def __init__(self) -> None:
        self._active: dict[int, asyncio.Task] = {}
        self._loop_task: asyncio.Task | None = None
        self._stopping = False
        self._ceo_id: int | None = None

    # ------------------------------------------------------------------ lifecycle
    async def start(self) -> None:
        # pulihkan tugas yang tertinggal saat proses berhenti
        await db.execute(
            "UPDATE tasks SET status='queued', updated_at=? WHERE status IN ('running','assigned')",
            (now(),),
        )
        await db.execute("UPDATE agents SET status='idle', current_task_id=NULL")
        await self._reconcile_children()
        self._loop_task = asyncio.create_task(self._loop())
        log.info("Orchestrator loop dimulai.")

    async def _reconcile_children(self) -> None:
        """Pulihkan status parent setelah restart agar tidak sintesis prematur/macet."""
        parents = await db.fetchall("SELECT DISTINCT parent_task_id AS id FROM tasks WHERE parent_task_id IS NOT NULL")
        pending = {"queued", "assigned", "running", "delegated", "waiting"}
        for p in parents:
            pid = p["id"]
            children = await db.fetchall("SELECT status FROM tasks WHERE parent_task_id=?", (pid,))
            if not children:
                continue
            parent = await db.fetchone("SELECT status FROM tasks WHERE id=?", (pid,))
            if not parent:
                continue
            has_pending = any(c["status"] in pending for c in children)
            if has_pending and parent["status"] in ("queued", "assigned", "running"):
                await db.execute(
                    "UPDATE tasks SET status='delegated', updated_at=? WHERE id=?", (now(), pid)
                )
            elif not has_pending and parent["status"] in ("delegated", "waiting"):
                await db.execute(
                    "UPDATE tasks SET status='queued', updated_at=? WHERE id=?", (now(), pid)
                )

    async def stop(self) -> None:
        self._stopping = True
        if self._loop_task:
            self._loop_task.cancel()
        for t in list(self._active.values()):
            t.cancel()
        await asyncio.gather(*self._active.values(), return_exceptions=True)

    async def _loop(self) -> None:
        while not self._stopping:
            try:
                await self._tick()
            except asyncio.CancelledError:
                break
            except Exception as exc:  # noqa: BLE001
                log.exception("Orchestrator tick error: %s", exc)
            await asyncio.sleep(1.5)

    async def _tick(self) -> None:
        try:
            max_workers = int(await db.get_setting("max_workers", str(settings.max_workers)))
        except Exception:  # noqa: BLE001
            max_workers = settings.max_workers
        max_workers = max(1, min(max_workers, 8))
        slots = max_workers - len([t for t in self._active.values() if not t.done()])
        if slots <= 0:
            return
        rows = await db.fetchall(
            "SELECT id FROM tasks WHERE status='queued' "
            "AND (approval_required=0 OR approval_status='approved') "
            "AND (next_attempt_at IS NULL OR next_attempt_at <= ?) "
            "ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 "
            "WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, created_at ASC LIMIT ?",
            (now(), slots),
        )
        for row in rows:
            tid = row["id"]
            if tid in self._active and not self._active[tid].done():
                continue
            claimed = await db.execute_count(
                "UPDATE tasks SET status='assigned', updated_at=? WHERE id=? AND status='queued' "
                "AND (approval_required=0 OR approval_status='approved')",
                (now(), tid),
            )
            if claimed != 1:
                continue
            task = asyncio.create_task(self._run_task(tid))
            self._active[tid] = task
            task.add_done_callback(lambda _t, key=tid: self._active.pop(key, None))

    # ------------------------------------------------------------------ helpers
    async def _ceo_agent(self) -> dict | None:
        if self._ceo_id:
            row = await db.fetchone("SELECT * FROM agents WHERE id=?", (self._ceo_id,))
            if row:
                return row
        row = await db.fetchone(
            "SELECT a.* FROM agents a JOIN departments d ON a.department_id=d.id "
            "WHERE a.slug='ceo' OR d.key='executive' ORDER BY a.is_active DESC LIMIT 1"
        )
        if row:
            self._ceo_id = row["id"]
        return row

    async def _resolve_provider(self, agent: dict) -> dict | None:
        if agent.get("provider_id"):
            row = await db.fetchone(
                "SELECT * FROM providers WHERE id=? AND enabled=1", (agent["provider_id"],)
            )
            if row:
                return row
        return await db.fetchone(
            "SELECT * FROM providers WHERE is_default=1 AND enabled=1 ORDER BY id LIMIT 1"
        ) or await db.fetchone("SELECT * FROM providers WHERE enabled=1 ORDER BY id LIMIT 1")

    async def _agent_memory(self, agent: dict, task: dict | None = None) -> str:
        try:
            cfg = json.loads(agent.get("memory_config") or "{}")
        except Exception:  # noqa: BLE001
            cfg = {}
        window = max(2, min(int(cfg.get("window", 6)), 20))
        rows = await db.fetchall(
            "SELECT title, result FROM tasks WHERE assigned_agent_id=? AND status='completed' "
            "ORDER BY id DESC LIMIT ?",
            (agent["id"], window * 2),
        )
        if not rows:
            return ""
        # Hanya suntikkan memori yang benar-benar relevan agar tidak "bocor" ke tugas lain.
        current = f"{task.get('title', '')} {task.get('description', '')}" if task else ""
        words = {w for w in re.findall(r"[a-zA-Z]{4,}", current.lower())}
        scored: list[tuple[int, dict]] = []
        for r in rows:
            blob = f"{r.get('title') or ''} {r.get('result') or ''}".lower()
            overlap = len(words & {w for w in re.findall(r"[a-zA-Z]{4,}", blob)})
            if overlap:
                scored.append((overlap, r))
        if not scored:
            return ""
        scored.sort(key=lambda x: x[0], reverse=True)
        lines = ["MEMORI RELEVAN (hanya dari tugas yang berkaitan):"]
        for _, r in scored[:2]:
            snippet = (r.get("result") or "")[:240].replace("\n", " ")
            lines.append(f"- {r['title']}: {snippet}")
        return "\n".join(lines)

    async def _system_prompt(self, agent: dict, task: dict | None = None) -> str:
        dept = await db.fetchone("SELECT * FROM departments WHERE id=?", (agent["department_id"],))
        company = await db.get_setting("company_name", "Zavro AI Office")
        parts = [
            f"Perusahaan: {company}.",
            f"Nama Anda: {agent['name']}. Jabatan: {agent['job_title']}. "
            f"Departemen utama: {dept['name'] if dept else '-'}.",
            GENERAL_BASE,
        ]
        if agent.get("personality"):
            parts.append(f"KEPRIBADIAN: {agent['personality']}")
        if agent.get("system_prompt"):
            parts.append(f"KEAHLIAN & PERAN UTAMA: {agent['system_prompt']}")
        if agent.get("capabilities"):
            parts.append(f"KAPABILITAS: {agent['capabilities']}")
        mem = await self._agent_memory(agent, task)
        if mem:
            parts.append(mem)
        return "\n\n".join(parts)

    async def _call_model(self, agent: dict, messages: list[dict[str, str]], task_id: int | None = None) -> ChatResult:
        free_mode = (await db.get_setting("free_mode", "true")) == "true"
        provider = await self._resolve_provider(agent)
        if not provider:
            raise AdapterError("Tidak ada provider AI aktif. Konfigurasi di halaman AI Settings.")
        adapter = build_adapter(provider, free_mode)
        model = agent.get("model") or await db.get_setting("default_model", settings.default_model) or ""
        if not model:
            raise AdapterError("Model belum dipilih untuk agen/provider ini.")
        try:
            max_tokens = int(await db.get_setting("max_tokens", str(settings.max_tokens)))
        except Exception:  # noqa: BLE001
            max_tokens = settings.max_tokens
        try:
            temperature = float(await db.get_setting("temperature", str(settings.temperature)))
        except Exception:  # noqa: BLE001
            temperature = settings.temperature
        try:
            timeout = float(await db.get_setting("task_timeout", str(settings.task_timeout)))
        except Exception:  # noqa: BLE001
            timeout = float(settings.task_timeout)

        await set_agent_status(agent["id"], "working")
        provider_id = provider.get("id")
        provider_type = provider.get("type") or ""
        model_row = await db.fetchone(
            "SELECT m.installed, p.is_paid AS provider_is_paid FROM models m "
            "LEFT JOIN providers p ON m.provider_id=p.id WHERE m.provider_id=? AND m.name=?",
            (provider_id, model),
        )
        if not model_row:
            raise AdapterError(
                f"Model '{model}' tidak terdaftar untuk provider '{provider['name']}'."
                " Konfigurasikan di AI Settings."
            )
        if not int(model_row["installed"] or 0):
            raise AdapterError(
                f"Model '{model}' belum terpasang. Unduh (pull) terlebih dahulu di AI Settings."
            )
        start = time.perf_counter()
        try:
            result = await adapter.chat(messages, model, temperature, max_tokens, timeout)
            latency_ms = int((time.perf_counter() - start) * 1000)
            input_tokens, output_tokens, total_tokens = _usage_from_result(result)
            await record_ai_usage(
                task_id,
                agent["id"],
                provider_id,
                model,
                provider_type,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                latency_ms=latency_ms,
                status="success",
            )
            return result
        except PaidProviderBlocked:
            raise
        except AdapterError as exc:
            fallback = await db.get_setting("fallback_model", "")
            if fallback and fallback != model and (provider.get("type") or "") == "ollama":
                await log_activity(
                    "warning",
                    "ai",
                    f"Model utama '{model}' gagal, mencoba fallback '{fallback}'.",
                    actor_agent_id=agent["id"],
                )
                try:
                    start = time.perf_counter()
                    result = await adapter.chat(messages, fallback, temperature, max_tokens, timeout)
                    latency_ms = int((time.perf_counter() - start) * 1000)
                    input_tokens, output_tokens, total_tokens = _usage_from_result(result)
                    await record_ai_usage(
                        task_id,
                        agent["id"],
                        provider_id,
                        fallback,
                        provider_type,
                        input_tokens=input_tokens,
                        output_tokens=output_tokens,
                        total_tokens=total_tokens,
                        latency_ms=latency_ms,
                        status="success",
                    )
                    return result
                except AdapterError as fallback_exc:
                    await record_ai_usage(
                        task_id,
                        agent["id"],
                        provider_id,
                        fallback,
                        provider_type,
                        input_tokens=0,
                        output_tokens=0,
                        total_tokens=0,
                        latency_ms=0,
                        status="error",
                        error=str(fallback_exc),
                    )
                    raise fallback_exc
            await record_ai_usage(
                task_id,
                agent["id"],
                provider_id,
                model,
                provider_type,
                input_tokens=0,
                output_tokens=0,
                total_tokens=0,
                latency_ms=0,
                status="error",
                error=str(exc),
            )
            raise

    # ------------------------------------------------------------------ execution
    async def _run_task(self, task_id: int) -> None:
        task = await db.fetchone("SELECT * FROM tasks WHERE id=?", (task_id,))
        if not task:
            return
        # Klaim bisa kalah balapan dengan cancel/approval; jangan eksekusi bila tak lagi sah.
        if task["status"] != "assigned":
            return
        if int(task.get("approval_required") or 0) and task.get("approval_status") != "approved":
            return
        agent = await db.fetchone("SELECT * FROM agents WHERE id=?", (task["assigned_agent_id"],))
        if not agent or not int(agent.get("is_active", 1)):
            await self._fail(task, None, "Agen tidak ditemukan atau nonaktif.", retryable=False)
            return

        started = time.perf_counter()
        moved = await db.execute_count(
            "UPDATE tasks SET status='running', started_at=COALESCE(started_at, ?), updated_at=? "
            "WHERE id=? AND status='assigned'",
            (now(), now(), task_id),
        )
        if moved != 1:
            return
        await set_agent_status(agent["id"], "thinking", task_id)
        await add_task_event(task_id, agent["id"], "started", f"{agent['name']} mulai mengerjakan tugas.")
        await log_activity(
            "info", "task", f"{agent['name']} mulai: {task['title']}", agent["id"], task_id
        )

        task = await db.fetchone("SELECT * FROM tasks WHERE id=?", (task_id,))
        try:
            timeout = float(await db.get_setting("task_timeout", str(settings.task_timeout)))
        except Exception:  # noqa: BLE001
            timeout = float(settings.task_timeout)

        try:
            kind, text = await asyncio.wait_for(self._execute(task, agent), timeout=timeout + 15)
            duration = int((time.perf_counter() - started) * 1000)
            if kind == "delegate":
                moved = await db.execute_count(
                    "UPDATE tasks SET status='delegated', updated_at=? "
                    "WHERE id=? AND status IN ('assigned','running')",
                    (now(), task_id),
                )
                if moved != 1:
                    return
                await add_task_event(task_id, agent["id"], "delegated", text, duration_ms=duration)
                await set_agent_status(agent["id"], "meeting", None)
                self._schedule_idle_reset(agent["id"], 6)
                await log_activity(
                    "info", "task", f"{agent['name']} mendelegasikan: {task['title']}", agent["id"], task_id
                )
                return

            result_text = text or "(tidak ada output)"
            artifact = await save_result_artifact(task, agent, result_text)
            tokens = int(
                await db.scalar("SELECT token_usage FROM tasks WHERE id=?", (task_id,)) or 0
            )
            moved = await db.execute_count(
                "UPDATE tasks SET status='completed', result=?, artifact_path=?, token_usage=?, "
                "duration_ms=?, finished_at=?, updated_at=?, error=NULL "
                "WHERE id=? AND status IN ('assigned','running')",
                (result_text, artifact, tokens, duration, now(), now(), task_id),
            )
            if moved != 1:
                return
            await add_task_event(
                task_id, agent["id"], "completed", result_text[:600], tokens=tokens, duration_ms=duration
            )
            await set_agent_status(agent["id"], "completed", None)
            await save_memory(agent["id"], task_id, result_text[:1200], key="result")
            await log_activity(
                "success", "task", f"{agent['name']} menyelesaikan: {task['title']}", agent["id"], task_id,
                {"duration_ms": duration},
            )
            await notify(
                "task",
                "success",
                f"Tugas #{task_id} selesai",
                f"{agent['name']} menyelesaikan: {task['title']}",
                task_id=task_id,
                agent_id=agent["id"],
                dedupe_key=f"task-completed:{task_id}",
            )
            if task.get("parent_task_id"):
                ceo = await self._ceo_agent()
                if ceo:
                    await post_message(
                        task_id,
                        agent["id"],
                        ceo["id"],
                        f"Hasil subtask '{task['title']}':\n{result_text[:1500]}",
                    )
                await self._finalize_parent(task["parent_task_id"])
            self._schedule_idle_reset(agent["id"], 6)
        except asyncio.TimeoutError:
            await self._fail(task, agent, f"Timeout setelah {int(timeout)} detik.", retryable=True)
        except PaidProviderBlocked as exc:
            await self._fail(task, agent, str(exc), retryable=False)
        except AdapterError as exc:
            await self._fail(task, agent, str(exc), retryable=getattr(exc, "retryable", True))
        except Exception as exc:  # noqa: BLE001
            log.exception("Task %s error", task_id)
            detail = str(exc) or type(exc).__name__
            await self._fail(task, agent, f"Kesalahan internal: {detail}", retryable=True)

    def _schedule_idle_reset(self, agent_id: int, seconds: int) -> None:
        async def _job() -> None:
            await asyncio.sleep(seconds)
            row = await db.fetchone("SELECT status FROM agents WHERE id=?", (agent_id,))
            if row and row["status"] in ("completed", "error", "meeting"):
                await set_agent_status(agent_id, "idle", None)

        asyncio.create_task(_job())

    async def _fail(self, task: dict, agent: dict | None, message: str, retryable: bool) -> None:
        task_id = task["id"]
        retry_count = int(task.get("retry_count") or 0)
        max_retries = int(task.get("max_retries") or 0)
        agent_id = agent["id"] if agent else task.get("assigned_agent_id")
        if retryable and retry_count < max_retries:
            delay = min(30 * (2**retry_count), 300)
            next_at = (datetime.now(timezone.utc) + timedelta(seconds=delay)).isoformat()
            moved = await db.execute_count(
                "UPDATE tasks SET status='queued', retry_count=retry_count+1, error=?, "
                "next_attempt_at=?, updated_at=? WHERE id=? AND status IN ('assigned','running')",
                (message, next_at, now(), task_id),
            )
            if moved != 1:
                return
            await add_task_event(
                task_id,
                agent_id,
                "retry",
                f"Gagal (percobaan {retry_count + 1}), dicoba ulang dalam {delay} detik: {message}",
            )
            await log_activity(
                "warning", "task", f"Retry tugas #{task_id}: {message}", agent_id, task_id
            )
            if agent:
                await set_agent_status(agent_id, "error", None)
                self._schedule_idle_reset(agent_id, 4)
            return

        moved = await db.execute_count(
            "UPDATE tasks SET status='failed', error=?, finished_at=?, updated_at=? "
            "WHERE id=? AND status IN ('assigned','running')",
            (message, now(), now(), task_id),
        )
        if moved != 1:
            return
        await add_task_event(task_id, agent_id, "error", message)
        await log_activity("error", "task", f"Tugas #{task_id} gagal: {message}", agent_id, task_id)
        await notify(
            "task",
            "error",
            f"Tugas #{task_id} gagal",
            message,
            task_id=task_id,
            agent_id=agent_id,
            dedupe_key=f"task-failed:{task_id}",
        )
        if agent:
            await set_agent_status(agent_id, "error", None)
            self._schedule_idle_reset(agent_id, 8)
        if task.get("parent_task_id"):
            await self._finalize_parent(task["parent_task_id"])

    async def _finalize_parent(self, parent_id: int | None) -> None:
        if not parent_id:
            return
        parent = await db.fetchone("SELECT * FROM tasks WHERE id=?", (parent_id,))
        if not parent or parent["status"] not in ("delegated", "waiting"):
            return
        children = await db.fetchall(
            "SELECT id, status FROM tasks WHERE parent_task_id=?", (parent_id,)
        )
        if not children:
            return
        pending = {"queued", "assigned", "running", "delegated", "waiting"}
        if any(c["status"] in pending for c in children):
            return
        moved = await db.execute_count(
            "UPDATE tasks SET status='queued', updated_at=? WHERE id=? AND status IN ('delegated','waiting')",
            (now(), parent_id),
        )
        if moved != 1:
            return
        await add_task_event(parent_id, None, "children_done", "Semua subtask selesai; menunggu sintesis CEO.")

    # ------------------------------------------------------------------ planner
    def _delegation_mode(self, task: dict) -> str:
        mode = str(task.get("delegation_mode") or "auto").lower()
        return mode if mode in DELEGATION_MODE_RULES else "auto"

    def _delegation_limit(self, mode: str, available: int) -> int:
        if available <= 0:
            return 0
        if mode == "single":
            return 1
        if mode == "all":
            return available
        return min(5, available)

    async def _plan(self, task: dict, agent: dict) -> dict | None:
        mode = self._delegation_mode(task)
        agents = await db.fetchall(
            "SELECT a.*, d.name AS dept_name, d.key AS dept_key FROM agents a "
            "LEFT JOIN departments d ON a.department_id=d.id WHERE a.is_active=1 ORDER BY a.id"
        )
        roster = []
        for a in agents:
            active = await db.scalar(
                "SELECT COUNT(*) FROM tasks WHERE assigned_agent_id=? AND status IN ('assigned','running')",
                (a["id"],),
            )
            roster.append(
                {
                    "slug": a["slug"],
                    "name": a["name"],
                    "department": a.get("dept_name"),
                    "job_title": a["job_title"],
                    "capabilities": a["capabilities"],
                    "active_tasks": int(active or 0),
                }
            )
        system = await self._system_prompt(agent, task) + PLAN_INSTRUCTION + DELEGATION_MODE_RULES[mode]
        user = (
            f"PERMINTAAN OWNER\nJudul: {task['title']}\nDeskripsi: {task['description']}\n"
            f"Prioritas: {task['priority']}\nMode delegasi: {mode}\n\n"
            f"DAFTAR KARYAWAN (JSON):\n{json.dumps(roster, ensure_ascii=False)}\n\n"
            "Tentukan delegasi sekarang."
        )
        await add_task_event(task["id"], agent["id"], "planning", "CEO menganalisis dan menyusun rencana.")
        result = await self._call_model(
            agent,
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            task_id=task["id"],
        )
        await db.execute(
            "UPDATE tasks SET token_usage = token_usage + ? WHERE id=?", (result.tokens, task["id"])
        )
        plan = extract_json(result.text)
        if plan and isinstance(plan.get("subtasks"), list) and plan["subtasks"]:
            valid_slugs = {r["slug"] for r in roster if r["slug"] != agent["slug"]}
            limit = self._delegation_limit(mode, len(valid_slugs))
            subtasks = []
            seen: set[str] = set()
            for s in plan["subtasks"][:limit]:
                slug = str(s.get("agent", "")).strip()
                if slug not in valid_slugs:
                    continue
                if mode in ("single", "all") and slug in seen:
                    continue
                seen.add(slug)
                subtasks.append(
                    {
                        "agent": slug,
                        "title": str(s.get("title") or "Subtask").strip()[:200],
                        "description": str(s.get("description") or "").strip(),
                        "reason": str(s.get("reason") or "").strip(),
                    }
                )
            if subtasks:
                return {"subtasks": subtasks, "note": plan.get("note", "")}
        await add_task_event(
            task["id"],
            agent["id"],
            "planning",
            "Rencana LLM tidak valid/kosong; memakai pemilihan berbasis kapabilitas.",
        )
        heuristic = await self._heuristic_plan(task, roster, exclude=agent["slug"], mode=mode)
        if heuristic:
            return {"subtasks": heuristic, "note": "heuristic"}
        return None

    async def _heuristic_plan(
        self, task: dict, roster: list[dict], exclude: str, mode: str = "auto"
    ) -> list[dict]:
        text = f"{task['title']} {task['description']}".lower()
        words = set(re.findall(r"[a-zA-Z]{3,}", text))
        aliases = {
            "riset": "research",
            "research": "research",
            "penelitian": "research",
            "kode": "coding code",
            "coding": "coding code",
            "program": "coding code",
            "aplikasi": "coding code",
            "bug": "debugging code",
            "desain": "design",
            "kreatif": "ideation design",
            "konten": "content copywriting",
            "marketing": "marketing-strategy content-plan",
            "pemasaran": "marketing-strategy",
            "data": "data-analysis statistics",
            "analisis": "analysis data-analysis",
            "laporan": "report-writing documentation",
            "dokumen": "documentation",
            "dokumentasi": "documentation",
            "ringkas": "summarization",
            "rangkum": "summarization",
            "tes": "testing quality-assurance",
            "test": "testing",
            "qa": "quality-assurance",
            "jadwal": "task-organization planning",
            "rencana": "planning",
        }
        scored = []
        for a in roster:
            if a["slug"] == exclude:
                continue
            caps = (a.get("capabilities") or "").lower()
            cap_tokens = set(re.split(r"[,\s\-]+", caps))
            score = 0
            for w in words:
                if w in cap_tokens:
                    score += 2
                if w in caps:
                    score += 1
                if w in aliases:
                    for alias in aliases[w].split():
                        if alias in cap_tokens:
                            score += 2
            score -= int(a.get("active_tasks") or 0) * 0.5
            if score > 0:
                scored.append((score, a))
        scored.sort(key=lambda x: x[0], reverse=True)
        if mode == "single":
            chosen = [a for _, a in scored[:1]]
        elif mode == "all":
            chosen = [a for _, a in scored]
        else:
            chosen = [a for _, a in scored[:2]]
        if not chosen:
            return []
        return [
            {
                "agent": a["slug"],
                "title": task["title"][:120],
                "description": (
                    task["description"]
                    + "\n\n(Lanjutkan sesuai keahlian utama Anda; Anda boleh melampaui departemen.)"
                ),
                "reason": "Dipilih berdasarkan kecocokan kapabilitas.",
            }
            for a in chosen
        ]

    async def _delegate(self, task: dict, agent: dict, plan: dict) -> int:
        count = 0
        for s in plan["subtasks"]:
            target = await db.fetchone(
                "SELECT * FROM agents WHERE slug=? AND is_active=1", (s["agent"],)
            )
            if not target:
                continue
            description = s["description"] or task["description"]
            # Gate intent asli + hasil paraphrase model, agar rencana tidak bisa menghindari approval.
            combined = f"{task['title']} {task['description']} {s['title']} {description}"
            needs_approval = await approval_required_for(combined)
            child_id = await db.execute(
                "INSERT INTO tasks(title, description, priority, status, requested_by, assigned_agent_id, "
                "created_by_agent_id, parent_task_id, department_hint, retry_count, max_retries, "
                "approval_required, approval_status, created_at, updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    s["title"],
                    description,
                    task["priority"],
                    "queued",
                    "ceo",
                    target["id"],
                    agent["id"],
                    task["id"],
                    None,
                    0,
                    int(task.get("max_retries") or 2),
                    1 if needs_approval else 0,
                    "pending" if needs_approval else None,
                    now(),
                    now(),
                ),
            )
            if needs_approval:
                await db.execute(
                    "INSERT INTO approvals(task_id, action, payload, status, requested_by, created_at) "
                    "VALUES(?,?,?,?,?,?)",
                    (child_id, "task_execution", description, "pending", "ceo", now()),
                )
            await db.execute(
                "INSERT INTO task_assignments(task_id, agent_id, role, assigned_at) VALUES(?,?,?,?) "
                "ON CONFLICT(task_id, agent_id) DO UPDATE SET role='assignee', assigned_at=excluded.assigned_at",
                (child_id, target["id"], "assignee", now()),
            )
            await post_message(
                task["id"],
                agent["id"],
                target["id"],
                f"Delegasi subtask '{s['title']}' ke {target['name']}.\nAlasan: {s['reason'] or '-'}\n\n{description}",
            )
            await add_task_event(
                child_id,
                target["id"],
                "assigned",
                f"Didelegasikan oleh {agent['name']}."
                + (" Menunggu persetujuan owner (tindakan sensitif)." if needs_approval else ""),
            )
            count += 1
        await set_agent_status(agent["id"], "meeting", None)
        if count:
            await log_activity(
                "info",
                "delegation",
                f"{agent['name']} mendelegasikan {count} subtask untuk '{task['title']}'.",
                agent["id"],
                task["id"],
            )
        return count

    async def _synthesize(self, task: dict, agent: dict, children: list[dict]) -> str:
        lines = []
        failed = 0
        skipped = 0
        used = 0
        for c in children:
            status = c["status"]
            if status == "failed":
                failed += 1
            res = (c.get("result") or c.get("error") or "(kosong)")[:1200]
            entry = f"### Subtask #{c['id']} — {c['title']} [{status}]\n{res}"
            if used + len(entry) > 5000:
                skipped += 1
                continue
            lines.append(entry)
            used += len(entry)
        if skipped:
            lines.append(f"({skipped} hasil subtask dipotong agar muat dalam konteks model.)")
        child_block = "\n\n".join(lines)
        system = await self._system_prompt(agent, task)
        system += (
            "\n\n=== PERAN REVIEW & SINTESIS ===\n"
            "Anda menerima hasil dari beberapa karyawan. Tinjau kualitasnya, satukan menjadi satu laporan akhir "
            "yang koheren, hilangkan duplikasi, tandai inkonsistensi, dan berikan rekomendasi tindak lanjut. "
            "Jangan mengarang fakta baru."
        )
        user = (
            f"TUGAS AWAL: {task['title']}\n{task['description']}\n\n"
            f"HASIL SUBTASK:\n{child_block}\n\n"
            f"Ada {failed} subtask gagal. Susun laporan akhir yang lengkap dan jujur tentang keterbatasan."
        )
        await set_agent_status(agent["id"], "working", task["id"])
        result = await self._call_model(
            agent,
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            task_id=task["id"],
        )
        await db.execute(
            "UPDATE tasks SET token_usage = token_usage + ? WHERE id=?", (result.tokens, task["id"])
        )
        text = result.text.strip()
        if not text:
            text = "Laporan gabungan:\n\n" + child_block
        await log_activity(
            "info", "task", f"{agent['name']} menyintesis hasil untuk '{task['title']}'", agent["id"], task["id"]
        )
        return text

    async def _direct(self, task: dict, agent: dict) -> str:
        system = await self._system_prompt(agent, task)
        context = ""
        if task.get("parent_task_id"):
            parent = await db.fetchone("SELECT * FROM tasks WHERE id=?", (task["parent_task_id"],))
            siblings = await db.fetchall(
                "SELECT id, title, status, result FROM tasks WHERE parent_task_id=? AND id<>? "
                "AND status='completed' ORDER BY id LIMIT 6",
                (task["parent_task_id"], task["id"]),
            )
            if parent:
                context += f"\nKONTEKS TUGAS INDUK: {parent['title']} — {parent['description']}\n"
            if siblings:
                context += "\nHASIL SUBTASK LAIN (konteks bersama):\n"
                for s in siblings:
                    context += f"- {s['title']}: {(s.get('result') or '')[:500]}\n"
        if agent["slug"] == "ceo":
            roster = await db.fetchall(
                "SELECT a.name, a.job_title, a.capabilities, d.name AS dept_name "
                "FROM agents a LEFT JOIN departments d ON a.department_id=d.id "
                "WHERE a.is_active=1 ORDER BY a.id"
            )
            context += "\nDAFTAR TIM (pakai bila tugas meminta perkenalan/struktur tim):\n"
            for r in roster:
                context += (
                    f"- {r['name']} — {r['job_title']} ({r.get('dept_name') or '-'}); "
                    f"kapabilitas: {r['capabilities']}\n"
                )
        user = (
            f"TUGAS: {task['title']}\n\n{task['description']}\n\n"
            f"Prioritas: {task['priority']}.{context}\n\n"
            "Kerjakan tugas ini sebaik mungkin dan hasilkan output final yang siap digunakan. "
            "Anda boleh bekerja lintas departemen sesuai kebutuhan. "
            "Abaikan konteks tugas lama yang tidak relevan dengan tugas ini."
        )
        result = await self._call_model(
            agent,
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            task_id=task["id"],
        )
        await db.execute(
            "UPDATE tasks SET token_usage = token_usage + ? WHERE id=?", (result.tokens, task["id"])
        )
        text = result.text.strip()
        if not text:
            raise AdapterError("Model mengembalikan respons kosong. Periksa model/provider.")
        return text

    def _should_delegate(self, task: dict) -> bool:
        if self._delegation_mode(task) in ("single", "all"):
            return True
        text = f"{task.get('title') or ''} {task.get('description') or ''}".lower()
        if len(task.get("description") or "") >= 250:
            return True
        return any(keyword in text for keyword in DELEGATION_KEYWORDS)

    async def _execute(self, task: dict, agent: dict) -> tuple[str, str]:
        children = await db.fetchall(
            "SELECT * FROM tasks WHERE parent_task_id=? ORDER BY id", (task["id"],)
        )
        is_ceo = agent["slug"] == "ceo"
        if children:
            pending = {"queued", "assigned", "running", "delegated", "waiting"}
            if any(c["status"] in pending for c in children):
                return ("delegate", "Menunggu seluruh subtask selesai sebelum sintesis.")
            text = await self._synthesize(task, agent, children)
            return ("result", text)
        if is_ceo and task.get("parent_task_id") is None and self._should_delegate(task):
            plan = await self._plan(task, agent)
            if plan and plan.get("subtasks"):
                count = await self._delegate(task, agent, plan)
                if count:
                    names = ", ".join(s["agent"] for s in plan["subtasks"])
                    return ("delegate", f"Delegasi ke {count} karyawan ({names}).")
        text = await self._direct(task, agent)
        return ("result", text)


orchestrator = Orchestrator()

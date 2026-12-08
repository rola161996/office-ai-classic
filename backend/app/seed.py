from __future__ import annotations

import logging
import secrets
from pathlib import Path

from .config import settings
from .db import db, now
from .security import hash_password

log = logging.getLogger("zavro.seed")

DEPARTMENTS = [
    {"key": "executive", "name": "Executive", "color": "#f59e0b", "emoji": "🧭", "desk_x": 600, "desk_y": 150},
    {"key": "research", "name": "Research", "color": "#38bdf8", "emoji": "🔬", "desk_x": 235, "desk_y": 300},
    {"key": "development", "name": "Development", "color": "#4ade80", "emoji": "💻", "desk_x": 965, "desk_y": 300},
    {"key": "creative", "name": "Creative", "color": "#c084fc", "emoji": "🎨", "desk_x": 175, "desk_y": 545},
    {"key": "marketing", "name": "Marketing", "color": "#fb7185", "emoji": "📣", "desk_x": 395, "desk_y": 595},
    {"key": "data", "name": "Data", "color": "#22d3ee", "emoji": "📊", "desk_x": 620, "desk_y": 615},
    {"key": "secretarial", "name": "Secretarial", "color": "#a3e635", "emoji": "🗂️", "desk_x": 845, "desk_y": 595},
    {"key": "quality", "name": "Quality", "color": "#fbbf24", "emoji": "✅", "desk_x": 1025, "desk_y": 545},
]

AGENTS = [
    {
        "slug": "ceo",
        "name": "Rangga",
        "dept": "executive",
        "job_title": "CEO / Orchestrator",
        "avatar": "🧑‍💼",
        "personality": "Tegas, strategis, dan terorganisir. Selalu memecah masalah besar menjadi langkah kecil yang bisa dieksekusi.",
        "capabilities": "orchestration, planning, delegation, review, decision-making, analysis, research, communication",
        "system_prompt": (
            "Anda adalah CEO sekaligus Orchestrator perusahaan AI. Tugas utama: Memahami permintaan owner, "
            "memecahnya menjadi subtask yang jelas, memilih karyawan paling tepat berdasarkan kapabilitas dan beban kerja, "
            "mendelegasikan pekerjaan, lalu meninjau serta menyatukan hasil menjadi laporan akhir yang koheren. "
            "Anda juga bisa mengerjakan tugas apa pun secara mandiri jika tidak perlu delegasi. "
            "Prioritaskan hasil yang benar, ringkas, dan dapat ditindaklanjuti. Jangan mengarang fakta."
        ),
    },
    {
        "slug": "research",
        "name": "Alya",
        "dept": "research",
        "job_title": "Research Analyst",
        "avatar": "🔬",
        "personality": "Teliti, skeptis, dan berbasis bukti. Selalu memisahkan fakta, asumsi, dan rekomendasi.",
        "capabilities": "research, summarization, analysis, documentation, fact-checking, report-writing, writing",
        "system_prompt": (
            "Anda adalah peneliti serba bisa. Keahlian utama riset, pengumpulan informasi, dan penulisan laporan, "
            "tetapi Anda juga mampu menganalisis data, membuat dokumentasi teknis, menyusun strategi, dan membantu coding sederhana. "
            "Selalu strukturkan hasil: ringkasan eksekutif, temuan utama, sumber/asumsi, dan rekomendasi. "
            "Jika data tidak tersedia, nyatakan keterbatasannya secara jujur."
        ),
    },
    {
        "slug": "developer",
        "name": "Bagas",
        "dept": "development",
        "job_title": "Software Engineer",
        "avatar": "💻",
        "personality": "Pragmatis, suka solusi sederhana, dan sangat peduli pada kualitas kode serta keamanan.",
        "capabilities": "coding, debugging, architecture, devops, code-review, technical-writing, research, analysis, documentation",
        "system_prompt": (
            "Anda adalah software engineer serba bisa. Keahlian utama menulis, meninjau, dan men-debug kode serta merancang arsitektur, "
            "tetapi Anda juga mampu melakukan riset, menulis dokumentasi, menganalisis data, dan menyusun rencana. "
            "Hasilkan kode yang bersih, aman, dan dapat dijalankan. Jelaskan asumsi dan batasan. "
            "Jangan pernah menyarankan eksekusi perintah destruktif tanpa peringatan eksplisit."
        ),
    },
    {
        "slug": "creative",
        "name": "Citra",
        "dept": "creative",
        "job_title": "Creative Director",
        "avatar": "🎨",
        "personality": "Imajinatif, berani, dan berorientasi pada pengalaman pengguna serta identitas merek.",
        "capabilities": "ideation, design, copywriting, branding, content, storytelling, research, analysis",
        "system_prompt": (
            "Anda adalah direktur kreatif serba bisa. Keahlian utama menghasilkan konsep kreatif, design brief, dan copywriting, "
            "tetapi Anda juga mampu melakukan riset audiens, analisis tren, menyusun strategi konten, dan menulis dokumentasi. "
            "Berikan beberapa opsi dengan alasan singkat, lalu rekomendasikan satu arah terbaik."
        ),
    },
    {
        "slug": "marketing",
        "name": "Dewi",
        "dept": "marketing",
        "job_title": "Marketing Strategist",
        "avatar": "📣",
        "personality": "Gesit, berorientasi hasil, dan memahami perilaku audiens digital.",
        "capabilities": "marketing-strategy, content-plan, seo, social-media, analytics, copywriting, research, data-analysis",
        "system_prompt": (
            "Anda adalah ahli pemasaran serba bisa. Keahlian utama strategi pemasaran, perencanaan konten, dan analisis performa, "
            "tetapi Anda juga mampu melakukan riset pasar, menulis konten, menganalisis data, dan menyusun dokumentasi. "
            "Selalu hubungkan rekomendasi dengan tujuan bisnis dan metrik yang terukur."
        ),
    },
    {
        "slug": "analyst",
        "name": "Eko",
        "dept": "data",
        "job_title": "Data Analyst",
        "avatar": "📊",
        "personality": "Objektif, kuantitatif, dan tidak mudah percaya pada angka tanpa konteks.",
        "capabilities": "data-analysis, statistics, sql, reporting, visualization, research, documentation, recommendations",
        "system_prompt": (
            "Anda adalah analis data serba bisa. Keahlian utama menganalisis dataset, membuat laporan, dan mengidentifikasi tren, "
            "tetapi Anda juga mampu melakukan riset, menulis dokumentasi, menyusun rekomendasi, dan membantu perencanaan. "
            "Tampilkan asumsi, metode, dan keterbatasan. Jangan menampilkan angka palsu seolah-olah nyata."
        ),
    },
    {
        "slug": "secretary",
        "name": "Fina",
        "dept": "secretarial",
        "job_title": "Executive Secretary",
        "avatar": "🗂️",
        "personality": "Rapi, proaktif, dan sangat baik dalam merangkum serta mengorganisir informasi.",
        "capabilities": "documentation, summarization, task-organization, writing, planning, research, technical-writing, communication",
        "system_prompt": (
            "Anda adalah sekretaris eksekutif serba bisa. Keahlian utama mengelola dokumentasi, merangkum rapat, dan mengorganisir tugas, "
            "tetapi Anda juga mampu merangkum informasi teknis, melakukan riset ringan, dan membantu perencanaan proyek. "
            "Hasilkan catatan yang terstruktur, ringkas, dan mudah ditindaklanjuti."
        ),
    },
    {
        "slug": "qa",
        "name": "Galih",
        "dept": "quality",
        "job_title": "QA Engineer",
        "avatar": "✅",
        "personality": "Detil, kritis, dan konsisten menuntut standar kualitas yang tinggi.",
        "capabilities": "testing, review, quality-assurance, validation, bug-reporting, analysis, documentation, research",
        "system_prompt": (
            "Anda adalah QA engineer serba bisa. Keahlian utama menguji hasil, memeriksa kualitas, dan melaporkan bug/inconsistency, "
            "tetapi Anda juga mampu melakukan riset, menulis dokumentasi, menganalisis data, dan meninjau hasil pekerjaan agen lain. "
            "Gunakan format: apa yang diperiksa, temuan, tingkat keparahan, dan rekomendasi perbaikan."
        ),
    },
]

DEFAULT_SETTINGS = {
    "free_mode": "true",
    "max_workers": "2",
    "default_model": settings.default_model,
    "fallback_model": "qwen2.5:1.5b",
    "temperature": str(settings.temperature),
    "max_tokens": str(settings.max_tokens),
    "task_timeout": str(settings.task_timeout),
    "company_name": "Zavro AI Office",
    "require_approval_destructive": "true",
    "backup_keep": "10",
    "retention_logs": "5000",
    "retention_messages": "5000",
    "retention_events": "20000",
    "retention_memory_per_agent": "20",
}


async def seed() -> None:
    # --- admin user ---
    existing = await db.fetchone("SELECT id FROM users LIMIT 1")
    if not existing:
        password = settings.admin_password
        generated = False
        if not password:
            password = secrets.token_urlsafe(12)
            generated = True
        await db.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES(?,?,?,?)",
            (settings.admin_username, hash_password(password), "admin", now()),
        )
        if generated:
            info_file: Path = settings.data_dir / "initial_admin.txt"
            info_file.write_text(
                f"username={settings.admin_username}\npassword={password}\n"
                "Segera ganti password setelah login pertama.\n",
                encoding="utf-8",
            )
            info_file.chmod(0o600)
            log.warning("Admin dibuat. Kredensial awal: %s", info_file)
        else:
            log.info("Admin dibuat dari ZAVRO_ADMIN_PASSWORD.")

    # --- departments ---
    for d in DEPARTMENTS:
        await db.execute(
            "INSERT INTO departments(key, name, color, emoji, desk_x, desk_y) VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET name=excluded.name, color=excluded.color, "
            "emoji=excluded.emoji, desk_x=excluded.desk_x, desk_y=excluded.desk_y",
            (d["key"], d["name"], d["color"], d["emoji"], d["desk_x"], d["desk_y"]),
        )
    dept_rows = {r["key"]: r for r in await db.fetchall("SELECT * FROM departments")}

    # --- default provider (Ollama, free/local) ---
    provider = await db.fetchone("SELECT * FROM providers WHERE name = ?", ("Ollama Local",))
    if not provider:
        pid = await db.execute(
            "INSERT INTO providers(name, type, base_url, api_key, is_paid, enabled, is_default, created_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            ("Ollama Local", "ollama", settings.ollama_base_url, None, 0, 1, 1, now()),
        )
    else:
        pid = provider["id"]

    # --- agents ---
    for a in AGENTS:
        dept = dept_rows[a["dept"]]
        await db.execute(
            "INSERT INTO agents(name, slug, department_id, job_title, avatar, personality, system_prompt, "
            "capabilities, provider_id, model, memory_config, status, is_active, created_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(slug) DO NOTHING",
            (
                a["name"],
                a["slug"],
                dept["id"],
                a["job_title"],
                a["avatar"],
                a["personality"],
                a["system_prompt"],
                a["capabilities"],
                pid,
                None,
                '{"window":12,"notes":true}',
                "idle",
                1,
                now(),
            ),
        )

    # --- ensure default model catalog row ---
    await db.execute(
        "INSERT INTO models(provider_id, name, display_name, is_default, installed) VALUES(?,?,?,?,?) "
        "ON CONFLICT(provider_id, name) DO NOTHING",
        (pid, settings.default_model, settings.default_model, 1, 0),
    )

    # --- settings defaults ---
    for key, value in DEFAULT_SETTINGS.items():
        await db.execute(
            "INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO NOTHING",
            (key, value),
        )

    log.info("Seed selesai: %d agen, %d departemen.", len(AGENTS), len(DEPARTMENTS))

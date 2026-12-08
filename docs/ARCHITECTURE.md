# Arsitektur

Dokumen ini menjelaskan komponen, alur data, siklus hidup tugas, skema database, dan
protokol realtime Zavro AI Office.

---

## 1. Gambaran komponen

```
┌──────────────────────────────────────────────────────────────┐
│ Browser                                                      │
│  React + Vite + Tailwind + Canvas 2D                         │
│  - REST client (src/api.ts)                                  │
│  - Zustand store + WebSocket (src/store.ts)                  │
└───────────────┬───────────────────────────────▲──────────────┘
                │ /api/* (fetch, cookie)         │ /ws
┌───────────────▼───────────────────────────────┴──────────────┐
│ FastAPI (uvicorn, 127.0.0.1:8787)                            │
│  routers: auth, agents, tasks, artifacts, providers, system, ws │
│  middleware: CORS, security headers                          │
│  static: frontend/dist (mount "/")                           │
└───────────────┬───────────────────────────────┬──────────────┘
                │                               │
┌───────────────▼──────────────┐   ┌────────────▼─────────────┐
│ Orchestrator (asyncio)       │   │ SQLite (WAL)             │
│  - loop antrean tiap 1.5 s   │   │  data/zavro.db           │
│  - worker pool (max_workers) │   └──────────────────────────┘
│  - delegasi & sintesis       │
│  - retry / timeout / cancel  │   ┌──────────────────────────┐
└───────────────┬──────────────┘   │ Workspace artefak        │
                │ adapters         │ data/workspace/task_N/   │
┌───────────────▼──────────────┐   └──────────────────────────┘
│ Ollama │ OpenAI-compat │ OpenClaw (opsional)                 │
└──────────────────────────────────────────────────────────────┘
```

Prinsip:

- **Backend adalah sumber kebenaran** status tugas/agen. Frontend hanya menampilkan.
- **Semua eksekusi asinkron** lewat orchestrator; HTTP hanya menerima/mengubah state.
- **Realtime push** via WebSocket, dengan polling ringan sebagai cadangan.
- **Project-local & user-local**: data, kunci, model, dan proses milik pengguna.

---

## 2. Alur permintaan tugas

1. Owner membuat tugas (`POST /api/tasks`).
2. Backend menentukan penanggung jawab:
   - `assigned_agent_id` → `assign_to` (slug) → CEO → agen aktif pertama.
3. Deteksi kata kunci destruktif. Bila terdeteksi dan belum dikonfirmasi:
   `approval_required=1`, `approval_status='pending'`, tugas **tidak** dijalankan.
4. Pesan owner dicatat di `messages`; event `created` dan log `activity` dibuat.
5. Orchestrator (tiap ~1.5 s) mengambil tugas `queued` sesuai prioritas, mengubahnya
   menjadi `assigned`, lalu menjalankan `_run_task` di worker.
6. `_run_task` → status `running`, agen `thinking`, event `started`.
7. `_execute` memilih jalur:
   - **Sintesis** bila sudah punya subtask.
   - **Delegasi** bila agen adalah CEO dan ini tugas root tanpa subtask.
   - **Langsung** (`_direct`) untuk kasus lain.
8. Hasil disimpan (`result`, `artifact_path`, `duration_ms`, `token_usage`), status
   `completed`, event `completed`, memori agen diperbarui.
9. Bila subtask selesai dan semua saudara selesai, induk di-`queued`-kan kembali dan
   disintesis oleh CEO.

---

## 3. Siklus hidup & status

### Status tugas (`tasks.status`)

```
queued ──► assigned ──► running ──► completed
  │            │           │
  │            │           ├─► failed (retry habis / non-retryable)
  │            │           └─► queued (retry, retry_count+1)
  │            └─► delegated ──► queued (setelah anak selesai) ─► running (sintesis)
  └─► cancelled
```

Nilai yang dipakai: `queued`, `assigned`, `running`, `delegated`, `waiting`,
`completed`, `failed`, `cancelled`.

### Status agen (`agents.status`)

`idle`, `thinking`, `working`, `meeting`, `completed`, `error` (dipakai untuk animasi
kantor dan indikator UI).

---

## 4. Orchestrator

File: `backend/app/orchestrator.py`.

- **Loop**: `_loop` → `_tick` setiap 1.5 detik.
- **Worker**: `slots = max_workers - active`. Tugas diambil berdasarkan prioritas
  (`urgent > high > normal > low`) lalu waktu dibuat.
- **Recovery**: saat start, `running/assigned` direset ke `queued` dan status agen ke
  `idle`.
- **Timeout**: `asyncio.wait_for(_execute, task_timeout + 15)`.
- **Retry**: `_fail(..., retryable=True)` mengembalikan ke `queued` selama
  `retry_count < max_retries`; selain itu `failed`.
- **Cancel**: endpoint cancel membatalkan task asyncio aktif dan menandai `cancelled`.
- **Provider/model**: per agen (`agents.model`) atau default (`settings.default_model`),
  dengan fallback (`settings.fallback_model`) bila adapter gagal pada Ollama.

### Delegasi CEO

- `_plan` mengirim instruksi JSON + daftar karyawan (slug, departemen, jabatan,
  kapabilitas, beban aktif) ke model.
- `extract_json` mem-parse JSON dari output (toleran terhadap pagar kode).
- Bila rencana tidak valid/kosong → `_heuristic_plan` memilih karyawan berdasarkan
  kecocokan kata kunci kapabilitas (fallback deterministik).
- Maksimal 5 subtask; slug harus ada dan bukan CEO sendiri.
- `_delegate` membuat baris `tasks` anak (`parent_task_id`, `created_by_agent_id`),
  pesan delegasi, event `assigned`, dan mengubah agen ke `meeting`.
- `_synthesize` menggabungkan hasil anak (termasuk yang gagal) menjadi laporan akhir.

### Prompt agen

`_system_prompt` menyusun: identitas, jabatan, kepribadian, keahlian utama (capabilities),
aturan kerja lintas departemen, memori relevan (`agent_memory`), dan konteks.

---

## 5. Adapter AI

Direktori: `backend/app/adapters/`.

| Adapter | Kegunaan | Catatan |
| --- | --- | --- |
| `ollama` | Utama, lokal/gratis | `num_thread`, `num_ctx`, `num_predict`; error dipetakan ke `AdapterError` |
| `openai_compat` | Endpoint OpenAI-compatible gratis (mis. server lokal) | butuh `base_url`/`api_key` |
| `openclaw` | Opsional | tidak dipakai sebagai orchestrator |
| `registry` | `build_adapter(provider, free_mode)` | |
| `model_manager` | health, refresh, pull streaming, delete, loaded | status pull in-memory |

`BaseAdapter.ensure_allowed()` menolak provider berbayar saat FREE MODE aktif
(`PaidProviderBlocked`).

---

## 6. Realtime (WebSocket)

Endpoint: `GET /ws?token=...` atau cookie sesi. Handshake ditolak (`4401`) bila tidak
valid. Saat terhubung, server mengirim `snapshot` berisi status agen.

Event yang di-broadcast:

| `type` | Data penting | Kapan |
| --- | --- | --- |
| `snapshot` | `{agents:[{id,status,current_task_id}]}` | saat connect |
| `agent_status` | `{id,status,current_task_id}` | perubahan status agen |
| `activity` | `{id,level,category,actor_agent_id,task_id,message,meta,created_at}` | log aktivitas |
| `task_event` | `{id,task_id,agent_id,type,message,tokens,duration_ms,created_at}` | event tugas |
| `message` | `{id,task_id,from_agent_id,to_agent_id,role,content,created_at}` | komunikasi |
| `task.artifact_created` | `{id,task_id,agent_id,filename,version,mime_type,size_bytes}` | artefak hasil baru tersimpan |
| `pong` | `{}` | balasan `ping` |

Frontend mengirim `ping` berkala dan melakukan reconnect otomatis (lihat `store.ts`).

---

## 7. Skema database

SQLite WAL, `PRAGMA foreign_keys = ON`. Skema: `backend/app/schema.sql`.

- **users** — akun admin (`password_hash` scrypt).
- **departments** — `key`, nama, warna, emoji, posisi meja (`desk_x/desk_y`) untuk Canvas.
- **providers** — `type` (`ollama`/`openai`/`openclaw`), `base_url`, `api_key`,
  `is_paid`, `enabled`, `is_default`.
- **agents** — identitas, `system_prompt`, `capabilities`, `provider_id`, `model`,
  `memory_config`, `status`, `current_task_id`, `is_active`.
- **models** — katalog per provider, `installed`, `size_mb`, `is_default`, `is_fallback`.
- **tasks** — inti antrean: prioritas, status, penanggung jawab, relasi induk/anak,
  hasil, artefak, error, retry, token, durasi, approval, deadline, soft-delete,
  verifikasi, dan mode delegasi.
- **task_comments** — komentar owner/sistem dan instruksi tambahan per tugas.
- **task_artifacts** — registri versi hasil (`stored_path`, MIME, ukuran, SHA-256).
- **task_assignments** — assignee + kolaborator per tugas untuk riwayat penugasan.
- **task_events** — jejak per tugas (`planning`, `started`, `delegated`, `retry`,
  `completed`, `error`, dll.).
- **messages** — komunikasi owner/agen (instruksi, delegasi, hasil).
- **agent_memory** — catatan hasil per tugas (dipakai sebagai konteks).
- **activity_logs** — log sistem berkategori.
- **settings** — key/value runtime (free_mode, model, worker, timeout, dll.).
- **approvals** — permintaan persetujuan tindakan berisiko.

Indeks: status tugas, relasi induk, event per tugas, pesan per tugas, waktu log.

---

## 8. Konkurensi & performa

- `max_workers` membatasi tugas bersamaan.
- Ollama dijalankan `NUM_PARALLEL=1`; **gunakan `max_workers=1`** agar tidak saling
  mengantre dan memicu timeout.
- Biaya waktu didominasi generasi token: model 3B pada CPU tanpa AVX bisa ~1.5–3
  token/detik untuk output, ditambah prompt eval.
- `task_timeout=900` disarankan untuk CPU lambat.
- `token_usage` menghitung `prompt_eval_count + eval_count` (bukan hanya output).
- Model dimuat ulang sesuai `KEEP_ALIVE`; model besar memperlambat pergantian.

---

## 9. Keamanan arsitektur

- Bind `127.0.0.1`; akses eksternal lewat reverse proxy + TLS.
- Cookie `zavro_session` HttpOnly + SameSite=Lax, token HMAC berkedaluwarsa.
- `secret.key` disimpan lokal, chmod 600.
- API key provider tidak pernah dikirim ke frontend (hanya `has_api_key`).
- Approval gate untuk kata kunci berisiko sebelum eksekusi.

---

## 10. Modul pengerasan v0.2.0

- `app/policy.py` — satu sumber kebijakan approval (dipakai pembuatan tugas **dan**
  delegasi CEO) serta setting `require_approval_destructive`.
- `app/ratelimit.py` — limiter login in-memory per IP/username (8/5 menit, blokir 10 menit).
- `app/maintenance.py` — pemangkasan retensi log/pesan/event/memori/backup, dijalankan
  saat startup dan tiap 6 jam.
- `db._migrate()` — migrasi idempoten via `PRAGMA table_info` + `PRAGMA user_version`;
  kolom `tasks.next_attempt_at` untuk backoff retry.
- Retry: delay `min(30 * 2^percobaan, 300)` detik; error HTTP 400/401/403/404/422
  dianggap non-retryable (`AdapterError.retryable=False`).
- Memori agen difilter berdasarkan tumpang tindih kata dengan tugas aktif (maks 2 memori).
- Middleware `Origin` + CSP; WebSocket memvalidasi origin (close 4403).
- Endpoint `/api/health/ready` (DB + Ollama) dan `/api/metrics`.

# Dokumentasi API

Base URL (lokal): `http://127.0.0.1:8787`

- Semua endpoint di bawah `/api` memerlukan autentikasi **kecuali** `/api/health` dan
  `/api/auth/login`.
- Autentikasi: cookie `zavro_session` (di-set saat login) **atau** header
  `Authorization: Bearer <token>`.
- Format error: `{"detail": "pesan"}` dengan status HTTP yang sesuai
  (400/401/404/502/500).
- Body/response JSON kecuali dinyatakan lain.

---

## Health

### `GET /api/health` — publik

```json
{"ok": true, "app": "Zavro AI Office", "version": "0.2.2"}
```

### `GET /api/health/ready` — publik

Kesiapan operasional: cek database dan Ollama. `200` bila keduanya sehat,
`503` bila ada yang gagal.

```json
{"ok": true, "checks": {"db": true, "ollama": true}}
```

---

## Autentikasi

### `POST /api/auth/login`

```json
{"username": "admin", "password": "..."}
```

Respons `200`:

```json
{"ok": true, "user": {"id": 1, "username": "admin", "role": "admin"}}
```

Men-set cookie `zavro_session` (HttpOnly). Salah kredensial → `401`.

### `POST /api/auth/logout`

Menghapus cookie sesi dan mencabut semua sesi user (bump `session_version`).
`{"ok": true}`.

### `GET /api/auth/me`

```json
{"user": {"id": 1, "username": "admin", "role": "admin"}}
```

### `POST /api/auth/change-password`

```json
{"old_password": "...", "new_password": "minimal 8 karakter"}
```

`200 {"ok": true}`; password lama salah → `400`.

Contoh login dengan curl:

```bash
curl -c cookies.txt -X POST http://127.0.0.1:8787/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"..."}'
curl -b cookies.txt http://127.0.0.1:8787/api/agents
```

---

## Departemen & Agen

### `GET /api/departments`

Daftar departemen (termasuk posisi meja untuk Canvas):

```json
[{"id":1,"key":"executive","name":"Executive","color":"#f59e0b","emoji":"🧭","desk_x":600,"desk_y":150}]
```

### `GET /api/agents`

Daftar agen + info departemen/provider + `active_tasks` (queued/assigned/running).

### `GET /api/agents/{agent_id}`

```json
{
  "agent": {...},
  "tasks": [...15 terakhir...],
  "logs": [...15 terakhir...],
  "messages": [...15 terakhir...],
  "stats": {"completed": 3, "failed": 0, "tokens": 4097, "avg_duration_ms": 189736.0}
}
```

### `POST /api/agents`

```json
{
  "name": "Rangga",
  "slug": "ceo",
  "department_id": 1,
  "job_title": "Chief Executive Officer",
  "avatar": "👨‍💼",
  "personality": "Tegas, ringkas, berorientasi hasil.",
  "system_prompt": "Anda CEO ...",
  "capabilities": "planning, delegation, review",
  "provider_id": 1,
  "model": null,
  "memory_config": "{\"window\":12,\"notes\":true}",
  "is_active": 1
}
```

→ `{"ok": true, "id": 9}`. Slug duplikat → `400`.

### `PUT /api/agents/{agent_id}`

Body parsial (field mana pun dari skema agen, kecuali `slug`). Perubahan hanya untuk
field yang dikirim dan tidak `null`. → `{"ok": true}`.

### `POST /api/agents/{agent_id}/toggle`

Mengaktifkan/menonaktifkan agen. → `{"ok": true, "is_active": 0|1}`.

---

## Tugas

### `GET /api/tasks`

Query: `status`, `priority`, `assigned_agent_id`, `created_from`, `created_to`
(ISO-8601; tanggal `YYYY-MM-DD` inklusif sampai akhir hari), `q` (cari
judul/deskripsi), `sort` (`newest` default, `oldest`, `priority`, `status`), `limit`
(default 100, maks 500), `offset` (default 0). Tugas soft-deleted tidak
ditampilkan. Menyertakan `agent_name`, `agent_avatar`, `agent_role`, `dept_key`,
`dept_color`.

### `POST /api/tasks`

```json
{
  "title": "Rencana konten Instagram 3 hari",
  "description": "Untuk kafe kopi lokal ...",
  "priority": "high",
  "delegation_mode": "all",
  "assign_to": "ceo",
  "approval_required": null,
  "max_retries": 2
}
```

- `priority`: `low | normal | high | urgent`.
- `delegation_mode`: `auto | single | all` (default `auto`). Hanya berlaku bila tugas
  ditugaskan ke CEO: `auto` memakai heuristik 1-3 agen, `single` memilih tepat satu,
  `all` meminta CEO mendelegasikan ke semua karyawan yang relevan.
- `assign_to` (slug) **atau** `assigned_agent_id`. Jika kosong → CEO.
- `approval_required` `null` = deteksi otomatis kata kunci berisiko.

Respons:

```json
{"ok": true, "id": 2, "requires_approval": false}
```

Bila `requires_approval=true`, tugas berstatus `queued` dengan
`approval_status='pending'` dan **tidak dieksekusi** sampai disetujui.

### `GET /api/tasks/{task_id}/artifact`

Mengunduh artefak utama tugas (`text/markdown`, nama file dipertahankan). `404` bila
belum ada. Path divalidasi agar tetap di dalam `data/workspace`; symlink yang keluar
workspace ditolak.

### `GET /api/tasks/{task_id}/artifacts`

Daftar semua versi artefak tugas dari `task_artifacts`, terbaru lebih dahulu.

### `GET /api/tasks/{task_id}`

```json
{
  "task": {"stage": "executing", "...": "..."},
  "events": [...],
  "messages": [...],
  "comments": [{"id":1,"author_type":"owner","author_user":"admin","body":"..."}],
  "artifacts": [{"id":4,"filename":"result.md","version":1,"mime_type":"text/markdown"}],
  "collaborators": [{"agent_id":2,"name":"Alya","role":"assignee"}],
  "children": [{"id":3,"title":"...","status":"completed","result":"..."}],
  "parent": {"id":2,"title":"...","status":"delegated"},
  "approval": {...},
  "counts": {"comments": 1, "artifacts": 1, "collaborators": 1}
}
```

Field penting `task`: `status`, `stage`, `priority`, `delegation_mode`, `deadline`,
`verification_status`, `result`, `artifact_path`, `error`, `token_usage`,
`duration_ms`, `retry_count`, `approval_required`, `approval_status`,
`parent_task_id`. `stage` adalah pemetaan status server (`queued`, `delegated`,
`executing`, `completed`, `failed`, `cancelled`).

### `PATCH /api/tasks/{task_id}`

Body parsial: `title`, `description`, `priority`, `delegation_mode`, `deadline`
(`null` untuk menghapus), `max_retries`. Hanya untuk status `queued`, `assigned`,
`failed`, atau `cancelled`; tugas berjalan/selesai → `400`. Bentrok status → `409`.

```json
{"ok": true, "updated": ["deadline", "priority"]}
```

### `POST /api/tasks/{task_id}/assign`

```json
{"agent_id": 2}
```

Memindahkan tugas ke agen aktif lain, mereset status eksekusi ke `queued`, dan
memperbarui `task_assignments` (`assignee` baru, agen lama menjadi `collaborator`).
Tidak berlaku untuk tugas `running`/`delegated`/terminal. Bila tugas membutuhkan
approval dan belum disetujui, approval dikembalikan ke `pending`.

### `GET/POST /api/tasks/{task_id}/comments`

`GET` mengembalikan komentar berurutan. `POST` body `{"body":"..."}` → komentar owner
baru + event `comment`; komentar kosong → `400`.

### `POST /api/tasks/{task_id}/instructions`

```json
{"instruction": "Gunakan format tabel", "apply_to_description": true}
```

Selalu menyimpan instruksi sebagai komentar. Bila tugas `queued`/`assigned`, instruksi
juga ditambahkan ke deskripsi. Instruksi berisiko memicu approval baru. Tugas yang
sedang berjalan hanya menerima komentar (`applied=false`).

```json
{"ok": true, "applied": true, "requires_approval": false, "comment": {...}}
```

### `DELETE /api/tasks/{task_id}`

Soft delete (`deleted_at` diisi). Hanya tugas `completed`/`failed`/`cancelled`; tugas
aktif harus dibatalkan dulu. Data, event, komentar, dan artefak tidak dihapus dari
disk/DB.

### `POST /api/tasks/{task_id}/retry`

Hanya untuk status `failed`/`cancelled`. Mereset `retry_count`, `error`, `next_attempt_at`,
lalu `queued`. Bila tugas memerlukan approval dan belum disetujui, status approval
dikembalikan ke `pending` (persetujuan ulang). → `{"ok": true, "requires_approval": bool}`
atau `400`.

### `POST /api/tasks/{task_id}/cancel`

Membatalkan tugas aktif/antre **beserta seluruh subtask** dalam rantai delegasi.
→ `{"ok": true, "cancelled": 3}`; tugas selesai → `400`.

### `POST /api/tasks/{task_id}/approval`

```json
{"approve": true}
```

Setuju → `status=queued`, `approval_status=approved`. Tolak → `cancelled`,
`approval_status=rejected`. → `{"ok": true, "approval_status": "approved"}`.

Contoh:

```bash
curl -b cookies.txt -X POST http://127.0.0.1:8787/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{"title":"Ringkas berita AI","description":"3 poin","assign_to":"research"}'
```

---

## Artefak

Semua endpoint memerlukan login. Hanya artefak dari tugas yang tidak soft-deleted yang
dikembalikan.

### `GET /api/artifacts`

Query: `task_id`, `agent_id`, `mime`, `q` (nama file/judul tugas), `limit` (maks 500),
`offset`. Menyertakan `task_title`, `task_status`, `agent_name`, `agent_avatar`.

### `GET /api/artifacts/{artifact_id}`

Metadata artefak + info tugas/agen.

### `GET /api/artifacts/{artifact_id}/preview`

Inline preview untuk `text/plain`, `text/markdown`, `text/csv`, `application/json`,
PNG/JPEG/GIF/WebP, dan PDF. Tipe lain → `415` (gunakan unduhan). File tidak ada → `404`.

### `GET /api/artifacts/{artifact_id}/download`

Unduh file dengan `Content-Disposition: attachment`. Path artefak divalidasi; traversal
dan symlink keluar workspace ditolak.

---

## Provider & Model

### `GET /api/providers`

Daftar provider. `api_key` diganti `has_api_key: true|false`.

### `POST /api/providers`

```json
{
  "name": "Ollama Local",
  "type": "ollama",
  "base_url": "http://127.0.0.1:11434",
  "api_key": null,
  "is_paid": false,
  "enabled": true
}
```

→ `{"ok": true, "id": 1}`.
**FREE MODE aktif + `is_paid=true` → `400`** (ditolak).

### `PUT /api/providers/{provider_id}`

Body parsial: `name`, `base_url`, `api_key`, `is_paid`, `enabled`.
Menandai `is_paid=true` saat FREE MODE aktif → `400`.

### `DELETE /api/providers/{provider_id}`

Menghapus provider beserta katalog modelnya. Ditolak (`400`) bila provider default atau
masih dipakai agen. → `{"ok": true}`.

### `POST /api/providers/{provider_id}/test`

```json
{"ok": true, "latency_ms": 12.4, "models": 2, "detail": "2 model terpasang"}
```

Provider berbayar saat FREE MODE → `{"ok": false, "detail": "Provider ... FREE MODE aktif."}`.

### `POST /api/providers/{provider_id}/refresh`

Menyegarkan katalog model dari provider. → `{"ok": true, "count": 2}`.

### `GET /api/models`

Daftar model (per provider) dengan `installed`, `size_mb`, `is_default`, `provider_name`.

### `POST /api/models/pull`

```json
{"provider_id": 1, "name": "qwen2.5:1.5b"}
```

Memulai unduhan di background. → `{"status":"pulling","model":"...","percent":0,"detail":"Dimulai"}`.

### `GET /api/models/pull-status?provider_id=1&name=qwen2.5:1.5b`

```json
{"status":"pulling","model":"qwen2.5:1.5b","percent":42,"detail":"pulling manifest"}
```

`status`: `pulling | done | error | unknown`.

### `DELETE /api/models/{provider_id}/{name}`

Hapus model dari disk Ollama + katalog. Nama model di-URL-encode (mis. `qwen2.5%3A1.5b`).
→ `{"ok": true}`.

### `POST /api/models/default`

```json
{"model": "qwen2.5:3b-instruct"}
```

Menetapkan default global. `404` bila model tidak ada di katalog; `400` bila belum
terpasang. → `{"ok": true}`.

### `GET /api/models/loaded?provider_id=1`

Model yang sedang dimuat di memori Ollama (via `/api/ps`).

### `GET /api/ai/usage`

```json
{
  "total_tokens": 4097,
  "by_agent": [{"id":1,"name":"Rangga","tokens":1533,"completed":1}],
  "loaded_models": [{"name":"qwen2.5:3b-instruct","size_vram":0,"size":1900000000}],
  "free_mode": true
}
```

---

## Sistem

### `GET /api/overview`

Ringkasan untuk dashboard: jumlah agen (total/aktif/idle/sibuk), tugas
(completed/failed/queued/running/delegated/workload), total token, `free_mode`,
`max_workers`, 8 tugas terbaru, 12 log terbaru.

### `GET /api/logs?level=&category=&limit=`

Filter opsional `level` (info/success/warning/error), `category`
(task/ai/delegation/auth/provider/model/backup/employee/system), `q` (cari pesan/kategori),
`limit` (<=1000). Menyertakan `agent_name`.

### `GET /api/events?source=&level=&task_id=&agent_id=&q=&limit=&offset=`

Feed event terpadu untuk Live Monitor, diurutkan terbaru lebih dahulu. Sumber:
`task` (`task_events`), `activity` (`activity_logs`), `message` (`messages`), dan
`artifact` (`task_artifacts`). Semua baris memiliki bentuk seragam:
`source`, `id`, `task_id`, `agent_id`, `event_type`, `level`, `message`, `tokens`,
`duration_ms`, `created_at`, `task_title`, `agent_name`, `agent_avatar`.
`limit` maksimal 500. `level` hasil pemetaan: `info`, `success`, `warning`, `error`.

### `GET /api/notifications?category=&level=&unread=&limit=&offset=`

Daftar notifikasi persistensi dengan `items`, `total`, dan `unread`. Setiap item memiliki
`id`, `category`, `level`, `title`, `message`, `task_id`, `agent_id`, `dedupe_key`,
`read_at`, dan `created_at`.

### `POST /api/notifications/{id}/read`

Tandai satu notifikasi sudah dibaca (`read_at`).

### `POST /api/notifications/read-all`

Tandai semua notifikasi sudah dibaca.

### `DELETE /api/notifications`

Hapus semua riwayat notifikasi.

### `GET/PUT /api/notifications/preferences`

Preferensi notifikasi per kategori: `task`, `approval`, `agent`, `provider`, `backup`,
`storage`, `system` dengan saluran `toast`, `desktop`, dan `sound`.

### `GET /api/ai/usage`

Ringkasan dan riwayat penggunaan AI nyata. Parameter opsional `agent_id`, `provider_id`,
`model`, `from`, `to`, `limit`, `offset`. Mengembalikan `items`, `total`, `summary`
(total/input/output token, request, kegagalan, latensi rata-rata), `by_agent`,
`by_provider`, `by_model`, `loaded_models`, dan `free_mode`. Data berasal dari tabel
`ai_usage` yang dicatat setelah eksekusi agen, tidak dari estimasi atau biaya buatan.

### `GET/POST/PUT/DELETE /api/ai/prompts`

Perpustakaan template prompt. Setiap template memiliki `name`, `category`, `content`,
`variables` (daftar placeholder), `is_favorite`, `version`, `created_at`, dan
`updated_at`. Template dapat dipilih saat membuat tugas.

### `GET /api/ai/quotas`

Daftar kuota token per provider. Setiap item memiliki `id`, `provider_id`,
`quota_type`, `quota_value`, `used_value`, `reset_period`, `alert_threshold`,
`cost_per_token_input`, `cost_per_token_output`, `created_at`, dan `updated_at`.

### `PUT /api/ai/quotas/{provider_id}`

Perbarui kuota dan budget untuk provider. Body: `quota_type`, `quota_value`,
`reset_period` (daily/weekly/monthly), `alert_threshold` (0–1),
`cost_per_token_input`, `cost_per_token_output`.

### `GET /api/ai/alerts`

Daftar peringatan kuota. Setiap item memiliki `id`, `provider_id`,
`alert_type`, `message`, `severity` (info/warning/critical), dan `created_at`.

### `GET /api/metrics`

Metrik ringkas: `tasks_by_status`, `total_tokens`, jumlah agen, ukuran DB, jumlah backup,
dan jumlah klien WebSocket.

### `GET /api/messages?task_id=&limit=`

Pusat komunikasi; menyertakan `from_name`, `from_avatar`, `to_name`, `to_avatar`,
`task_title`. Diurutkan naik (lama → baru).

### `GET /api/settings`

```json
{"free_mode":"true","max_workers":"1","default_model":"qwen2.5:3b-instruct","...":"..."}
```

### `PUT /api/settings`

```json
{"values": {"max_workers": 1, "task_timeout": 900, "temperature": 0.4}}
```

Field yang dapat diubah: `company_name`, `max_workers` (1–8), `default_model`,
`fallback_model`, `temperature`, `max_tokens`, `task_timeout`,
`require_approval_destructive`, `backup_keep`, `retention_logs`, `retention_messages`,
`retention_events`, `retention_memory_per_agent`. Nilai dikonversi sesuai tipe.

### `POST /api/settings/free-mode`

```json
{"enabled": false, "acknowledge_paid": true}
```

Menonaktifkan FREE MODE **wajib** `acknowledge_paid=true` (→ `400` bila tidak).
Mengaktifkan cukup `{"enabled": true}`.

### `GET /api/system/resources`

```json
{
  "cpu_count": 8,
  "load": {"1m": 0.2, "5m": 0.3, "15m": 0.4},
  "memory": {"total_mb": 16000, "available_mb": 8000, "used_mb": 8000},
  "disk": {"total_gb": 341.0, "free_gb": 300.0},
  "db_size_mb": 0.2
}
```

### `GET /api/export/reports?report=...&format=csv|json`

Ekspor laporan berbagai tabel database dalam format CSV atau JSON. Sumber yang tersedia:
`tasks`, `agents`, `users`, `audit_logs`, `ai_usage`, `activity_logs`, `task_events`,
`messages`, `task_comments`, `task_artifacts`, `task_assignments`, `notifications`,
`providers`, `models`, `departments`.

Parameter:
- `report` (wajib): nama tabel yang diekspor.
- `format` (opsional, default `csv`): `csv` atau `json`.

Response: berkas unduhan dengan `Content-Disposition: attachment`.

---

### `POST /api/settings/backup`

Menghasilkan dan mengunduh `.zip` berisi **snapshot konsisten** `zavro.db` (termasuk data
WAL), `RESTORE.txt`, dan folder `workspace/`. **`secret.key`, `initial_admin.txt`, dan
`providers.api_key` tidak disertakan.** Symlink di workspace dilewati. Arsip baru dibuat
`0600` dan lama dipangkas otomatis sesuai setting `backup_keep` (default 10).
`Content-Type: application/zip`. `GET` dinonaktifkan agar tidak memicu side-effect.

> Backup tetap berisi data bisnis; simpan dengan aman dan enkripsi bila perlu.

---

## WebSocket

### `GET /ws?token=<token>` (atau cookie sesi)

Jika token tidak valid → close code `4401`.

Pesan masuk dari klien: teks `ping` → server membalas `{"type":"pong","data":{}}`.

Pesan dari server (`type` + `data`):

| type | contoh data |
| --- | --- |
| `snapshot` | `{"agents":[{"id":1,"status":"idle","current_task_id":null}]}` |
| `agent_status` | `{"id":1,"status":"thinking","current_task_id":2}` |
| `activity` | `{"id":10,"level":"info","category":"task","message":"...","created_at":"..."}` |
| `task_event` | `{"id":5,"task_id":2,"type":"delegated","message":"...","tokens":null}` |
| `task.artifact_created` | `{"id":12,"task_id":25,"filename":"result.md","version":1,"mime_type":"text/markdown"}` |
| `notification` | `{"id":7,"category":"backup","level":"success","title":"Backup berhasil","message":"...","read_at":null,"created_at":"..."}` |
| `message` | `{"id":3,"task_id":2,"from_agent_id":1,"to_agent_id":4,"content":"...","role":"agent"}` |
| `pong` | `{}` |

Contoh klien cepat (Python `websockets`):

```python
import asyncio, websockets, json
async def main():
    async with websockets.connect("ws://127.0.0.1:8787/ws?token=TOKEN") as ws:
        print(await ws.recv())
        await ws.send("ping")
        print(await ws.recv())
asyncio.run(main())
```

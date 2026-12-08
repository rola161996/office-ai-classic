# Changelog

Format mengikuti Keep a Changelog; versi mengikuti Semantic Versioning.

## [0.2.5] — 2026-12-08

Infrastruktur: sistem kesehatan dan ekspor laporan.

### API Phase 5 — Infrastruktur

- `GET /api/export/reports?report=...&format=csv|json`: ekspor laporan berbagai tabel database (tasks, agents, users, audit_logs, ai_usage, activity_logs, task_events, messages, task_comments, task_artifacts, task_assignments, notifications, providers, models, departments) dalam format CSV atau JSON.

### Frontend Phase 5

- Halaman System Health di `#/health`: status sistem dan kesiapan layanan (DB, Ollama) secara real-time.
- Halaman Export Reports di `#/reports`: ekspor berbagai jenis laporan database dalam format CSV atau JSON.
- Navigasi sidebar ditambah menu `❤️ Health` dan `📊 Reports`.

## [0.2.4] — 2026-12-08

Keamanan Data: backup otomatis, verifikasi, restore, dan manajemen pengguna (RBAC).

### Skema v8 (aditif)

- Kolom `users.is_active`: status aktif/nonaktif pengguna.
- Tabel `backup_history`: riwayat operasi backup (file, ukuran, status, waktu).
- Tabel `audit_log`: jejak audit untuk tindakan sensitif (user, aksi, target, waktu).
- Migrasi idempoten ke `PRAGMA user_version = 8`, tanpa menghapus data lama.

### API Phase 4 — Keamanan Data

- `GET /api/backup/history`: daftar riwayat backup.
- `POST /api/backup/verify`: verifikasi integritas berkas backup (zip + zavro.db + RESTORE.txt).
- `POST /api/backup/restore`: pulihkan database dari backup (wajib acknowledge, hanya owner).
- `GET/POST/PUT/DELETE /api/users`: CRUD pengguna (hanya owner/administrator).
- `GET /api/audit/logs`: jejak audit (hanya owner/administrator).

### Backend Phase 4

- Scheduler backup otomatis (harian/mingguan) selama pemeliharaan.
- Verifikasi backup otomatis saat operasi backup.
- Audit logging untuk operasi sensitif (backup, user, restore).

### Frontend Phase 4

- Halaman Backup &amp; Restore di `#/backup`: buat backup, verifikasi, restore, jadwal otomatis, riwayat.
- Halaman User Management di `#/users`: CRUD pengguna, role (owner/administrator/operator/viewer), status aktif/nonaktif.
- Navigasi sidebar ditambah menu `💾 Backup` dan `👥 Users`.

## [0.2.3] — 2026-12-07

## [0.2.2] — 2026-12-06

Fondasi Phase 1: riwayat tugas, komentar, kolaborator, dan manajemen artefak.

### Tugas

- Mode delegasi `auto | single | all` pada pembuatan tugas CEO; mode tersimpan,
  tervalidasi, dan ditampilkan di UI. Tugas lama otomatis memakai `auto`.
- Filter daftar tugas: `priority`, `assigned_agent_id`, rentang tanggal, dan
  pengurutan `newest|oldest|priority|status`; tugas soft-deleted disembunyikan.

### Skema v3 (aditif)

- Tabel `task_comments`, `task_artifacts`, `task_assignments`; kolom tugas
  `deadline`, `deleted_at`, `verification_status`.
- Backfill assignment dari agen penerima dan registri artefak dari `artifact_path`
  beserta SHA-256/ukuran/MIME. Migrasi idempoten dan diuji pada salinan produksi.

### API Phase 1

- Detail tugas diperkaya: komentar, artefak, kolaborator, stage, dan counts.
- Komentar owner, instruksi tambahan, edit tugas, pindah agen, soft delete.
- Registri artefak: list/detail/preview/download; resolver path menolak traversal
  dan symlink keluar workspace.
- Penyimpanan hasil baru memakai versi `result.md`, `result-vN.md` dan selalu
  mendaftar ke `task_artifacts`; subtask delegasi juga mendaftarkan penugasan.

### Frontend

- Halaman detail tugas penuh di `#/tasks/:id`: status/stage, hasil Markdown,
  komentar & instruksi, timeline, pesan, kolaborator, artefak, approval, edit,
  pindah agen, retry, cancel, dan soft delete.
- Daftar tugas membuka halaman detail (bukan modal); polling berhenti otomatis
  saat tugas terminal dan timer berjalan tampil realtime.
- Artifact Manager global di `#/artifacts`: pencarian nama file/judul tugas, filter
  agen & MIME, pratinjau Markdown/teks/JSON/gambar/PDF, unduh, metadata SHA-256,
  dan pagination. Artefak baru langsung memicu refresh via event WebSocket.
- Live Monitor di `#/monitor`: feed event terpadu (tugas, aktivitas, pesan, artefak,
  status agen), filter source/level/pencarian, jeda feed, KPI antrean/approval/stale,
  resource server, dan status seluruh agen realtime.
- Pusat notifikasi di header: riwayat 100 notifikasi (localStorage), badge unread,
  tandai dibaca, bersihkan, serta toggle notifikasi desktop & suara.

### API Phase 2

- `GET /api/events` menggabungkan `task_events`, `activity_logs`, `messages`, dan
  `task_artifacts` menjadi feed seragam dengan filter source/level/tugas/agen/cari.

### Notifikasi & aksi tugas (lanjutan Phase 2)

- Tabel `notifications` (migrasi aditif v4), API `/api/notifications`, dan WebSocket event
  `notification`: riwayat, jumlah unread, tandai dibaca/semua, hapus riwayat, dan
  preferensi kategori (toast/desktop/suara).
- Notifikasi otomatis untuk tugas selesai/gagal, persetujuan, agen dinonaktifkan,
  provider tidak tersedia, backup sukses/gagal, dan storage hampir penuh.
- Live Monitor menampilkan panel tugas perlu perhatian dengan status asli, waktu berlalu,
  dan aksi Cancel/Retry/Open Detail. Pause/Resume tidak disimulasikan karena mesin
  eksekusi belum mendukungnya.

### Verifikasi

- Smoke test end-to-end kini memeriksa daftar/detail/unduh/pratinjau artefak dan
  mencocokkan SHA-256 isi file dengan registri database.

## [0.2.1] — 2026-12-03

Pengerasan tambahan setelah audit produksi (tanpa perubahan skema merusak).

### Keamanan

- Backup memakai **snapshot SQLite konsisten** (termasuk data WAL) dan menghapus
  `providers.api_key`; symlink di workspace ditolak; arsip `0600`, folder `0700`.
- Backup kini **POST-only** (tidak lagi side-effect via GET); UI memakai tombol unduh.
- `secret.key`/`ZAVRO_SECRET_KEY` divalidasi minimal 32 byte dan **gagal start** bila
  tidak valid (mencegah token palsu karena kunci kosong/pendek).
- Login rate limit **per-IP** saja (tidak mengunci username global) + eviction terbatas;
  login sukses/gagal/429 dicatat.
- Logout mencabut **semua** sesi (bump `session_version`); WebSocket menutup feed lama
  saat sesi berubah dan tidak lagi menerima token via query string.
- Batas panjang field & body request (2 MB); `Cache-Control: no-store` untuk `/api/*`.
- Permission `data/` `0700`, DB/WAL/SHM `0600` dirapikan saat startup.

### Keandalan

- Klaim task atomik (cek `rowcount`) + validasi status/approval saat eksekusi; transisi
  terminal dikunci agar cancel/reject tidak ditimpa worker.
- Delegasi memakai gate approval **intent asli + subtask**; sintesis hanya setelah semua
  subtask terminal; rekonsiliasi parent setelah restart (tidak macet/prematur).
- Approval tidak bisa menghidupkan lagi task yang sudah selesai/batal.
- Adapter OpenAI-compatible memetakan timeout/HTTP error dan retryability.

### Observabilitas

- `/api/metrics` menambah `pending_approvals`, `retry_backlog`, `oldest_queued_seconds`,
  `stale_tasks`.

## [0.2.0] — 2026-12-01

Pengerasan produksi: keamanan, keandalan, kualitas agen, dan UX.

### Keamanan

- Approval gate diterapkan juga pada **subtask delegasi**; setting
  `require_approval_destructive` kini benar-benar dipakai.
- Rate limit login bawaan (per-IP & per-username, HTTP 429 + `Retry-After`).
- Cookie `Secure` otomatis di HTTPS (`X-Forwarded-Proto`) atau via `ZAVRO_COOKIE_SECURE`.
- Validasi `Origin` untuk POST/PUT/PATCH/DELETE dan WebSocket; CSP ditambahkan.
- Password minimal 8 karakter.
- Backup tidak lagi memuat `secret.key`/`initial_admin.txt`; retensi backup (`backup_keep`).
- Hapus provider/model default diberi guard; set default divalidasi terhadap model terpasang.

### Keandalan

- Retry dengan **backoff eksponensial** (`next_attempt_at`) dan klasifikasi error
  non-retryable (HTTP 400/401/403/404/422 tidak diulang).
- Retry tugas yang ditolak approval kini meminta persetujuan ulang (tidak macet).
- Cancel **berantai** ke seluruh subtask + menghentikan task asyncio terkait.
- Migrasi skema idempoten (`next_attempt_at`) tanpa menghapus data.
- Retensi otomatis activity log, pesan, event, memori agen, dan backup.
- Endpoint `/api/health/ready` (DB + Ollama) dan `/api/metrics`.

### Kualitas agen

- Memori agen hanya disuntikkan bila **relevan** (skor tumpang tindih kata) → tidak
  lagi “bocor” ke tugas lain.
- Prompt budgeting pada sintesis (batas total 5000 karakter; hasil per subtask 1200).
- Semua error adapter dipetakan ke pesan jelas dan retryability yang tepat.

### UX

- Task Manager: pencarian server-side, pagination “muat lebih”, fallback polling 8 dtk.
- Task Detail: render **Markdown**, tombol **salin** dan **unduh artefak**, timer berjalan,
  polling berhenti otomatis saat tugas selesai.
- Error boundary global; notifikasi desktop + suara (toggle 🔔); pencarian log.

### Pengujian & operasional

- Test pytest inti (security, token, rate limit, policy, parser JSON) + skrip smoke E2E.
- `scripts/check.sh` (compile + pytest + typecheck + build) dan workflow CI.
- Dependency produksi dipin (`requirements.txt`) + `requirements.lock`.
- Contoh `deploy/logrotate-zavro`.

---

## [0.1.0] — 2026-12-01

Rilis MVP pertama: kantor virtual multi-agen dengan eksekusi nyata dan AI lokal gratis.

### Ditambahkan

- **Kantor virtual isometrik** (React + Canvas 2D) dengan animasi status agen
  (idle, berjalan, berpikir, rapat, bekerja, selesai, error) dan profil agen.
- **Backend FastAPI** dengan SQLite (WAL), autentikasi sesi, dan static hosting
  `frontend/dist`.
- **Orchestrator asinkron**: antrean prioritas, worker pool, timeout, retry,
  pembatalan, pemulihan tugas saat restart.
- **Delegasi CEO**: perencanaan JSON, validasi, fallback heuristik berbasis
  kapabilitas, pembuatan subtask, dan **sintesis** hasil akhir.
- **8 agen & 8 departemen** bawaan (CEO, Research, Developer, Creative, Marketing,
  Data, Secretary, QA).
- **Task Manager**: prioritas, detail tugas, event, pesan, subtask, retry, cancel,
  approval, artefak `data/workspace/task_<id>/result.md`.
- **AI Configuration**: provider Ollama/OpenAI-compatible/OpenClaw, uji koneksi,
  refresh katalog, pull model dengan progres, hapus model, set default, statistik
  token, fallback model.
- **FREE MODE** default aktif: memblokir provider berbayar dan penandaan berbayar.
- **Approval gate** untuk kata kunci berisiko (destruktif/publikasi/transaksi).
- **WebSocket realtime**: snapshot, status agen, activity, task event, message, pong.
- **Pusat komunikasi**, **activity logs**, **dashboard overview**, dan **resource
  monitor**.
- **Backup `.zip`** (database, kunci sesi, kredensial awal, workspace) via UI/API.
- **Dokumentasi Bahasa Indonesia**: README, instalasi, arsitektur, API, konfigurasi
  agen, troubleshooting, keamanan, changelog.
- **Manajemen proses** via pm2: `zavro-backend`, `zavro-ollama`.
- **Tuning CPU**: `num_thread=4`, `num_ctx=4096`, `max_tokens=700`, `max_workers=1`,
  `task_timeout=900`.

### Diperbaiki (selama pengujian)

- Impor relatif yang salah pada `adapters/model_manager.py`.
- Seed agen menimpa perubahan UI; sekarang memakai `ON CONFLICT(slug) DO NOTHING`.
- `_call_model` menghapus `current_task_id` saat mengubah status; kini dipertahankan.
- Penghitungan token ganda pada tugas yang di-retry/disintesis; kini memakai nilai
  akhir dari database.
- `httpx.ReadTimeout`/`HTTPStatusError` lolos sebagai error kosong
  ("Kesalahan internal:"); adapter Ollama kini memetakan ke pesan yang jelas
  (`Ollama HTTP 404: model ... not found`, pesan timeout, dll.).
- Antrean worker menyebabkan timeout saat Ollama `NUM_PARALLEL=1`; default disarankan
  `max_workers=1`.
- Endpoint backup hanya `POST` padahal UI memakai tautan `GET`; kini mendukung
  `GET` dan `POST`.

### Deployment

- Dipasang di **https://office.zavrocorp.my.id** melalui Cloudflare Tunnel
  (`n8n-tunnel`) → nginx vhost → `127.0.0.1:8787`; TLS di edge Cloudflare.
- Artefak konfigurasi: `deploy/nginx-office.zavrocorp.my.id.conf` dan
  `deploy/cloudflared-ingress-snippet.yml`.
- Verifikasi: `/api/health` 200, UI termuat, login 200, WebSocket `101`.

### Diketahui / batasan

- Kualitas output tergantung model lokal (1.5B–3B bisa repetitif/halusinasi).
- CPU-only: tugas besar lambat (bisa ~10–15 menit termasuk prompt eval).
- Belum ada streaming token ke UI.
- Inference yang berjalan akan diulang bila backend restart.
- Satu peran admin; belum ada multi-user/RBAC.
- `api_key` provider tersimpan plaintext; cookie belum `secure` hingga HTTPS aktif.
- Approval gate berbasis pola kata kunci, bukan sandbox.

### Rencana berikutnya

- Deployment nginx subdomain + HTTPS (menunggu domain & persetujuan).
- Streaming output, pembatalan yang lebih halus.
- RBAC multi-pengguna, rate limiting login.
- Integrasi alat (web search, file, kode) dengan sandbox & izin eksplisit.

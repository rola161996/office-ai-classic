# Zavro AI Office

Kantor virtual multi-agen yang benar-benar menjalankan tugas: antarmuka kantor isometrik,
agen AI nyata dengan peran & memori, delegasi CEO ke karyawan, eksekusi asinkron,
serta dukungan **AI lokal gratis** (Ollama) sebagai jalur utama.

> Status: **MVP berjalan & teruji** (v0.2.2). Backend, frontend, orchestrator, dan
> model lokal sudah aktif di server ini. Lihat [`docs/CHANGELOG.md`](docs/CHANGELOG.md).

---

## Ringkasan

Zavro AI Office menggabungkan tiga hal:

1. **Visualisasi** — kantor isometrik berbasis Canvas 2D; agen berjalan, berpikir,
   rapat, bekerja, dan error sesuai status nyata dari backend.
2. **Eksekusi nyata** — permintaan owner diproses oleh worker asinkron; tugas yang
   dikirim ke CEO dianalisis lalu **didelegasikan** ke karyawan yang tepat, hasilnya
   disintesis menjadi laporan akhir.
3. **Kontrol biaya** — **FREE MODE** aktif secara default dan memblokir provider
   berbayar. Model lokal (Ollama) menjadi default; tidak ada peralihan diam-diam ke
   layanan berbayar.

## Fitur utama

- Kantor virtual isometrik + profil agen, status realtime via WebSocket.
- 8 agen bawaan (CEO, Research, Developer, Creative, Marketing, Data, Secretary, QA)
  dalam 8 departemen.
- Karyawan multifungsi: departemen adalah keahlian utama, agen boleh bekerja lintas
  departemen.
- Task manager lengkap: prioritas, antrean, retry, timeout, cancel, approval,
  subtask, artefak hasil (`data/workspace/task_<id>/result.md`).
- Delegasi CEO otomatis (JSON plan) dengan fallback berbasis kapabilitas bila model
  gagal menghasilkan rencana valid.
- Approval gate untuk tindakan destruktif/publikasi/transaksi, **termasuk subtask delegasi**.
- Provider: Ollama (utama), OpenAI-compatible (gratis), OpenClaw (opsional).
- Manajemen model: tarik (pull) dengan progres, hapus, set default, fallback.
- Pusat komunikasi (owner, delegasi, handoff), activity log, statistik token.
- Backup `.zip` (database + workspace, tanpa kredensial) lewat UI/API, dengan retensi otomatis.
- Sesi aman: password scrypt, cookie HttpOnly bertanda HMAC, `Secure` otomatis di HTTPS.
- Rate limit login, validasi Origin (HTTP + WebSocket), CSP, dan retensi data otomatis.
- Hasil tugas dirender Markdown, bisa disalin/diunduh; notifikasi desktop + suara.
- Artifact manager global: cari/filter semua versi hasil, pratinjau aman, unduh, dan
  verifikasi SHA-256.
- Live Monitor: feed event realtime, KPI antrean/approval/stale, resource server, dan
  pusat notifikasi dengan riwayat + badge unread.
- Health readiness (`/api/health/ready`), metrik (`/api/metrics`), dan test otomatis.

## Arsitektur singkat

```
Browser (React + Canvas 2D)
   │  REST /api/*        WebSocket /ws
   ▼                        ▲
FastAPI (uvicorn, 127.0.0.1:8787)
   ├── Router: auth, agents, tasks, artifacts, providers, system, ws
   ├── Orchestrator (asyncio): antrean, worker, delegasi, sintesis, retry
   ├── Adapters: ollama | openai-compatible | openclaw
   └── SQLite (WAL) + workspace artefak
                              │
                     Ollama 127.0.0.1:11434
```

Detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Persyaratan

- Linux (diuji Debian 13), Python 3.11+, Node.js 18+, npm.
- Ollama (untuk AI lokal).
- RAM disarankan >= 8 GB untuk model 3B; CPU tanpa AVX tetap bisa (lebih lambat).
- GPU tidak wajib.

## Mulai cepat

Panduan lengkap ada di [`docs/INSTALLATION.md`](docs/INSTALLATION.md). Ringkasnya:

```bash
# 1. Ollama (user-local) + model
#    lihat docs/INSTALLATION.md untuk detail
ollama serve                        # atau via pm2: zavro-ollama
ollama pull qwen2.5:3b-instruct
ollama pull qwen2.5:1.5b

# 2. Backend
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
# jalankan dari root proyek:
cd .. && bash scripts/run-backend.sh

# 3. Frontend
cd frontend && npm install && npm run build

# 4. Buka
# http://127.0.0.1:8787  (kredensial awal: data/initial_admin.txt)
```

> Aplikasi **hanya bind ke 127.0.0.1**. Untuk akses publik gunakan reverse proxy
> (nginx/Caddy) + HTTPS. Jangan buka port 8787 langsung ke internet.

## Deployment saat ini

Kantor ini sudah dipasang di **https://office.zavrocorp.my.id** dengan jalur:

```
Browser ──TLS (Cloudflare edge)──► Cloudflare Tunnel
        ("n8n-tunnel", 8c061948…) ──► nginx :80 ──► FastAPI 127.0.0.1:8787
```

- TLS disediakan Cloudflare (SAN `*.zavrocorp.my.id`), bukan Let's Encrypt.
- Konfigurasi nginx: `deploy/nginx-office.zavrocorp.my.id.conf`.
- Potongan ingress tunnel: `deploy/cloudflared-ingress-snippet.yml`.
- Akses lokal tetap: `http://127.0.0.1:8787`.
- Catatan: resolver server memakai Tailscale MagicDNS, sehingga `office.zavrocorp.my.id`
  bisa gagal di-resolve **dari server itu sendiri**. Gunakan `dig @1.1.1.1` atau
  `curl --resolve` untuk verifikasi dari server; browser eksternal normal.

## Lokasi penting

| Item | Path |
| --- | --- |
| Database SQLite | `data/zavro.db` |
| Kunci sesi | `data/secret.key` (chmod 600) |
| Kredensial admin awal | `data/initial_admin.txt` (chmod 600) |
| Artefak tugas | `data/workspace/task_<id>/result.md` |
| Backup | `data/backups/*.zip` |
| Frontend hasil build | `frontend/dist/` |
| Launcher backend | `scripts/run-backend.sh` |
| Launcher Ollama | `scripts/run-ollama.sh` |

## Perintah operasional

```bash
pm2 list                       # status proses
pm2 restart zavro-backend      # terapkan perubahan backend
pm2 logs zavro-backend         # log (Ctrl+C untuk keluar)
pm2 save                       # simpan agar hidup lagi setelah reboot
curl -s http://127.0.0.1:8787/api/health
curl -s http://127.0.0.1:8787/api/health/ready   # 200 sehat, 503 bila DB/Ollama down

# rebuild frontend setelah mengubah UI
cd frontend && npm run build && pm2 restart zavro-backend

# verifikasi menyeluruh (backend test + typecheck + build)
bash scripts/check.sh
cd backend && .venv/bin/python ../scripts/smoke_test.py
```

## Tuning performa (penting untuk CPU)

- **Gunakan 1 worker** (`max_workers=1`) bila Ollama `NUM_PARALLEL=1`. Worker paralel
  hanya membuat permintaan mengantre dan berisiko timeout.
- `num_thread=4` lebih cepat daripada 8 pada CPU dengan Hyper-Threading (Xeon W3520).
- Gunakan model kecil (`qwen2.5:1.5b`) sebagai fallback; 3B untuk kualitas lebih baik.
- Naikkan `task_timeout` (mis. 900 detik) untuk CPU lambat / konteks besar.
- Jangan menaikkan `max_tokens` tanpa alasan; waktu generasi mendominasi.

## Keamanan ringkas

- Password disimpan dengan scrypt (minimal 8 karakter); sesi cookie HttpOnly + HMAC.
- Cookie `Secure` otomatis di HTTPS (`X-Forwarded-Proto`) atau `ZAVRO_COOKIE_SECURE=true`.
- Rate limit login 8 percobaan/5 menit (per IP & username), blokir 10 menit.
- Validasi `Origin` untuk request pengubah data dan WebSocket; CSP + header keamanan.
- FREE MODE memblokir provider berbayar (butuh konfirmasi eksplisit untuk mematikan).
- Approval gate untuk kata kunci berbahaya; juga berlaku untuk subtask delegasi.
- Backup **tidak** memuat `secret.key`/`initial_admin.txt`; retensi otomatis.
- Detail & checklist hardening: [`docs/SECURITY.md`](docs/SECURITY.md).

## Dokumentasi

- [`docs/INSTALLATION.md`](docs/INSTALLATION.md) — instalasi, upgrade, uninstall.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — komponen, alur tugas, skema DB.
- [`docs/API_DOCUMENTATION.md`](docs/API_DOCUMENTATION.md) — REST + WebSocket.
- [`docs/AGENT_CONFIGURATION.md`](docs/AGENT_CONFIGURATION.md) — agen, prompt, delegasi.
- [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) — masalah umum & pemulihan.
- [`docs/SECURITY.md`](docs/SECURITY.md) — model keamanan & hardening.
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md) — riwayat versi & perbaikan.

## Keterbatasan (v0.2.2)

- Kualitas output mengikuti model lokal; model 1.5B–3B bisa repetitif/halusinasi.
- CPU-only membuat tugas panjang lambat (beberapa menit hingga ~15 menit).
- Belum ada streaming token ke UI (namun ada indikator berjalan + polling).
- Proses inference yang sedang berjalan akan diulang bila backend restart.
- Satu worker inference efektif (Ollama `NUM_PARALLEL=1`).
- Belum ada tool web/RAG/eksekusi kode, scheduler, atau multi-user/RBAC.

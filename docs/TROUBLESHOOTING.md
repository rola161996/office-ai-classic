# Troubleshooting

Panduan masalah umum Zavro AI Office. Perintah diasumsikan dari `~/zavro-office`.

---

## Diagnostik cepat

```bash
curl -s http://127.0.0.1:8787/api/health          # backend hidup?
curl -s http://127.0.0.1:11434/api/tags | head     # ollama hidup?
pm2 list                                           # proses
pm2 logs zavro-backend --lines 50                  # log (Ctrl+C keluar)
tail -n 80 ~/.pm2/logs/zavro-backend-error.log
df -h; free -h                                      # disk & RAM
```

Cek status tugas & error:

```bash
# gunakan API (cookie) daripada CLI sqlite3
curl -b /tmp/zc "http://127.0.0.1:8787/api/tasks?limit=20"
```

> CLI `sqlite3` mungkin tidak terpasang. Gunakan Python:
> ```bash
> python3 -c "import sqlite3;c=sqlite3.connect('data/zavro.db');print(c.execute('select id,status,error from tasks order by id desc limit 5').fetchall())"
> ```

---

## 1. Backend tidak merespons / 502 / connection refused

- Pastikan proses hidup: `pm2 restart zavro-backend`.
- Cek port: `ss -ltnp | grep 8787`.
- Jika port dipakai proses lain, ubah `ZAVRO_PORT` dan sesuaikan proxy.
- Lihat `~/.pm2/logs/zavro-backend-error.log` untuk traceback.

---

## 2. Login gagal / 401 terus

- Ambil kredensial awal: `cat data/initial_admin.txt`.
- Jika password sudah diganti dan lupa, reset lewat Python:

```bash
cd ~/zavro-office/backend
.venv/bin/python - <<'PY'
import sqlite3, sys
sys.path.insert(0, ".")
from app.security import hash_password
c = sqlite3.connect("../data/zavro.db")
c.execute("UPDATE users SET password_hash=? WHERE username='admin'", (hash_password("PasswordBaru123"),))
c.commit(); print("password direset")
PY
```

- Sesi kedaluwarsa (24 jam), logout, ganti password, atau `secret.key` berubah → login ulang.
- Backup tidak lagi memuat `secret.key`; restore mempertahankan `secret.key` lama.

---

## 3. Halaman kosong / aset 404 / rute hilang setelah refresh

- Pastikan frontend sudah dibangun: `ls frontend/dist/index.html`.
- Backend hanya memasang static saat **start**; setelah `npm run build`, jalankan
  `pm2 restart zavro-backend`.
- Aplikasi memakai **HashRouter** (`#/tasks`), jadi URL tanpa `#` tidak akan
  ditemukan. Akses melalui menu, bukan mengetik path langsung.
- Cek konsol browser untuk error JS; rebuild jika ada perubahan.

---

## 4. Tugas lama sekali / macet di `running`

Penyebab umum: model lambat, antrean Ollama, atau timeout.

- **Gunakan `max_workers=1`** (AI Config) karena Ollama `NUM_PARALLEL=1`. Worker >1
  menyebabkan permintaan saling mengantre lalu timeout.
- Naikkan `task_timeout` (mis. 900) untuk CPU lambat.
- Perkecil `max_tokens` dan `num_ctx` bila perlu.
- Cek model yang sedang dimuat: `curl -s http://127.0.0.1:11434/api/ps`.
- Batalkan tugas: `POST /api/tasks/{id}/cancel`, lalu ulangi bila perlu.
- Restart backend akan mengembalikan `running/assigned` ke `queued` (pekerjaan
  inference yang terputus diulang).

---

## 5. `Ollama HTTP 404: model ... not found`

Model belum diunduh atau nama salah.

```bash
ollama pull qwen2.5:3b-instruct
# atau lewat UI: AI Config → Unduh
```

Pastikan `settings.default_model` dan `fallback_model` menunjuk model yang terpasang.

---

## 6. Timeout model / `httpx.ReadTimeout` (versi lama)

Versi lama menampilkan "Kesalahan internal:" kosong. Sejak perbaikan, adapter
melaporkan pesan jelas seperti:

```
Model 'qwen2.5:3b-instruct' tidak merespons dalam 900 detik. Kurangi beban/worker atau naikkan timeout.
```

Tindakan: turunkan `max_workers` ke 1, naikkan `task_timeout`, atau pakai model lebih
kecil. Restart backend setelah perubahan kode.

---

## 7. FREE MODE menolak provider/model

Itu fitur, bukan bug. FREE MODE aktif memblokir provider `is_paid=true`.
Jika benar-benar ingin memakai layanan berbayar: **AI Config → Nonaktifkan Free Mode**
(butuh konfirmasi), lalu tandai provider berbayar. Aktifkan kembali secepatnya.

---

## 8. Tugas destruktif tidak berjalan (menunggu approval)

Kata kunci seperti `hapus`, `deploy`, `publish`, `transfer`, `bayar`, `sudo` memicu
approval. Buka detail tugas → setujui/tolak, atau:

```bash
curl -b /tmp/zc -X POST http://127.0.0.1:8787/api/tasks/ID/approval \
  -H 'Content-Type: application/json' -d '{"approve":true}'
```

---

## 9. WebSocket tidak terhubung

- Pastikan login (cookie) atau sertakan `?token=`.
- Di belakang nginx, tambahkan header `Upgrade`/`Connection` dan
  `proxy_read_timeout` panjang untuk `/ws` (lihat INSTALLATION).
- Cek console browser: close code `4401` = tidak terautentikasi.
- UI tetap memperbarui lewat polling walau WS putus; reconnect otomatis.

---

## 10. pm2 tidak hidup setelah reboot

```bash
pm2 save
pm2 startup
# jalankan perintah sudo yang ditampilkan pm2 sekali saja
systemctl is-enabled pm2-cpl16
```

---

## 11. Database sibuk / `database is locked`

- SQLite memakai WAL; pastikan hanya satu proses backend menulis.
- Jangan menjalankan dua instance backend pada DB yang sama.
- Cek proses ganda: `pgrep -af uvicorn`.
- Hapus `data/zavro.db-shm`/`-wal` hanya saat backend berhenti (bukan saat berjalan).

---

## 12. Disk penuh / model besar

```bash
du -sh data/* ~/.local/share/ollama/models/*
ollama list
ollama rm <model>        # atau AI Config → Hapus
```

Hapus backup lama di `data/backups/` bila perlu.

---

## 13. Unduhan model macet / status `unknown`

- Status pull disimpan **di memori** proses backend; restart menghapusnya.
- Ulangi pull dari AI Config dan pantau progres.
- Pastikan Ollama dapat menjangkau registry (koneksi internet).
- Jika proses backend restart saat pull, pull ikut berhenti.

---

## 14. Build frontend gagal (esbuild / allow-scripts)

Jika npm memblokir postinstall esbuild:

```bash
cd frontend
npm approve-scripts esbuild   # atau: npm rebuild esbuild
npm run build
```

---

## 15. Log & lokasi

| Log | Lokasi |
| --- | --- |
| Backend stdout | `~/.pm2/logs/zavro-backend-out.log` |
| Backend error | `~/.pm2/logs/zavro-backend-error.log` |
| Ollama | `~/.pm2/logs/zavro-ollama-*.log` |
| Aplikasi (DB) | `activity_logs` (UI Logs / API `/api/logs`) |
| Event tugas | `task_events` (detail tugas) |

---

## 16. Pemulihan darurat

```bash
pm2 stop zavro-backend
cd ~/zavro-office
cp data/zavro.db data/zavro.db.bak.$(date +%s)
# restore dari zip (lihat INSTALLATION bagian 9)
pm2 start zavro-backend
curl -s http://127.0.0.1:8787/api/health
```

---

## 17. Produksi v0.2.0: gejala baru

### Login `429 Too Many Requests`
Rate limit bawaan: 8 percobaan / 5 menit per IP **dan** per username; blokir 10 menit.
Tunggu sesuai header `Retry-After`, atau restart backend untuk mereset limiter in-memory:
```bash
pm2 restart zavro-backend
```
Cek apakah ada percobaan brute force di `activity_logs`/log nginx.

### `403 Origin tidak diizinkan`
Request POST/PUT/PATCH/DELETE atau WebSocket datang dari origin berbeda. Pastikan akses
via domain yang sama (mis. `https://office.zavrocorp.my.id`) dan proxy meneruskan
`Host` serta `X-Forwarded-Proto`. Jangan menambahkan origin asing.

### `/api/health/ready` mengembalikan 503
Artinya DB atau Ollama tidak sehat. Periksa:
```bash
curl -s http://127.0.0.1:11434/api/tags
pm2 status zavro-ollama zavro-backend
tail -50 ~/.pm2/logs/zavro-backend-error.log
```
`/api/health` tetap 200 bila proses HTTP hidup; gunakan `ready` untuk monitoring.

### Backup tidak berisi `secret.key`/`initial_admin.txt`
Ini disengaja sejak v0.2.0. Setelah restore, `secret.key` lama tetap dipakai (sesi masih
valid) atau dihapus untuk membatalkan semua sesi. Lihat INSTALLATION bagian 9.

### Unduh artefak 404
Tugas belum selesai atau `artifact_path` tidak ada. Artefak dibuat setelah tugas
`completed` di `data/workspace/task_<id>/result.md`. Path di luar workspace ditolak.

### Tugas tertunda terus setelah retry
Tugas destruktif yang ditolak approval akan meminta persetujuan ulang saat retry
(`approval_status=pending`). Setujui di detail tugas. Retry juga menghormati backoff
(`next_attempt_at`); tunggu sesuai jeda (maks 300 detik per percobaan).

### Data lama hilang sebagian
Retensi otomatis menghapus data terlama sesuai setting `retention_logs` (5000),
`retention_messages` (5000), `retention_events` (20000), `retention_memory_per_agent` (20),
dan `backup_keep` (10). Naikkan nilainya di Pengaturan bila perlu arsip lebih panjang.

### Log pm2 membesar
Pasang rotasi:
```bash
sudo cp deploy/logrotate-zavro /etc/logrotate.d/zavro
sudo logrotate -d /etc/logrotate.d/zavro
```

# Keamanan

Dokumen ini menjelaskan model ancaman, kontrol yang ada, keterbatasan, dan checklist
hardening Zavro AI Office.

---

## 1. Aset yang dilindungi

- Kredensial admin dan hash password (`users`).
- `data/secret.key` (penandatangan sesi).
- API key provider (`providers.api_key`).
- Isi database (`data/zavro.db`) dan artefak tugas (`data/workspace`).
- Kemampuan menjalankan tugas melalui agen (termasuk kata kunci berisiko).

---

## 2. Paparan jaringan

- Backend **hanya bind ke `127.0.0.1:8787`**. Jangan mengubah ke `0.0.0.0` tanpa
  reverse proxy + autentikasi.
- Akses eksternal harus melalui nginx/Caddy dengan **HTTPS**.
- **Deployment saat ini:** `https://office.zavrocorp.my.id` →
  Cloudflare edge (TLS, SAN `*.zavrocorp.my.id`) → Cloudflare Tunnel → nginx :80 →
  `127.0.0.1:8787`. Port aplikasi tidak terbuka ke publik; tunnel hanya ke localhost.
- Jangan membuka port 8787 langsung ke internet atau LAN.
- Bila memakai Cloudflare Tunnel, arahkan hostname ke `http://127.0.0.1:8787` lewat
  konfigurasi terpisah; jangan mengubah tunnel layanan lain tanpa persetujuan.

---

## 3. Autentikasi & sesi

- Password di-hash dengan **scrypt** (N=16384, r=8, p=1), salt acak per password.
- Sesi = token HMAC-SHA256 berisi `sub`, `iat`, `exp` (default 24 jam).
- Cookie `zavro_session`: **HttpOnly**, `SameSite=Lax`, `Path=/`.
- `secure=False` saat ini karena deployment lokal HTTP. **Setelah HTTPS aktif**,
  sebaiknya ubah menjadi `secure=True` (lihat bagian 11).
- Kunci penandatangan bersumber dari `ZAVRO_SECRET_KEY` atau `data/secret.key`
  (dibuat otomatis, chmod 600). Mengganti kunci = semua sesi lama tidak valid.

### Ganti password

UI **Pengaturan → Keamanan**, atau `POST /api/auth/change-password`
(minimal 8 karakter; gunakan yang lebih kuat).

---

## 4. Otorisasi

- Saat ini hanya ada peran `admin` (satu pengguna efektif).
- Belum ada RBAC multi-pengguna. Siapa pun yang memiliki sesi admin dapat mengelola
  agen, provider, dan menjalankan tugas. Lindungi akses ke UI.

---

## 5. Rahasia & penyimpanan

- `api_key` provider disimpan **plaintext** di SQLite (tidak dienkripsi at-rest) dan
  **tidak pernah dikirim** ke frontend (hanya `has_api_key`).
- `data/secret.key` dan `data/initial_admin.txt` dibuat chmod 600.
- Pastikan permission direktori proyek tidak dapat dibaca pengguna lain:
  ```bash
  chmod 700 ~/zavro-office/data
  chmod 600 ~/zavro-office/data/secret.key ~/zavro-office/data/initial_admin.txt
  ```
- Hapus `initial_admin.txt` setelah password diganti dan kredensial disimpan di
  pengelola password.
- Backup `.zip` berisi **snapshot database** dan workspace, tetapi **tidak** memuat
  `secret.key`, `initial_admin.txt`, maupun `providers.api_key`. Arsip dibuat `0600` dan
  hanya bisa diunduh lewat `POST /api/settings/backup`. Simpan di tempat aman; idealnya
  enkripsi (mis. `age`/`gpg`) sebelum disalin keluar server.

---

## 6. FREE MODE & approval gate

- **FREE MODE** (default aktif) memblokir provider `is_paid=true` dan menolak
  penandaan provider berbayar. Menonaktifkan butuh `acknowledge_paid=true`.
  Ini mencegah biaya tak terduga dan mencegah data dikirim ke pihak berbayar tanpa
  persetujuan.
- **Approval gate** mendeteksi kata kunci berisiko (hapus, delete, deploy, publish,
  transfer, bayar, sudo, systemctl, iptables, reboot, kredensial, dll.) dan menahan
  tugas hingga disetujui manusia.
- Keduanya adalah kontrol **defense-in-depth**, **bukan sandbox**. Agen tetap bisa
  menghasilkan perintah berbahaya yang tidak tertangkap pola; selalu tinjau output
  sebelum mengeksekusi.

---

## 7. Prompt injection & output tidak tepercaya

- Konten dari web/dokumen (jika kelak ditambahkan) dan output model harus dianggap
  **tidak tepercaya**.
- Jangan menjalankan perintah yang dihasilkan agen secara otomatis tanpa persetujuan.
- Jangan memberi agen kredensial sistem nyata. Aplikasi ini tidak mengeksekusi shell
  secara langsung; tetap waspada bila menambahkan integrasi eksekusi.

---

## 8. Privasi data

- Model Ollama berjalan **lokal**; prompt tidak keluar server.
- Provider pihak ketiga (OpenAI-compatible) akan menerima data yang dikirim. FREE MODE
  mencegah penggunaan provider berbayar secara tidak sengaja.
- Backup dan log dapat memuat isi tugas; perlakukan sebagai data sensitif.

---

## 9. Checklist hardening server

- [ ] Akses hanya via HTTPS (reverse proxy), port 8787 tidak terbuka publik.
- [ ] `chmod 700 data`, `chmod 600 secret.key`/`initial_admin.txt`.
- [ ] Password admin kuat, `initial_admin.txt` dihapus setelah disimpan aman.
- [ ] FREE MODE tetap aktif kecuali benar-benar diperlukan.
- [ ] Backup disimpan terpisah dan terenkripsi di level disk/arsip; uji restore berkala.
- [ ] Pastikan `ZAVRO_COOKIE_SECURE=true` (atau `X-Forwarded-Proto: https`) di produksi.
- [ ] Update OS, Python deps, Node deps, dan Ollama secara berkala.
- [ ] Batasi akses SSH (kunci, bukan password) dan gunakan firewall bila sesuai.
- [ ] Pantau log (`/api/logs`, `~/.pm2/logs`) untuk aktivitas mencurigakan.
- [ ] Rate limit login bawaan aktif (8 percobaan / 5 menit, blokir 10 menit). Opsional: tambah fail2ban.
- [ ] Tinjau hasil agen sebelum mengeksekusi tindakan nyata.

---

## 10. Contoh header keamanan di nginx

Aplikasi sudah mengirim `X-Content-Type-Options`, `X-Frame-Options: DENY`,
`Referrer-Policy`, `Permissions-Policy`, dan **Content-Security-Policy**. Cukup tambahkan
HSTS di proxy (jangan menambah CSP kedua agar tidak saling membatasi):

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

Rate limit login sudah bawaan di aplikasi (per-IP dan per-username). Fail2ban opsional
sebagai lapisan tambahan di level proxy.

---

## 11. Cookie `secure`

Secara default cookie otomatis `Secure` bila header `X-Forwarded-Proto: https` terdeteksi
(nginx/Cloudflare sudah meneruskannya). Untuk memaksa selalu aman di belakang proxy,
set `ZAVRO_COOKIE_SECURE=true` di `.env` lalu `pm2 restart zavro-backend`. Pastikan akses
selalu via HTTPS agar sesi tidak hilang.

Middleware juga memvalidasi header `Origin` pada metode POST/PUT/PATCH/DELETE dan
handshake WebSocket, sehingga request lintas-situs ditolak (403 / close 4403).

---

## 12. Respons insiden

1. Nonaktifkan akses: `pm2 stop zavro-backend` atau putus proxy.
2. Ganti password admin dan **ganti API key provider** di sisi penyedia.
3. Ganti/ hapus `data/secret.key` untuk membatalkan semua sesi:
   ```bash
   pm2 stop zavro-backend
   rm data/secret.key
   pm2 start zavro-backend   # kunci baru dibuat, semua sesi tidak valid
   ```
4. Periksa `activity_logs`, `task_events`, dan log pm2 untuk aktivitas mencurigakan.
5. Pulihkan dari backup bersih bila integritas data diragukan.
6. Jika kredensial bocor, rotasi juga kredensial lain yang mungkin terekspos.

---

## 13. Kontrol keamanan v0.2.0

- Login dibatasi 8 percobaan / 5 menit per IP dan per username; blokir 10 menit (HTTP 429).
- Cookie `Secure` otomatis di HTTPS; `HttpOnly`, `SameSite=Lax`.
- Validasi `Origin` untuk request pengubah data dan WebSocket.
- Header CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.
- Password minimal 8 karakter; hashing scrypt dengan salt.
- Approval gate kini juga berlaku untuk **subtask hasil delegasi** dan dapat dikontrol
  lewat setting `require_approval_destructive`.
- Backup **tidak lagi menyertakan** `secret.key`/`initial_admin.txt`; retensi backup terjaga.
- Retensi log/event/pesan/memori otomatis; migrasi skema idempoten saat startup.

### Keterbatasan yang diketahui

- Hanya satu peran admin; belum ada multi-user/RBAC.
- `api_key` provider tersimpan plaintext (tanpa enkripsi at-rest).
- Approval gate berbasis pola kata kunci; bisa false positive/negative.
- Tidak ada isolasi sandbox untuk eksekusi perintah (aplikasi tidak mengeksekusi shell
  secara langsung).
- Belum ada tool web/RAG/eksekusi kode dan belum ada scheduling/multi-tenant.

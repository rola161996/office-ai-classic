# Panduan Instalasi

Dokumen ini menjelaskan cara memasang, menjalankan, memperbarui, dan menghapus
Zavro AI Office di Linux (contoh: Debian 13). Instalasi bersifat **project-local**
dan **user-local** (tidak mengganggu layanan lain di server).

---

## 1. Prasyarat

| Kebutuhan | Versi disarankan | Cek |
| --- | --- | --- |
| Python | 3.11+ | `python3 --version` |
| Node.js | 18+ | `node --version` |
| npm | 9+ | `npm --version` |
| Ollama | terbaru | `ollama --version` |
| RAM | >= 8 GB (16 GB nyaman) | `free -h` |
| Disk | >= 10 GB bebas | `df -h` |

Opsional: `pm2` untuk manajemen proses, `nginx` untuk reverse proxy/HTTPS.

---

## 2. Menyiapkan Ollama (user-local, tanpa sudo)

Jika Ollama belum ada, pasang ke direktori pengguna agar tidak mengubah sistem:

```bash
mkdir -p ~/.local/opt/ollama ~/.local/share/ollama/models ~/.local/bin
# unduh binari Ollama sesuai arsitektur, mis. dari https://ollama.com/download
# lalu letakkan di ~/.local/opt/ollama/ollama dan buat symlink:
ln -sf ~/.local/opt/ollama/ollama ~/.local/bin/ollama
```

Jalankan Ollama dengan pembatas yang cocok untuk server kecil:

```bash
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_MODELS="$HOME/.local/share/ollama/models"
export OLLAMA_NUM_PARALLEL=1
export OLLAMA_MAX_LOADED_MODELS=1
export OLLAMA_KEEP_ALIVE=10m
~/.local/opt/ollama/bin/ollama serve
```

Repositori ini menyediakan launcher `scripts/run-ollama.sh` yang mengatur variabel di
atas. Contoh menjalankannya via pm2:

```bash
pm2 start ~/zavro-office/scripts/run-ollama.sh --name zavro-ollama --interpreter bash
pm2 save
```

Unduh model:

```bash
ollama pull qwen2.5:3b-instruct   # kualitas lebih baik, lebih lambat
ollama pull qwen2.5:1.5b          # fallback ringan
```

Verifikasi:

```bash
curl -s http://127.0.0.1:11434/api/tags | head
```

> Catatan CPU tanpa AVX: inferensi tetap berjalan tetapi lebih lambat. Gunakan
> `NUM_PARALLEL=1` dan `num_thread=4` (sudah default di aplikasi).

---

## 3. Backend

```bash
cd ~/zavro-office/backend
python3 -m venv .venv
. .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt        # versi ter-pin
# atau untuk reproduksi penuh: pip install -r requirements.lock
```

Konfigurasi opsional melalui `.env` di **root proyek** (semua variabel berprefiks
`ZAVRO_`). Contoh `.env.example`:

```ini
ZAVRO_HOST=127.0.0.1
ZAVRO_PORT=8787
ZAVRO_OLLAMA_BASE_URL=http://127.0.0.1:11434
ZAVRO_OLLAMA_NUM_THREAD=4
ZAVRO_OLLAMA_NUM_CTX=4096
ZAVRO_DEFAULT_MODEL=qwen2.5:3b-instruct
ZAVRO_FREE_MODE=true
ZAVRO_MAX_WORKERS=1
ZAVRO_TASK_TIMEOUT=900
ZAVRO_MAX_TOKENS=700
ZAVRO_TEMPERATURE=0.4
ZAVRO_SESSION_HOURS=24
# ZAVRO_ADMIN_PASSWORD=...      # opsional; jika kosong dibuat otomatis
# ZAVRO_SECRET_KEY=...          # opsional; jika kosong dibuat di data/secret.key
```

Pada startup pertama, database dibuat di `data/zavro.db`, admin dibuat, dan kredensial
ditulis ke `data/initial_admin.txt` (chmod 600).

Jalankan manual (untuk uji):

```bash
cd ~/zavro-office
bash scripts/run-backend.sh
```

Jalankan permanen via pm2:

```bash
pm2 start ~/zavro-office/scripts/run-backend.sh --name zavro-backend --interpreter bash
pm2 save
pm2 startup            # ikuti instruksi sekali saja agar hidup setelah reboot
curl -s http://127.0.0.1:8787/api/health
```

---

## 4. Frontend

```bash
cd ~/zavro-office/frontend
npm install
npm run build          # menghasilkan frontend/dist
```

Backend otomatis menyajikan `frontend/dist` pada path `/` saat start. Setelah build
pertama, **restart backend** agar mount statis aktif:

```bash
pm2 restart zavro-backend
```

Mode pengembangan (opsional):

```bash
# terminal 1: backend
bash scripts/run-backend.sh
# terminal 2: vite dev server (proxy /api dan /ws ke 8787)
cd frontend && npm run dev
```

---

## 5. Akses pertama

1. Buka `http://127.0.0.1:8787`.
2. Login dengan kredensial di `data/initial_admin.txt`:
   ```bash
   cat ~/zavro-office/data/initial_admin.txt
   ```
3. Segera ganti password di **Pengaturan → Keamanan**.
4. Periksa **AI Config**: provider Ollama aktif, model terpasang, FREE MODE aktif.
5. Buat tugas uji dari **Tasks → + Tugas Baru**.

---

## 6. Deployment produksi

### 6a. Cloudflare Tunnel + nginx (dipakai saat ini: `office.zavrocorp.my.id`)

Jalur: `Browser → TLS Cloudflare edge → Cloudflare Tunnel → nginx :80 → 127.0.0.1:8787`.
Tidak perlu membuka port 8787 ke internet dan tidak perlu sertifikat Let's Encrypt
(TLS disediakan Cloudflare, SAN `*.zavrocorp.my.id`).

1. Pasang vhost nginx (aditif, tidak mengubah situs lain):
   ```bash
   sudo install -m 0644 deploy/nginx-office.zavrocorp.my.id.conf \
     /etc/nginx/sites-available/office.zavrocorp.my.id
   sudo ln -sfn /etc/nginx/sites-available/office.zavrocorp.my.id \
     /etc/nginx/sites-enabled/office.zavrocorp.my.id
   sudo nginx -t && sudo systemctl reload nginx
   curl -s -H "Host: office.zavrocorp.my.id" http://127.0.0.1/api/health
   ```
2. Tambahkan ingress ke `/etc/cloudflared/config.yml` **sebelum** catch-all
   (`- service: http_status:404`), lihat `deploy/cloudflared-ingress-snippet.yml`:
   ```yaml
     - hostname: office.zavrocorp.my.id
       service: http://localhost:80
   ```
3. Validasi dan restart tunnel (backup dulu; restart memutus situs lain di tunnel yang
   sama selama beberapa detik):
   ```bash
   sudo cp -a /etc/cloudflared/config.yml /etc/cloudflared/config.yml.bak-$(date +%F-%H%M%S)
   sudo cloudflared tunnel ingress validate
   sudo systemctl restart cloudflared
   ```
4. Buat DNS CNAME (tunnel `8c061948… = n8n-tunnel`, akun zavrocorp). Origin cert akun
   ini ada di `cert.pem.zavrocorp.bak`, **bukan** `cert.pem` default:
   ```bash
   sudo TUNNEL_ORIGIN_CERT=/root/.cloudflared/cert.pem.zavrocorp.bak \
     cloudflared tunnel route dns 8c061948-8386-4599-a7a1-1556e710414f office.zavrocorp.my.id
   ```
5. Verifikasi (bila resolver server memakai Tailscale MagicDNS, gunakan resolver
   publik):
   ```bash
   dig @1.1.1.1 +short office.zavrocorp.my.id
   curl -s https://office.zavrocorp.my.id/api/health
   ```
   Cek WebSocket: koneksi harus `101 Switching Protocols` pada `/ws`.

### 6b. Alternatif: nginx + Let's Encrypt (A record langsung)

Aplikasi hanya mendengarkan `127.0.0.1:8787`. Untuk akses dari luar dengan sertifikat
Let's Encrypt (DNS A/AAAA langsung ke IP server, "DNS only" di Cloudflare), gunakan nginx
(atau Caddy). **Contoh** konfigurasi (sesuaikan domain & path sertifikat;
jangan langsung menimpa konfigurasi nginx yang ada tanpa backup):

```nginx
server {
    listen 443 ssl http2;
    server_name office.example.com;

    ssl_certificate     /etc/letsencrypt/live/office.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/office.example.com/privkey.pem;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}

server {
    listen 80;
    server_name office.example.com;
    return 301 https://$host$request_uri;
}
```

Langkah aman:

```bash
sudo cp /etc/nginx/sites-available/<situs-anda> /root/backup-nginx-$(date +%F).conf   # backup
sudo nginx -t && sudo systemctl reload nginx
```

> Jangan mengubah tunnel/cloudflared yang sudah ada tanpa persetujuan. Jika memakai
> Cloudflare Tunnel, arahkan hostname ke `http://127.0.0.1:8787` melalui konfigurasi
> tunnel terpisah.

---

## 7. Pembaruan (upgrade)

```bash
cd ~/zavro-office
# (opsional) backup dulu dari UI: Pengaturan → Unduh Backup
git pull            # jika memakai git
cd backend && . .venv/bin/activate && pip install -r requirements.txt && cd ..
cd frontend && npm install && npm run build && cd ..
pm2 restart zavro-backend
```

Migrasi skema bersifat aditif dan dijalankan otomatis saat startup (mis. kolom
`next_attempt_at`). Tetap lakukan backup sebelum upgrade besar.

Jalankan pemeriksaan cepat setelah upgrade:

```bash
bash scripts/check.sh                       # compile + pytest + typecheck + build
curl -s http://127.0.0.1:8787/api/health/ready
cd backend && .venv/bin/python ../scripts/smoke_test.py
```

### Operasional rutin

- Retensi data otomatis (dapat diubah di Pengaturan): `retention_logs`,
  `retention_messages`, `retention_events`, `retention_memory_per_agent`, `backup_keep`.
- Rotasi log pm2: pasang contoh `deploy/logrotate-zavro` ke `/etc/logrotate.d/`:
  ```bash
  sudo cp deploy/logrotate-zavro /etc/logrotate.d/zavro
  sudo logrotate -d /etc/logrotate.d/zavro   # uji
  ```
- Health/readiness untuk monitoring: `/api/health` dan `/api/health/ready`
  (200 sehat, 503 bila DB/Ollama bermasalah); metrik ringkas di `/api/metrics`.
- Di HTTPS, cookie otomatis `Secure`; paksa dengan `ZAVRO_COOKIE_SECURE=true` bila perlu.

---

## 8. Uninstall

```bash
pm2 delete zavro-backend zavro-ollama
pm2 save
# hapus proyek (berisi data sensitif)
rm -rf ~/zavro-office
# opsional: hapus model & binari Ollama user-local
rm -rf ~/.local/share/ollama/models ~/.local/opt/ollama
```

Jika memakai vhost nginx khusus, hapus/disable lalu `sudo nginx -t && sudo systemctl reload nginx`.

---

## 9. Pemulihan (restore) dari backup

1. Hentikan backend: `pm2 stop zavro-backend`.
2. Ekstrak arsip backup:
   ```bash
   cd ~/zavro-office
   unzip -o /path/zavro-backup-XXXX.zip -d /tmp/zavro-restore
   ```
3. Ganti data:
   ```bash
   cp /tmp/zavro-restore/zavro.db data/zavro.db
   rm -f data/zavro.db-wal data/zavro.db-shm
   cp -a /tmp/zavro-restore/workspace/. data/workspace/ 2>/dev/null || true
   ```
   Backup baru **tidak** memuat `secret.key`/`initial_admin.txt`. `secret.key` lama
   tetap dipertahankan sehingga sesi yang ada masih valid; untuk membatalkan semua sesi,
   hapus `data/secret.key` sebelum start.
4. Jalankan lagi: `pm2 start zavro-backend` lalu cek `/api/health/ready`.

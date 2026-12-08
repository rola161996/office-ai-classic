# Konfigurasi Agen

Setiap "karyawan" adalah agen AI nyata dengan identitas, keahlian utama, memori, dan
model yang dapat diatur. Semua karyawan **multifungsi**; departemen hanyalah keahlian
utama, bukan batasan kaku.

---

## 1. Struktur data agen

Field penting pada tabel `agents`:

| Field | Arti |
| --- | --- |
| `name` | Nama tampilan |
| `slug` | ID unik (dipakai untuk `assign_to` dan delegasi) |
| `department_id` | Departemen/keahlian utama |
| `job_title` | Jabatan |
| `avatar` | Emoji yang tampil di kantor |
| `personality` | Gaya kerja/kepribadian (masuk prompt) |
| `system_prompt` | Peran & aturan utama (paling berpengaruh) |
| `capabilities` | Daftar keahlian dipisah koma (dipakai CEO & fallback) |
| `provider_id` | Provider AI (null = default) |
| `model` | Model khusus agen (null = default global) |
| `memory_config` | JSON, mis. `{"window":12,"notes":true}` |
| `status` | `idle/thinking/working/meeting/completed/error/inactive` |
| `is_active` | 1 aktif, 0 nonaktif (tidak dipakai orchestrator) |

---

## 2. Roster bawaan

| Slug | Nama | Departemen | Jabatan | Keahlian utama |
| --- | --- | --- | --- | --- |
| `ceo` | Rangga | Executive | CEO / Orchestrator | planning, delegation, review, decision-making |
| `research` | Alya | Research | Research Analyst | riset, ringkasan, fact-check, laporan |
| `developer` | Bagas | Development | Software Engineer | coding, debugging, arsitektur, devops |
| `creative` | Citra | Creative | Creative Director | ide, desain, copywriting, branding |
| `marketing` | Dewi | Marketing | Marketing Strategist | strategi, konten, SEO, social media |
| `analyst` | Eko | Data | Data Analyst | analisis data, statistik, SQL, visualisasi |
| `secretary` | Fina | Secretarial | Executive Secretary | dokumentasi, ringkasan, organisasi tugas |
| `qa` | Galih | Quality | QA Engineer | pengujian, review, validasi, bug report |

Semua agen boleh mengerjakan lintas departemen; keahlian utama memengaruhi pemilihan
saat delegasi dan nada prompt.

---

## 3. Cara CEO memilih karyawan

Saat tugas root dikirim ke CEO:

1. CEO menerima **daftar karyawan** (slug, nama, departemen, jabatan, `capabilities`,
   `active_tasks`) dan diminta membalas **JSON** berisi maksimal 5 subtask.
2. Bila JSON valid → subtask dibuat sesuai `agent` yang dipilih.
3. Bila JSON tidak valid/kosong (sering pada model kecil) → **fallback heuristik**
   mencocokkan kata kunci tugas dengan `capabilities` dan memilih agen paling relevan
   dan paling sedikit beban.
4. Bila tetap tidak ada → CEO mengerjakan sendiri.

Karena itu:

- Tulis `capabilities` dengan kata kunci yang mungkin muncul di tugas
  (mis. `research, riset, fact-check, summarization`).
- Jaga `capabilities` tetap relevan; terlalu banyak kata kunci membuat pemilihan kabur.
- `active_tasks` membantu menghindari menumpuk pekerjaan pada satu agen.

---

## 4. Menambah/mengubah karyawan

### Lewat UI

**Employees → + Karyawan**: isi nama, slug, departemen, jabatan, avatar, kapabilitas,
kepribadian, system prompt, provider/model.

### Lewat API

```bash
curl -b cookies.txt -X POST http://127.0.0.1:8787/api/agents \
  -H 'Content-Type: application/json' -d '{
  "name":"Sari","slug":"pr-specialist","department_id":5,
  "job_title":"PR Specialist","avatar":"📰",
  "personality":"Ramah, cepat, dan terstruktur.",
  "capabilities":"public-relations, media-relations, copywriting, communication, research",
  "system_prompt":"Anda spesialis PR. Susun rilis pers ringkas, poin bicara, dan daftar media. Jangan mengarang fakta.",
  "memory_config":"{\"window\":12,\"notes\":true}",
  "is_active":1
}'
```

Mengubah: `PUT /api/agents/{id}` (parsial).
Menonaktifkan: `POST /api/agents/{id}/toggle`.

> `slug` tidak dapat diubah lewat API update; buat agen baru bila perlu.

---

## 5. Menulis system prompt yang efektif

Untuk model kecil (1.5B–3B), prompt harus sangat jelas dan output dibatasi.

Pola yang disarankan:

```
Anda adalah <peran> di <perusahaan>.
Keahlian utama: <...>. Anda juga boleh membantu lintas departemen.
Tugas: <apa yang harus dihasilkan>.
Format keluaran: <daftar/bullet/tabel/JSON>.
Aturan:
- Ringkas, maksimal <N> poin.
- Jangan mengarang fakta; tandai asumsi.
- Jika data kurang, sebutkan keterbatasan.
```

Tips:

- Nyatakan **format akhir** secara eksplisit (bullet, tabel, JSON).
- Batasi panjang (mis. "maksimal 5 poin", "<=200 kata") untuk menghemat waktu CPU.
- Untuk pekerjaan teknis, minta langkah + perintah yang aman.
- Untuk QA, minta format: apa diperiksa, temuan, tingkat keparahan, rekomendasi.
- Hindari instruksi bertentangan; model kecil mudah bingung.

---

## 6. Memori agen

- Setiap hasil tugas disimpan ke `agent_memory` (`key='result'`, potongan ±1200 karakter).
- Saat membangun prompt, orchestrator menyertakan memori relevan (sesuai
  `memory_config`, mis. jumlah item `window`).
- Memori membantu konsistensi antar tugas, tetapi dapat membawa konteks usang.
  Bersihkan baris `agent_memory` tertentu bila perlu.

```sql
-- contoh (via python sqlite3 karena CLI sqlite3 mungkin tidak terpasang)
DELETE FROM agent_memory WHERE agent_id = 4;
```

---

## 7. Model per agen & fallback

- `agents.model` kosong → memakai `settings.default_model`.
- `agents.provider_id` kosong → provider default (Ollama).
- Jika panggilan ke model utama gagal (provider Ollama), orchestrator mencoba
  `settings.fallback_model` sekali.
- Saran: CEO & penulis memakai model 3B; tugas ringan/fallback memakai 1.5B.

Atur default di **AI Config → Runtime**; atur per agen di **Employees → profil**.

---

## 8. Approval & keamanan perilaku

- Kata kunci berisiko (hapus, delete, deploy, publish, transfer, bayar, sudo, dll.)
  memicu tugas berstatus menunggu persetujuan.
- Agen tidak boleh diminta melakukan tindakan destruktif tanpa persetujuan manusia.
- Tetap tinjau hasil sebelum mengeksekusi perintah yang dihasilkan agen; model dapat
  berhalusinasi.

---

## 9. Menguji agen

1. **Tugas langsung**: buat tugas yang di-assign ke satu agen (`assign_to`).
2. **Delegasi**: kirim tugas ke `ceo` dan periksa subtask yang terbentuk.
3. **Kualitas**: cek `result`, `artifact_path`, dan event `completed`.
4. **Kegagalan**: uji dengan model tidak ada untuk memastikan pesan error jelas.
5. **Beban**: pantau `active_tasks` dan statistik token di AI Config.

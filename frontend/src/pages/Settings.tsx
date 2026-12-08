import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Settings() {
  const pushNotif = useStore((s) => s.pushNotif);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [resources, setResources] = useState<any>(null);
  const [pwd, setPwd] = useState({ old: "", new: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);

  const load = () => {
    api.settings().then(setSettings).catch(() => {});
    api.resources().then(setResources).catch(() => {});
  };
  useEffect(() => {
    load();
    const t = setInterval(() => api.resources().then(setResources).catch(() => {}), 6000);
    return () => clearInterval(t);
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      await api.updateSettings({
        company_name: settings["company_name"] || "Zavro AI Office",
        max_workers: Number(settings["max_workers"] || 2),
        temperature: Number(settings["temperature"] || 0.4),
        max_tokens: Number(settings["max_tokens"] || 700),
        task_timeout: Number(settings["task_timeout"] || 600),
        default_model: settings["default_model"] || "",
        fallback_model: settings["fallback_model"] || "",
      });
      pushNotif("success", "Pengaturan disimpan.");
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const changePwd = async () => {
    if (pwd.new.length < 8) return alert("Password baru minimal 8 karakter.");
    if (pwd.new !== pwd.confirm) return alert("Konfirmasi password tidak cocok.");
    try {
      await api.changePassword(pwd.old, pwd.new);
      setPwd({ old: "", new: "", confirm: "" });
      pushNotif("success", "Password diganti.");
    } catch (e: any) {
      alert(e.message);
    }
  };

  const downloadBackup = async () => {
    setBackupBusy(true);
    try {
      const { blob, filename } = await api.downloadBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushNotif("success", "Backup diunduh.");
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBackupBusy(false);
    }
  };

  const setS = (k: string, v: string) => setSettings({ ...settings, [k]: v });
  const freeMode = settings["free_mode"] !== "false";
  const memPct = resources ? Math.round((resources.memory.used_mb / resources.memory.total_mb) * 100) : 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">Pengaturan</h1>
        <p className="text-xs text-slate-500">Konfigurasi sistem, keamanan, resource, dan backup.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-bold text-white">Sistem</h3>
          <div className="space-y-3">
            <div>
              <label className="label">Nama Perusahaan</label>
              <input className="input" value={settings["company_name"] || ""} onChange={(e) => setS("company_name", e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Worker concurrency</label>
                <input className="input" type="number" min={1} max={8} value={settings["max_workers"] || "2"} onChange={(e) => setS("max_workers", e.target.value)} />
              </div>
              <div>
                <label className="label">Timeout tugas (s)</label>
                <input className="input" type="number" min={30} max={3600} value={settings["task_timeout"] || "600"} onChange={(e) => setS("task_timeout", e.target.value)} />
              </div>
              <div>
                <label className="label">Temperature</label>
                <input className="input" type="number" step="0.1" value={settings["temperature"] || "0.4"} onChange={(e) => setS("temperature", e.target.value)} />
              </div>
              <div>
                <label className="label">Max tokens</label>
                <input className="input" type="number" value={settings["max_tokens"] || "700"} onChange={(e) => setS("max_tokens", e.target.value)} />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-edge bg-ink/40 p-2 text-xs">
              <span className={freeMode ? "text-emerald-300" : "text-rose-300"}>
                {freeMode ? "FREE MODE aktif" : "FREE MODE nonaktif"}
              </span>
              <a href="#/ai" className="text-amber-300 hover:underline">
                Kelola di AI Config →
              </a>
            </div>
            <button className="btn-primary" onClick={save} disabled={busy}>
              {busy ? "Menyimpan..." : "Simpan Pengaturan"}
            </button>
          </div>
        </div>

        <div className="card p-4">
          <h3 className="mb-3 text-sm font-bold text-white">Keamanan</h3>
          <div className="space-y-3">
            <div>
              <label className="label">Password lama</label>
              <input className="input" type="password" value={pwd.old} onChange={(e) => setPwd({ ...pwd, old: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Password baru</label>
                <input className="input" type="password" value={pwd.new} onChange={(e) => setPwd({ ...pwd, new: e.target.value })} />
              </div>
              <div>
                <label className="label">Konfirmasi</label>
                <input className="input" type="password" value={pwd.confirm} onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })} />
              </div>
            </div>
            <button className="btn" onClick={changePwd}>
              Ganti Password
            </button>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-500">
              <li>API admin dilindungi sesi HttpOnly + HMAC; jangan bagikan cookie.</li>
              <li>App bind ke 127.0.0.1; akses publik lewat nginx + HTTPS.</li>
              <li>Tindakan destruktif/publikasi/transaksi wajib persetujuan manusia.</li>
              <li>Kredensial provider disimpan di database server, tidak dikirim ke frontend.</li>
            </ul>
          </div>
        </div>

        <div className="card p-4">
          <h3 className="mb-3 text-sm font-bold text-white">Resource Server</h3>
          {resources ? (
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between text-slate-400">
                  <span>RAM</span>
                  <span>
                    {resources.memory.used_mb} / {resources.memory.total_mb} MB
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded bg-ink">
                  <div className="h-full bg-sky-400" style={{ width: `${memPct}%` }} />
                </div>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Load 1m / 5m / 15m</span>
                <span>
                  {resources.load["1m"]} / {resources.load["5m"]} / {resources.load["15m"]}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>CPU core</span>
                <span>{resources.cpu_count}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Disk bebas</span>
                <span>{resources.disk.free_gb} GB</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Ukuran DB</span>
                <span>{resources.db_size_mb} MB</span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">Memuat...</div>
          )}
        </div>

        <div className="card p-4">
          <h3 className="mb-3 text-sm font-bold text-white">Backup</h3>
          <p className="mb-3 text-[11px] text-slate-500">
            Unduh arsip berisi database dan artefak workspace. File rahasia (secret.key, initial_admin.txt) TIDAK disertakan.
            Backup lama otomatis dipangkas sesuai setting backup_keep (default 10).
          </p>
          <button className="btn-primary" onClick={downloadBackup} disabled={backupBusy}>
            {backupBusy ? "Membuat backup..." : "⬇ Unduh Backup (.zip)"}
          </button>
          <p className="mt-3 text-[11px] text-slate-500">
            Pemulihan (restore) dilakukan manual: hentikan layanan, ganti <span className="text-slate-400">data/zavro.db</span> dan
            <span className="text-slate-400"> data/workspace</span> dari arsip, lalu jalankan ulang. Panduan ada di TROUBLESHOOTING.md.
          </p>
        </div>
      </div>
    </div>
  );
}

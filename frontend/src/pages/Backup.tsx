import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Backup() {
  const pushNotif = useStore((s) => s.pushNotif);
  const [history, setHistory] = useState<any[]>([]);
  const [schedules, setSchedules] = useState<Record<string, string>>({});
  const [newSchedule, setNewSchedule] = useState("daily");
  const [loading, setLoading] = useState(false);
  const [restoreFile, setRestoreFile] = useState("");

  const load = async () => {
    try {
      const [h, s] = await Promise.all([api.backupHistory(), api.settings()]);
      setHistory(Array.isArray(h?.items) ? h.items : []);
      setSchedules(s);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    load();
  }, []);

  const runBackup = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/backup", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error("Backup gagal");
      const disposition = res.headers.get("content-disposition") || "";
      const match = /filename="?([^";]+)"?/.exec(disposition);
      const filename = match?.[1] || "zavro-backup.zip";
      await load();
      pushNotif("success", "Backup berhasil dibuat.");
      // Auto-download
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e.message || "Gagal membuat backup.");
    } finally {
      setLoading(false);
    }
  };

  const verifyBackup = async (filename: string) => {
    try {
      const r = await api.verifyBackup(filename);
      if (r.valid) {
        pushNotif("success", `Backup valid: ${r.files.join(", ")}`);
      } else {
        pushNotif("error", `Backup tidak valid: ${r.error}`);
      }
    } catch (e: any) {
      alert(e.message);
    }
  };

  const doRestore = async (filename: string) => {
    if (!window.confirm(`Restore dari backup '${filename}' akan menimpa database saat ini. Lanjutkan?`)) return;
    try {
      await api.restoreBackup(filename, true);
      await load();
      pushNotif("success", "Restore berhasil. Silakan login ulang.");
    } catch (e: any) {
      alert(e.message || "Gagal restore.");
    }
  };

  const changeSchedule = async () => {
    try {
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", credentials: "include" },
        body: JSON.stringify({ values: { backup_schedule: newSchedule } }),
      });
      await load();
      pushNotif("success", `Jadwal backup diubah ke ${newSchedule}.`);
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">Backup &amp; Restore</h1>
        <p className="text-xs text-slate-500">
          Cadangkan database dan workspace, verifikasi integritas, dan pulihkan dari backup.
        </p>
      </div>

      {/* Backup action */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Buat Backup</h3>
            <p className="text-[10px] text-slate-500">
              Buat snapshot konsisten database dan workspace secara manual.
            </p>
          </div>
          <button className="btn-primary" onClick={runBackup} disabled={loading}>
            {loading ? "Memproses..." : "💾 Buat Backup Sekarang"}
          </button>
        </div>
      </div>

      {/* Schedule */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Jadwal Backup Otomatis</h3>
        <div className="flex items-center gap-3">
          <select
            className="input"
            value={newSchedule}
            onChange={(e) => setNewSchedule(e.target.value)}
          >
            <option value="daily">Harian</option>
            <option value="weekly">Mingguan</option>
            <option value="manual">Manual (nonaktifkan otomatis)</option>
          </select>
          <button className="btn btn-sm" onClick={changeSchedule}>
            Simpan Jadwal
          </button>
          <span className="text-xs text-slate-500">
            Backup otomatis berjalan selama pemeliharaan (setiap 6 jam).
          </span>
        </div>
      </div>

      {/* History */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Riwayat Backup</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">File</th>
                <th className="py-1">Ukuran</th>
                <th className="py-1">Status</th>
                <th className="py-1">Dipicu</th>
                <th className="py-1">Waktu</th>
                <th className="py-1">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h: any) => (
                <tr key={h.filename} className="table-row">
                  <td className="py-1 text-xs text-slate-300 truncate max-w-[200px]">
                    {h.filename}
                  </td>
                  <td className="py-1 text-xs text-slate-400">
                    {(h.size_bytes / 1e6).toFixed(1)} MB
                  </td>
                  <td className="py-1 text-xs text-center">
                    <span className={`chip ${h.status === "success" ? "text-emerald-300" : "text-rose-300"}`}>
                      {h.status}
                    </span>
                  </td>
                  <td className="py-1 text-xs text-slate-400">{h.triggered_by ?? "-"}</td>
                  <td className="py-1 text-xs text-slate-400">{h.created_at}</td>
                  <td className="py-1 text-xs">
                    <button
                      className="btn btn-sm"
                      onClick={() => verifyBackup(h.filename)}
                    >
                      Verifikasi
                    </button>
                      {h.status === "success" && (
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          setRestoreFile(h.filename);
                        }}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-3 text-center text-xs text-slate-500">
                    Belum ada riwayat backup.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Restore confirm */}
      {restoreFile && (
        <div className="card p-4 border-rose-500/40 bg-rose-500/10">
          <h3 className="text-sm font-bold text-white">Konfirmasi Restore</h3>
          <p className="text-xs text-slate-500 mb-3">
            Restore dari <strong>{restoreFile}</strong> akan menimpa database saat ini.
            Tindakan ini tidak dapat diurungkan.
          </p>
          <div className="flex gap-2">
            <button
              className="btn btn-danger"
              onClick={() => {
                doRestore(restoreFile);
                setRestoreFile("");
              }}
            >
              Ya, Restore Sekarang
            </button>
            <button className="btn" onClick={() => setRestoreFile("")}>
              Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
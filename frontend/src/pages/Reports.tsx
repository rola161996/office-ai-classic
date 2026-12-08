import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

const REPORTS: { value: string; label: string }[] = [
  { value: "tasks", label: "Tugas" },
  { value: "agents", label: "Agen" },
  { value: "users", label: "Pengguna" },
  { value: "audit_logs", label: "Log Audit" },
  { value: "ai_usage", label: "Penggunaan AI" },
  { value: "activity_logs", label: "Log Aktivitas" },
  { value: "task_events", label: "Event Tugas" },
  { value: "messages", label: "Pesan" },
  { value: "task_comments", label: "Komentar Tugas" },
  { value: "task_artifacts", label: "Artefak Tugas" },
  { value: "task_assignments", label: "Assignment Tugas" },
  { value: "notifications", label: "Notifikasi" },
  { value: "providers", label: "Provider" },
  { value: "models", label: "Model" },
  { value: "departments", label: "Departemen" },
];

export default function Reports() {
  const pushNotif = useStore((s) => s.pushNotif);
  const [report, setReport] = useState("tasks");
  const [format, setFormat] = useState("csv");
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  const exportReport = async () => {
    setDownloading(true);
    try {
      const { blob, filename } = await api.exportReports(report, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushNotif("success", `Laporan ${report} berhasil diekspor (${format}).`);
    } catch (e: any) {
      setError(e.message || "Gagal mengekspor laporan.");
      alert(e.message || "Gagal mengekspor laporan.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">Export Reports</h1>
        <p className="text-xs text-slate-500">
          Ekspor data laporan dalam format CSV atau JSON.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Export Form */}
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Ekspor Laporan</h3>
            <p className="text-[10px] text-slate-500">
              Pilih tipe laporan dan format keluaran, lalu unduh berkas.
            </p>
          </div>
          <button
            className="btn-primary btn-sm"
            onClick={exportReport}
            disabled={downloading}
          >
            {downloading ? "Mengunduh…" : "⬇️ Unduh Laporan"}
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label">Tipe Laporan</label>
            <select
              className="input"
              value={report}
              onChange={(e) => setReport(e.target.value)}
            >
              {REPORTS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Format</label>
            <select
              className="input"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </div>
          <div className="flex items-end">
            <span className="text-xs text-slate-500">
              Berkas akan diunduh otomatis.
            </span>
          </div>
        </div>
      </div>

      {/* Report Descriptions */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Daftar Laporan Tersedia</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">Tipe</th>
                <th className="py-1">Label</th>
                <th className="py-1">Deskripsi</th>
              </tr>
            </thead>
            <tbody>
              {REPORTS.map((r) => (
                <tr key={r.value} className="table-row">
                  <td className="py-1 text-xs text-slate-400">{r.value}</td>
                  <td className="py-1 text-xs text-slate-200">{r.label}</td>
                  <td className="py-1 text-xs text-slate-500">
                    Diekspor dari tabel database {r.value}.
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
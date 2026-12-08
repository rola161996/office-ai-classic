import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

const CARD = [
  ["Karyawan", "agents.total", "👥", "text-sky-300"],
  ["Aktif", "agents.active", "🟢", "text-emerald-300"],
  ["Idle", "agents.idle", "☕", "text-slate-300"],
  ["Beban Kerja", "tasks.workload", "📥", "text-amber-300"],
  ["Selesai", "tasks.completed", "✅", "text-emerald-300"],
  ["Gagal", "tasks.failed", "⚠️", "text-rose-300"],
] as const;

function get(obj: any, path: string) {
  return path.split(".").reduce((o, k) => (o ? o[k] : undefined), obj);
}

export default function Overview() {
  const [ov, setOv] = useState<any>(null);
  const [res, setRes] = useState<any>(null);
  const revision = useStore((s) => s.revision);

  const load = () => {
    api.overview().then(setOv).catch(() => {});
    api.resources().then(setRes).catch(() => {});
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [revision]);

  const memPct = res ? Math.round((res.memory.used_mb / res.memory.total_mb) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-white">Overview</h1>
          <p className="text-xs text-slate-500">Ringkasan operasional perusahaan AI.</p>
        </div>
        {ov && (
          <span className={`chip ${ov.free_mode ? "text-emerald-300" : "text-rose-300"}`}>
            {ov.free_mode ? "🟢 FREE MODE" : "🔴 PAID MODE"} · worker {ov.max_workers}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {CARD.map(([label, path, icon, color]) => (
          <div key={label} className="card p-3">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wide text-slate-500">
              {label}
              <span>{icon}</span>
            </div>
            <div className={`mt-1 text-2xl font-bold ${color}`}>{ov ? get(ov, path) ?? 0 : "-"}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <h3 className="mb-2 text-sm font-bold text-white">Tugas Terbaru</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-1">#</th>
                  <th>Judul</th>
                  <th>Agen</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(ov?.recent_tasks || []).map((t: any) => (
                  <tr key={t.id} className="table-row">
                    <td className="py-1.5 text-slate-500">{t.id}</td>
                    <td className="max-w-[260px] truncate text-slate-200">{t.title}</td>
                    <td className="text-slate-400">
                      {t.agent_avatar} {t.agent_name || "-"}
                    </td>
                    <td>
                      <span className="chip">{t.status}</span>
                    </td>
                  </tr>
                ))}
                {(ov?.recent_tasks || []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-3 text-sm text-slate-500">
                      Belum ada tugas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card p-4">
          <h3 className="mb-2 text-sm font-bold text-white">Resource Server</h3>
          {res ? (
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between text-slate-400">
                  <span>RAM</span>
                  <span>
                    {res.memory.used_mb} / {res.memory.total_mb} MB
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded bg-ink">
                  <div className="h-full bg-sky-400" style={{ width: `${memPct}%` }} />
                </div>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Load 1m / 5m</span>
                <span>
                  {res.load["1m"]} / {res.load["5m"]} · {res.cpu_count} core
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Disk bebas</span>
                <span>{res.disk.free_gb} GB</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Ukuran DB</span>
                <span>{res.db_size_mb} MB</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Total token</span>
                <span>{ov?.tokens ?? 0}</span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">Memuat...</div>
          )}
        </div>
      </div>

      <div className="card p-4">
        <h3 className="mb-2 text-sm font-bold text-white">Log Terbaru</h3>
        <div className="space-y-1.5">
          {(ov?.recent_logs || []).map((l: any) => (
            <div key={l.id} className="flex gap-2 text-xs">
              <span className="w-20 shrink-0 text-slate-600">{new Date(l.created_at).toLocaleTimeString("id-ID")}</span>
              <span
                className={`shrink-0 chip ${
                  l.level === "error" ? "text-rose-300" : l.level === "warning" ? "text-amber-300" : "text-slate-300"
                }`}
              >
                {l.category}
              </span>
              <span className="min-w-0 flex-1 truncate text-slate-300">{l.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

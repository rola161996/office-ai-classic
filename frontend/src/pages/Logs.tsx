import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

const LEVELS = ["", "info", "success", "warning", "error"];

export default function Logs() {
  const activities = useStore((s) => s.activities);
  const revision = useStore((s) => s.revision);
  const [logs, setLogs] = useState<any[]>([]);
  const [level, setLevel] = useState("");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    const params = new URLSearchParams();
    if (level) params.set("level", level);
    if (category) params.set("category", category);
    if (q) params.set("q", q);
    params.set("limit", "200");
    api.logs(params.toString()).then(setLogs).catch(() => {});
  }, [level, category, q, revision]);

  useEffect(() => {
    const t = setInterval(() => {
      const params = new URLSearchParams();
      if (level) params.set("level", level);
      if (category) params.set("category", category);
      if (q) params.set("q", q);
      params.set("limit", "200");
      api.logs(params.toString()).then(setLogs).catch(() => {});
    }, 5000);
    return () => clearInterval(t);
  }, [level, category, q]);

  const merged = useMemo(() => {
    const map = new Map<number, any>();
    for (const l of [...activities, ...logs]) map.set(l.id, l);
    return Array.from(map.values()).sort((a, b) => b.id - a.id);
  }, [activities, logs]);

  const color = (lv: string) =>
    lv === "error"
      ? "text-rose-300"
      : lv === "warning"
      ? "text-amber-300"
      : lv === "success"
      ? "text-emerald-300"
      : "text-sky-300";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">Activity Logs</h1>
        <p className="text-xs text-slate-500">Event sistem, aktivitas agen, error, dan durasi eksekusi.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <select className="input max-w-[160px]" value={level} onChange={(e) => setLevel(e.target.value)}>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l || "semua level"}
            </option>
          ))}
        </select>
        <input
          className="input max-w-[220px]"
          placeholder="filter kategori (mis. task, ai)"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <input
          className="input max-w-[260px]"
          placeholder="cari pesan log..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="chip self-center text-slate-400">{merged.length} baris</span>
      </div>

      <div className="card overflow-hidden">
        <div className="max-h-[70vh] overflow-y-auto">
          <table className="w-full text-left">
            <thead className="sticky top-0 border-b border-edge bg-panel text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Waktu</th>
                <th>Level</th>
                <th>Kategori</th>
                <th>Agen</th>
                <th>Pesan</th>
              </tr>
            </thead>
            <tbody>
              {merged.map((l) => (
                <tr key={l.id} className="table-row">
                  <td className="whitespace-nowrap px-3 py-1.5 text-[11px] text-slate-500">
                    {new Date(l.created_at).toLocaleString("id-ID")}
                  </td>
                  <td className={`text-[11px] ${color(l.level)}`}>{l.level}</td>
                  <td className="text-[11px] text-slate-400">{l.category}</td>
                  <td className="whitespace-nowrap text-[11px] text-slate-400">{l.agent_name || "-"}</td>
                  <td className="text-xs text-slate-300">{l.message}</td>
                </tr>
              ))}
              {merged.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-sm text-slate-500">
                    Belum ada log.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

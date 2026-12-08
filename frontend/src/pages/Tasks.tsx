import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import TaskCreateModal from "../components/TaskCreateModal";
import { useStore } from "../store";

const FILTERS = ["all", "queued", "running", "delegated", "completed", "failed", "cancelled"];
const PAGE = 50;

export default function Tasks() {
  const navigate = useNavigate();
  const agents = useStore((s) => s.agents);
  const revision = useStore((s) => s.revision);
  const loadAgents = useStore((s) => s.loadAgents);
  const pushNotif = useStore((s) => s.pushNotif);
  const [tasks, setTasks] = useState<any[]>([]);
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const qRef = useRef("");
  const tasksRef = useRef<any[]>([]);

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  const load = useCallback(async (reset = true) => {
    try {
      const offset = reset ? 0 : tasksRef.current.length;
      const rows = await api.tasks({ q: qRef.current || undefined, limit: PAGE, offset });
      setTasks((prev) => (reset ? rows : [...prev, ...rows]));
      setHasMore(rows.length === PAGE);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    qRef.current = q;
    const t = setTimeout(() => load(true), 300);
    return () => clearTimeout(t);
  }, [q, load]);

  useEffect(() => {
    load(true);
    loadAgents();
  }, [revision, loadAgents, load]);

  useEffect(() => {
    const t = setInterval(() => load(true), 8000);
    return () => clearInterval(t);
  }, [load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      await load(false);
    } finally {
      setLoadingMore(false);
    }
  };

  const shown = filter === "all" ? tasks : tasks.filter((t) => t.status === filter);

  const prio: Record<string, string> = {
    urgent: "text-rose-300",
    high: "text-amber-300",
    normal: "text-slate-300",
    low: "text-slate-500",
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Task Manager</h1>
          <p className="text-xs text-slate-500">Buat, pantau, ulangi, dan batalkan tugas agen.</p>
        </div>
        <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
          + Tugas Baru
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input max-w-xs"
          placeholder="Cari judul/deskripsi tugas..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="btn btn-sm" onClick={() => load(true)}>
          ↻ Muat ulang
        </button>
      </div>

      <div className="flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-lg px-3 py-1.5 text-xs ${
              filter === f ? "bg-amber-500/15 text-amber-200" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {f}
            {f !== "all" && <span className="ml-1 text-slate-600">({tasks.filter((t) => t.status === f).length})</span>}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-edge text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">#</th>
                <th>Judul</th>
                <th>Agen</th>
                <th>Prioritas</th>
                <th>Status</th>
                <th>Token</th>
                <th>Dibuat</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} className="table-row cursor-pointer" onClick={() => navigate(`/tasks/${t.id}`)}>
                  <td className="px-3 py-2 text-slate-500">
                    {t.id}
                    {t.parent_task_id && <span className="ml-1 text-[9px] text-violet-400">↳{t.parent_task_id}</span>}
                  </td>
                  <td className="max-w-[320px] truncate text-slate-200">{t.title}</td>
                  <td className="whitespace-nowrap text-slate-400">
                    {t.agent_avatar} {t.agent_name || "-"}
                  </td>
                  <td className={`text-xs ${prio[t.priority]}`}>{t.priority}</td>
                  <td>
                    <span className="chip">{t.status}</span>
                    {t.approval_required ? <span className="ml-1 chip text-amber-300">🔐</span> : null}
                  </td>
                  <td className="text-xs text-slate-500">{t.token_usage}</td>
                  <td className="whitespace-nowrap text-xs text-slate-500">
                    {new Date(t.created_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}
                  </td>
                  <td className="pr-3 text-right text-slate-600">›</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-sm text-slate-500">
                    Tidak ada tugas pada filter ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {hasMore && filter === "all" && (
          <div className="border-t border-edge p-2 text-center">
            <button className="btn btn-sm" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Memuat..." : "Muat lebih banyak"}
            </button>
          </div>
        )}
      </div>

      {creating && (
        <TaskCreateModal
          agents={agents}
          onClose={() => setCreating(false)}
          onCreated={(msg) => {
            pushNotif("success", msg);
            load(true);
          }}
        />
      )}
    </div>
  );
}

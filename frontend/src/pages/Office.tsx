import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import AgentProfile from "../components/AgentProfile";
import OfficeCanvas from "../components/OfficeCanvas";
import StatusBadge from "../components/StatusBadge";
import TaskCreateModal from "../components/TaskCreateModal";
import { useStore } from "../store";
import type { ActivityLog } from "../types";

const levelColor: Record<string, string> = {
  error: "text-rose-300 border-rose-500/40 bg-rose-500/10",
  warning: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  success: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  info: "text-sky-300 border-sky-500/30 bg-sky-500/5",
};

export default function Office() {
  const agents = useStore((s) => s.agents);
  const activities = useStore((s) => s.activities);
  const loadAgents = useStore((s) => s.loadAgents);
  const pushNotif = useStore((s) => s.pushNotif);
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [initialLogs, setInitialLogs] = useState<ActivityLog[]>([]);

  useEffect(() => {
    loadAgents();
    api.logs("limit=25").then(setInitialLogs).catch(() => {});
  }, [loadAgents]);

  const feed = useMemo(() => {
    const map = new Map<number, ActivityLog>();
    for (const l of [...activities, ...initialLogs]) map.set(l.id, l);
    return Array.from(map.values()).sort((a, b) => b.id - a.id).slice(0, 30);
  }, [activities, initialLogs]);

  const busy = agents.filter((a) => ["thinking", "working", "meeting"].includes(a.status)).length;
  const idle = agents.filter((a) => a.status === "idle").length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Kantor Virtual</h1>
          <p className="text-xs text-slate-500">Aktivitas karakter mencerminkan event backend secara realtime.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="chip text-emerald-300">🛠️ {busy} aktif</span>
          <span className="chip text-slate-300">☕ {idle} idle</span>
          <span className="chip text-sky-300">👥 {agents.length} karyawan</span>
          <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
            + Tugas Baru
          </button>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <div className="card p-2">
          <OfficeCanvas agents={agents} onSelect={setSelected} selectedId={selected} />
          <div className="flex flex-wrap items-center gap-3 px-2 py-2 text-[11px] text-slate-500">
            <span>🛠️ bekerja</span>
            <span>💭 berpikir</span>
            <span>🗣️ rapat</span>
            <span>✅ selesai</span>
            <span>⚠️ error</span>
            <span className="ml-auto">Klik karakter untuk profil</span>
          </div>
        </div>

        <div className="space-y-3">
          <div className="card p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Live Activity</h3>
              <span className="text-[10px] text-slate-500">realtime</span>
            </div>
            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
              {feed.length === 0 && <div className="text-xs text-slate-500">Belum ada aktivitas. Buat tugas untuk memulai.</div>}
              {feed.map((l) => (
                <div key={l.id} className="rounded-lg border border-edge/60 bg-ink/40 p-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] ${levelColor[l.level] || levelColor.info}`}>{l.category}</span>
                    <span className="text-slate-600">{new Date(l.created_at).toLocaleTimeString("id-ID")}</span>
                  </div>
                  <div className="mt-1 leading-snug text-slate-300">{l.message}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="card p-3">
            <h3 className="mb-2 text-sm font-bold text-white">Status Karyawan</h3>
            <div className="space-y-1.5">
              {agents.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setSelected(a.id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-edge/50 bg-ink/30 px-2 py-1.5 text-left text-xs hover:border-brand/50"
                >
                  <span className="text-base">{a.avatar}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-200">{a.name}</span>
                  <StatusBadge status={a.status} small />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {selected && (
        <AgentProfile
          agentId={selected}
          onClose={() => setSelected(null)}
          onChanged={() => {
            loadAgents();
            pushNotif("info", "Profil diperbarui.");
          }}
        />
      )}
      {creating && (
        <TaskCreateModal
          agents={agents}
          onClose={() => setCreating(false)}
          onCreated={(msg) => {
            pushNotif("success", msg);
            loadAgents();
            api.logs("limit=25").then(setInitialLogs).catch(() => {});
          }}
        />
      )}
    </div>
  );
}

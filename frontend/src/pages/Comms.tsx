import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Comms() {
  const revision = useStore((s) => s.revision);
  const [messages, setMessages] = useState<any[]>([]);
  const [filter, setFilter] = useState<"all" | "owner" | "agent">("all");

  useEffect(() => {
    const load = () => api.messages().then(setMessages).catch(() => {});
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [revision]);

  const shown = useMemo(() => {
    const list = filter === "all" ? messages : messages.filter((m) => m.role === filter || (filter === "agent" && m.role !== "owner"));
    return [...list].reverse();
  }, [messages, filter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Communication Center</h1>
          <p className="text-xs text-slate-500">Instruksi owner, delegasi CEO, handoff, dan hasil antar agen.</p>
        </div>
        <div className="flex gap-1">
          {(["all", "owner", "agent"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-lg px-3 py-1.5 text-xs ${
                filter === f ? "bg-amber-500/15 text-amber-200" : "text-slate-400"
              }`}
            >
              {f === "all" ? "Semua" : f === "owner" ? "Owner" : "Agen"}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {shown.length === 0 && <div className="card p-6 text-center text-sm text-slate-500">Belum ada komunikasi.</div>}
        {shown.map((m) => {
          const owner = m.role === "owner";
          return (
            <div key={m.id} className={`card p-3 ${owner ? "border-amber-500/40" : ""}`}>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-base">{owner ? "👑" : m.from_avatar || "🤖"}</span>
                <span className={`font-bold ${owner ? "text-amber-200" : "text-slate-200"}`}>{m.from_name || "Owner"}</span>
                <span className="text-slate-600">→</span>
                <span className="text-slate-300">{m.to_avatar || ""} {m.to_name || "Semua"}</span>
                {m.task_id && <span className="chip text-slate-400">#{m.task_id} {m.task_title || ""}</span>}
                <span className="ml-auto text-slate-600">{new Date(m.created_at).toLocaleString("id-ID")}</span>
              </div>
              <div className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{m.content}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

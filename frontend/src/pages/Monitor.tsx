import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useStore } from "../store";
import type { LiveEvent } from "../types";

const SOURCES = [
  { value: "", label: "Semua", icon: "🌐" },
  { value: "task", label: "Tugas", icon: "📋" },
  { value: "activity", label: "Aktivitas", icon: "⚡" },
  { value: "artifact", label: "Artefak", icon: "📦" },
  { value: "message", label: "Pesan", icon: "💬" },
  { value: "agent", label: "Agen", icon: "🤖" },
];

const LEVELS = [
  { value: "", label: "Semua level" },
  { value: "info", label: "Info" },
  { value: "success", label: "Sukses" },
  { value: "warning", label: "Peringatan" },
  { value: "error", label: "Error" },
];

const SOURCE_META: Record<string, { icon: string; label: string; color: string }> = {
  task: { icon: "📋", label: "Tugas", color: "text-sky-200 border-sky-500/40 bg-sky-500/10" },
  activity: { icon: "⚡", label: "Aktivitas", color: "text-violet-200 border-violet-500/40 bg-violet-500/10" },
  artifact: { icon: "📦", label: "Artefak", color: "text-emerald-200 border-emerald-500/40 bg-emerald-500/10" },
  message: { icon: "💬", label: "Pesan", color: "text-amber-200 border-amber-500/40 bg-amber-500/10" },
  agent: { icon: "🤖", label: "Agen", color: "text-slate-200 border-slate-500/40 bg-slate-500/10" },
};

const LEVEL_CLS: Record<string, string> = {
  error: "text-rose-200 border-rose-500/40 bg-rose-500/10",
  warning: "text-amber-200 border-amber-500/40 bg-amber-500/10",
  success: "text-emerald-200 border-emerald-500/40 bg-emerald-500/10",
  info: "text-sky-200 border-sky-500/40 bg-sky-500/10",
};

const AGENT_STATUS_CLS: Record<string, string> = {
  idle: "text-slate-400",
  thinking: "text-sky-300",
  working: "text-amber-300",
  meeting: "text-violet-300",
  waiting: "text-cyan-300",
  completed: "text-emerald-300",
  error: "text-rose-300",
  inactive: "text-slate-600",
};

function eventKey(event: LiveEvent) {
  return event.key || `${event.source}-${event.id}-${event.created_at}`;
}

function fmtTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("id-ID", { hour12: false });
}

function fmtDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

function fmtDuration(ms?: number | null) {
  if (ms == null) return "";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function Stat({ label, value, icon, color }: { label: string; value: React.ReactNode; icon: string; color: string }) {
  return (
    <div className="card p-3">
      <div className="flex items-center justify-between text-[10px] uppercase tracking-wide text-slate-500">
        {label}
        <span>{icon}</span>
      </div>
      <div className={`mt-1 text-2xl font-bold ${color}`}>{value}</div>
    </div>
  );
}

export default function Monitor() {
  const agents = useStore((s) => s.agents);
  const liveEvents = useStore((s) => s.liveEvents);
  const revision = useStore((s) => s.revision);
  const wsConnected = useStore((s) => s.wsConnected);
  const loadAgents = useStore((s) => s.loadAgents);

  const [overview, setOverview] = useState<any>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [resources, setResources] = useState<any>(null);
  const [history, setHistory] = useState<LiveEvent[]>([]);
  const [source, setSource] = useState("");
  const [level, setLevel] = useState("");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<LiveEvent[]>([]);
  const [pausedAt, setPausedAt] = useState(0);
const [activeTasks, setActiveTasks] = useState<any[]>([]);
const [activeLoading, setActiveLoading] = useState(false);

const STAGE_BY_STATUS: Record<string, string> = {
  queued: "Antrean",
  assigned: "Ditugaskan",
  running: "Berjalan",
  delegated: "Delegasi",
  waiting: "Menunggu",
  completed: "Selesai",
  failed: "Gagal",
  cancelled: "Dibatalkan",
};

const TASK_STATUS_CLS: Record<string, string> = {
  queued: "text-slate-300 border-slate-500/40 bg-slate-500/10",
  assigned: "text-sky-300 border-sky-500/40 bg-sky-500/10",
  running: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  delegated: "text-violet-300 border-violet-500/40 bg-violet-500/10",
  waiting: "text-cyan-300 border-cyan-500/40 bg-cyan-500/10",
  completed: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  failed: "text-rose-300 border-rose-500/40 bg-rose-500/10",
  cancelled: "text-slate-400 border-slate-500/40 bg-slate-500/10",
};

function elapsedMs(task: any) {
  const start = task.started_at || task.created_at;
  if (!start) return 0;
  return Math.max(0, Date.now() - new Date(start).getTime());
}

function fmtElapsed(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function latestTaskEvent(taskId: number | null) {
  if (!taskId) return null;
  return liveEvents
    .filter((e) => e.source === "task" && e.task_id === taskId)
    .sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )[0];
}

const loadActiveTasks = useCallback(async () => {
  setActiveLoading(true);
  try {
    const rows = await api.activeTasks();
    setActiveTasks(Array.isArray(rows) ? rows : []);
  } catch {
    setActiveTasks([]);
  } finally {
    setActiveLoading(false);
  }
}, []);

const handleCancel = async (task: any) => {
  if (!window.confirm(`Batalkan tugas #${task.id} "${task.title}"?`)) return;
  try {
    await api.cancelTask(task.id);
    loadActiveTasks();
    loadHistory();
  } catch (e: any) {
    alert(e.message || "Gagal membatalkan tugas.");
  }
};

const handleRetry = async (task: any) => {
  if (!window.confirm(`Ulangi tugas #${task.id} "${task.title}"?`)) return;
  try {
    await api.retryTask(task.id);
    loadActiveTasks();
    loadHistory();
  } catch (e: any) {
    alert(e.message || "Gagal mengulang tugas.");
  }
};

  const loadSummary = useCallback(async () => {
    const [ov, mt, rs] = await Promise.allSettled([api.overview(), api.metrics(), api.resources()]);
    if (ov.status === "fulfilled") setOverview(ov.value);
    if (mt.status === "fulfilled") setMetrics(mt.value);
    if (rs.status === "fulfilled") setResources(rs.value);
  }, []);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api.events({
        source: source || undefined,
        level: level || undefined,
        q: q.trim() || undefined,
        limit: 300,
      });
      setHistory(rows);
      setError("");
    } catch (e: any) {
      setError(e.message || "Gagal memuat event.");
    } finally {
      setLoading(false);
    }
  }, [source, level, q]);

  useEffect(() => {
    loadAgents();
    loadSummary();
    const timer = setInterval(loadSummary, 5000);
    return () => clearInterval(timer);
  }, [loadAgents, loadSummary, revision]);

  useEffect(() => {
    const timer = setTimeout(loadHistory, 250);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  useEffect(() => {
    loadActiveTasks();
    const timer = setInterval(loadActiveTasks, 5000);
    return () => clearInterval(timer);
  }, [loadActiveTasks, revision, wsConnected]);

  const merged = useMemo(() => {
    const map = new Map<string, LiveEvent>();
    for (const event of [...history, ...liveEvents]) map.set(eventKey(event), event);
    return Array.from(map.values()).sort((a, b) => {
      const delta = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      return delta || String(b.key || b.id).localeCompare(String(a.key || a.id));
    });
  }, [history, liveEvents]);

  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const event of merged) counts[event.source] = (counts[event.source] || 0) + 1;
    return counts;
  }, [merged]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const base = paused ? frozen : merged;
    return base
      .filter((event) => {
        if (source && event.source !== source) return false;
        if (level && event.level !== level) return false;
        if (!needle) return true;
        return [event.message, event.task_title, event.agent_name, event.event_type]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle));
      })
      .slice(0, 300);
  }, [paused, frozen, merged, source, level, q]);

  const newWhilePaused = paused
    ? liveEvents.filter((event) => new Date(event.created_at).getTime() > pausedAt).length
    : 0;

  const togglePause = () => {
    if (paused) {
      setPaused(false);
      setFrozen([]);
      setPausedAt(0);
      return;
    }
    setPaused(true);
    setFrozen(merged);
    setPausedAt(Date.now());
  };

  const resetFilters = () => {
    setSource("");
    setLevel("");
    setQ("");
  };

  const activeAgents = agents.filter((agent) => ["thinking", "working", "meeting"].includes(agent.status)).length;
  const hasFilters = Boolean(source || level || q.trim());
  const memPct =
    resources && resources.memory.total_mb
      ? Math.round((resources.memory.used_mb / resources.memory.total_mb) * 100)
      : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Live Monitor</h1>
          <p className="text-xs text-slate-500">
            Feed event realtime, kesehatan antrean, dan status agen dalam satu layar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`chip ${wsConnected ? "text-emerald-300" : "text-rose-300"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-rose-400"}`} />
            {wsConnected ? "WebSocket live" : "Terputus"}
          </span>
          <button className={`btn btn-sm ${paused ? "border-amber-500/60 text-amber-200" : ""}`} onClick={togglePause}>
            {paused ? "▶ Lanjutkan" : "⏸ Jeda"}
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              loadSummary();
              loadHistory();
            }}
            disabled={loading}
          >
            ↻ Muat ulang
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        <Stat label="Antrean" value={overview?.tasks?.queued ?? "-"} icon="📥" color="text-amber-300" />
        <Stat label="Berjalan" value={overview?.tasks?.running ?? "-"} icon="🛠️" color="text-sky-300" />
        <Stat label="Delegasi" value={overview?.tasks?.delegated ?? "-"} icon="🧭" color="text-violet-300" />
        <Stat label="Approval" value={metrics?.pending_approvals ?? "-"} icon="🔐" color="text-amber-300" />
        <Stat label="Retry" value={metrics?.retry_backlog ?? "-"} icon="🔁" color="text-orange-300" />
        <Stat label="Stale" value={metrics?.stale_tasks ?? "-"} icon="⚠️" color="text-rose-300" />
        <Stat label="Agen aktif" value={activeAgents} icon="🤖" color="text-emerald-300" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_310px]">
        <div className="space-y-3">
          <div className="card p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="input min-w-[180px] flex-1"
                placeholder="Cari pesan, tugas, agen, tipe event..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <select className="input max-w-[140px]" value={level} onChange={(e) => setLevel(e.target.value)}>
                {LEVELS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" onClick={resetFilters} disabled={!hasFilters}>
                Reset
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {SOURCES.map((item) => (
                <button
                  key={item.value}
                  onClick={() => setSource(item.value)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] transition ${
                    source === item.value
                      ? "bg-amber-500/15 text-amber-200"
                      : "text-slate-400 hover:bg-panel2 hover:text-slate-200"
                  }`}
                >
                  {item.icon} {item.label}
                  <span className="ml-1 text-slate-600">
                    ({item.value ? sourceCounts[item.value] || 0 : merged.length})
                  </span>
                </button>
              ))}
              {paused && (
                <span className="chip ml-auto text-amber-200">
                  ⏸ feed dibekukan{newWhilePaused > 0 ? ` · ${newWhilePaused} event baru` : ""}
                </span>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-edge px-3 py-2 text-[11px] text-slate-500">
              <span>
                {loading && history.length === 0 ? "Memuat event..." : `${shown.length} event ditampilkan`}
              </span>
              <span>terbaru di atas · maksimal 300</span>
            </div>
            <div className="max-h-[68vh] overflow-y-auto">
              {shown.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  {loading ? "Memuat..." : "Tidak ada event pada filter ini."}
                </div>
              ) : (
                shown.map((event) => {
                  const meta = SOURCE_META[event.source] || {
                    icon: "•",
                    label: event.source,
                    color: "text-slate-300 border-edge bg-ink/60",
                  };
                  return (
                    <div
                      key={eventKey(event)}
                      className="flex gap-2 border-b border-edge/50 px-3 py-2 text-xs last:border-0 hover:bg-panel2/30"
                    >
                      <div className="w-14 shrink-0 pt-0.5 text-right font-mono text-[10px] text-slate-600" title={fmtDate(event.created_at)}>
                        {fmtTime(event.created_at)}
                      </div>
                      <div className="w-5 shrink-0 pt-0.5 text-center">{meta.icon}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`chip ${meta.color}`}>{meta.label}</span>
                          <span className={`chip ${LEVEL_CLS[event.level] || ""}`}>{event.level}</span>
                          <span className="chip text-slate-500">{event.event_type}</span>
                          {event.task_id && (
                            <Link to={`/tasks/${event.task_id}`} className="text-[11px] text-amber-300 hover:underline">
                              #{event.task_id} {event.task_title || ""}
                            </Link>
                          )}
                          {event.agent_name && (
                            <span className="text-[11px] text-slate-500">
                              {event.agent_avatar || "🤖"} {event.agent_name}
                            </span>
                          )}
                          {event.tokens != null && <span className="text-[10px] text-slate-600">{event.tokens} token</span>}
                          {event.duration_ms != null && (
                            <span className="text-[10px] text-slate-600">{fmtDuration(event.duration_ms)}</span>
                          )}
                        </div>
                        <div className="mt-1 max-h-28 overflow-hidden whitespace-pre-wrap break-words leading-snug text-slate-300">
                          {event.message}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="card p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Status Sistem</h3>
              <span className={`text-[10px] ${wsConnected ? "text-emerald-300" : "text-rose-300"}`}>
                {wsConnected ? "live" : "offline"}
              </span>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-400">
                <span>WebSocket klien</span>
                <span className="text-slate-200">{metrics?.ws_clients ?? "-"}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Worker</span>
                <span className="text-slate-200">{overview?.max_workers ?? "-"}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Mode</span>
                <span className={overview?.free_mode ? "text-emerald-300" : "text-rose-300"}>
                  {overview?.free_mode == null ? "-" : overview.free_mode ? "FREE" : "PAID"}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Event dimuat</span>
                <span className="text-slate-200">{merged.length}</span>
              </div>
            </div>
          </div>

          <div className="card p-3">
            <h3 className="mb-2 text-sm font-bold text-white">Resource</h3>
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
                  <span>Load 1m / 5m</span>
                  <span>
                    {resources.load["1m"]} / {resources.load["5m"]}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Disk bebas</span>
                  <span>{resources.disk.free_gb} GB</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>DB</span>
                  <span>{resources.db_size_mb} MB</span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">Memuat...</div>
            )}
          </div>

          <div className="card p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Status Agen</h3>
              <span className="text-[10px] text-slate-500">{agents.length} karyawan</span>
            </div>
            <div className="max-h-[360px] space-y-1 overflow-y-auto pr-1">
              {agents.map((agent) => (
                <div
                  key={agent.id}
                  className="flex items-center gap-2 rounded-lg border border-edge/50 bg-ink/30 px-2 py-1.5 text-xs"
                >
                  <span className="text-base">{agent.avatar}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-slate-200">{agent.name}</div>
                    <div className="truncate text-[10px] text-slate-500">{agent.job_title}</div>
                  </div>
                  <span className={`text-[10px] font-bold ${AGENT_STATUS_CLS[agent.status] || "text-slate-400"}`}>
                    {agent.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="card p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Tugas perlu perhatian</h3>
              <span className={`text-[10px] ${activeTasks.length ? "text-amber-300" : "text-slate-500"}`}>
                {activeTasks.length}
              </span>
            </div>
            <div className="max-h-[340px] overflow-y-auto pr-1">
              {activeLoading && activeTasks.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">Memuat...</div>
              ) : activeTasks.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Tidak ada tugas aktif, antrean, atau gagal yang perlu tindakan.
                </div>
              ) : (
                <div className="space-y-1">
                  {activeTasks.map((task) => {
                    const ev = latestTaskEvent(task.id);
                    const canCancel = !["completed", "failed", "cancelled"].includes(task.status);
                    const canRetry = ["failed", "cancelled"].includes(task.status);
                    return (
                      <div
                        key={task.id}
                        className="flex items-center gap-2 rounded-lg border border-edge/50 bg-ink/30 px-2 py-1.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-slate-200">{task.title}</span>
                            {task.agent_name && (
                              <span className="text-[10px] text-slate-500">
                                {task.agent_avatar || "🤖"} {task.agent_name}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                            <span className={`chip ${TASK_STATUS_CLS[task.status] || ""}`}>
                              {STAGE_BY_STATUS[task.status] || task.status}
                            </span>
                            <span>{fmtElapsed(elapsedMs(task))}</span>
                            {ev && <span>{ev.message}</span>}
                          </div>
                        </div>
                        <div className="flex gap-1">
                          {canCancel && (
                            <button
                              className="btn btn-sm btn-danger"
                              onClick={() => handleCancel(task)}
                              disabled={activeLoading}
                              title="Batalkan tugas ini dan rantai subtask"
                            >
                              ⛔
                            </button>
                          )}
                          {canRetry && (
                            <button
                              className="btn btn-sm"
                              onClick={() => handleRetry(task)}
                              disabled={activeLoading}
                              title="Masukkan kembali tugas gagal/batal ke antrean"
                            >
                              🔁
                            </button>
                          )}
                          <Link to={`/tasks/${task.id}`} className="btn btn-sm">
                            Detail
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

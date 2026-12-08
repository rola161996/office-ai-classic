import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../api";

const statusChip = (s: string) => {
  const map: Record<string, string> = {
    completed: "text-emerald-300",
    failed: "text-rose-300",
    running: "text-sky-300",
    delegated: "text-violet-300",
    queued: "text-amber-300",
    cancelled: "text-slate-400",
  };
  return map[s] || "text-slate-300";
};

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

export default function TaskDetail({
  taskId,
  onClose,
  onChanged,
}: {
  taskId: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [openChild, setOpenChild] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const dataRef = useRef<any>(null);

  const load = useCallback(async () => {
    try {
      const d = await api.task(openChild || taskId);
      dataRef.current = d;
      setData(d);
    } catch {
      /* ignore */
    }
  }, [taskId, openChild]);

  useEffect(() => {
    load();
    const t = setInterval(() => {
      const status = dataRef.current?.task?.status;
      if (!status || !TERMINAL.has(status)) load();
    }, 4000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const status = dataRef.current?.task?.status;
    if (!status || TERMINAL.has(status)) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [data]);

  const act = async (fn: () => Promise<any>, msg?: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
      if (msg) alert(msg);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(data?.task?.result || "");
      alert("Hasil disalin.");
    } catch {
      alert("Gagal menyalin; gunakan unduh artefak.");
    }
  };

  if (!data) {
    return (
      <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4" onClick={onClose}>
        <div className="card p-6 text-sm text-slate-400">Memuat tugas...</div>
      </div>
    );
  }

  const t = data.task;
  const approvalPending = t.approval_required && t.approval_status === "pending";
  const active = !TERMINAL.has(t.status);
  const elapsed = t.started_at && active ? Math.max(0, Math.round((nowTick - new Date(t.started_at).getTime()) / 1000)) : null;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/70 p-3 md:p-8" onClick={onClose}>
      <div className="card w-full max-w-3xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="border-b border-edge p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs text-slate-500">
                Tugas #{t.id} {t.parent_task_id ? `· subtask dari #${t.parent_task_id}` : ""}
              </div>
              <h2 className="text-base font-bold text-white">{t.title}</h2>
            </div>
            <button className="btn btn-sm" onClick={onClose}>
              ✕
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span className={`chip ${statusChip(t.status)}`}>{t.status}</span>
            <span className="chip">prioritas: {t.priority}</span>
            {t.delegation_mode && t.delegation_mode !== "auto" && (
              <span className="chip text-violet-300">delegasi: {t.delegation_mode}</span>
            )}
            <span className="chip">
              {t.agent_avatar} {t.agent_name || "-"}
            </span>
            {t.duration_ms != null && <span className="chip">⏱️ {Math.round(t.duration_ms / 1000)}s</span>}
            {elapsed != null && <span className="chip text-sky-300">berjalan {elapsed}s</span>}
            <span className="chip">🔢 {t.token_usage} token</span>
            <span className="chip">retry {t.retry_count}/{t.max_retries}</span>
            {t.approval_required ? <span className="chip text-amber-300">approval: {t.approval_status}</span> : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {approvalPending && (
              <>
                <button className="btn-primary btn-sm" disabled={busy} onClick={() => act(() => api.decideApproval(t.id, true), "Disetujui.")}>
                  ✅ Setujui
                </button>
                <button className="btn-danger btn-sm" disabled={busy} onClick={() => act(() => api.decideApproval(t.id, false), "Ditolak.")}>
                  ⛔ Tolak
                </button>
              </>
            )}
            {(t.status === "failed" || t.status === "cancelled") && (
              <button className="btn btn-sm" disabled={busy} onClick={() => act(() => api.retryTask(t.id), "Tugas diulang.")}>
                🔁 Ulangi
              </button>
            )}
            {active && (
              <button className="btn-danger btn-sm" disabled={busy} onClick={() => act(() => api.cancelTask(t.id), "Dibatalkan (termasuk subtask).")}>
                ✖ Batalkan
              </button>
            )}
            {t.result && (
              <>
                <button className="btn btn-sm" onClick={copyResult}>
                  📋 Salin
                </button>
                <a className="btn btn-sm" href={api.artifactUrl(t.id)} download>
                  ⬇ Unduh .md
                </a>
              </>
            )}
          </div>
        </div>

        <div className="max-h-[68vh] space-y-4 overflow-y-auto p-4">
          <div>
            <div className="label">Instruksi</div>
            <p className="whitespace-pre-wrap rounded-lg border border-edge bg-ink/40 p-3 text-sm text-slate-300">
              {t.description || "-"}
            </p>
          </div>

          {t.error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              <div className="font-bold">Error</div>
              <div className="mt-1 whitespace-pre-wrap">{t.error}</div>
            </div>
          )}

          {t.result && (
            <div>
              <div className="label">Hasil</div>
              <div className="md max-h-72 overflow-auto rounded-lg border border-edge bg-ink/40 p-3 text-xs text-slate-200">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.result}</ReactMarkdown>
              </div>
              {t.artifact_path && <div className="mt-1 text-[11px] text-slate-500">📄 artefak: {t.artifact_path}</div>}
            </div>
          )}

          {data.children.length > 0 && (
            <div>
              <div className="label">Subtask ({data.children.length})</div>
              <div className="space-y-1">
                {data.children.map((c: any) => (
                  <button
                    key={c.id}
                    onClick={() => setOpenChild(c.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-edge bg-ink/30 px-2 py-1.5 text-left text-xs hover:border-brand/50"
                  >
                    <span className="truncate">
                      #{c.id} {c.title}
                    </span>
                    <span className={`chip ${statusChip(c.status)}`}>{c.status}</span>
                  </button>
                ))}
              </div>
              {openChild && (
                <button className="btn btn-sm mt-2" onClick={() => setOpenChild(null)}>
                  ← Kembali ke tugas induk
                </button>
              )}
            </div>
          )}

          <div>
            <div className="label">Timeline</div>
            <div className="space-y-1.5">
              {data.events.map((e: any) => (
                <div key={e.id} className="flex gap-2 text-xs">
                  <span className="w-28 shrink-0 text-slate-600">{new Date(e.created_at).toLocaleTimeString("id-ID")}</span>
                  <span className={`shrink-0 chip ${e.type === "error" ? "text-rose-300" : "text-slate-300"}`}>{e.type}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap text-slate-300">{e.message}</span>
                </div>
              ))}
              {data.events.length === 0 && <div className="text-xs text-slate-500">Belum ada event.</div>}
            </div>
          </div>

          {data.messages.length > 0 && (
            <div>
              <div className="label">Pesan & Handoff</div>
              <div className="space-y-1.5">
                {data.messages.map((m: any) => (
                  <div key={m.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-xs">
                    <div className="text-slate-500">
                      {m.from_name || "Owner"} → {m.to_name || "-"}
                    </div>
                    <div className="md mt-1 text-slate-300">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

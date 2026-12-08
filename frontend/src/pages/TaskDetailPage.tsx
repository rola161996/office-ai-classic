import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useStore } from "../store";
import FileUploader from "../components/FileUploader";
import type { TaskArtifact, TaskComment, TaskDetailData } from "../types";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const EDITABLE = new Set(["queued", "assigned", "failed", "cancelled"]);
const ASSIGNABLE = new Set(["queued", "assigned", "failed", "cancelled"]);
const PREVIEWABLE = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
]);

const STATUS_CLS: Record<string, string> = {
  completed: "text-emerald-200 border-emerald-500/40 bg-emerald-500/10",
  failed: "text-rose-200 border-rose-500/40 bg-rose-500/10",
  running: "text-sky-200 border-sky-500/40 bg-sky-500/10",
  assigned: "text-amber-200 border-amber-500/40 bg-amber-500/10",
  queued: "text-amber-200 border-amber-500/40 bg-amber-500/10",
  delegated: "text-violet-200 border-violet-500/40 bg-violet-500/10",
  cancelled: "text-slate-400 border-slate-500/40 bg-slate-500/10",
};

const PRIORITY_CLS: Record<string, string> = {
  urgent: "text-rose-200 border-rose-500/40 bg-rose-500/10",
  high: "text-amber-200 border-amber-500/40 bg-amber-500/10",
  normal: "text-slate-300",
  low: "text-slate-500",
};

const EVENT_ICON: Record<string, string> = {
  created: "✨",
  assigned: "👤",
  delegated: "🧭",
  progress: "🛠️",
  completed: "✅",
  failed: "⚠️",
  error: "⚠️",
  cancelled: "⛔",
  retry: "🔁",
  approved: "✅",
  rejected: "⛔",
  comment: "💬",
  instruction: "📌",
  updated: "✏️",
  deleted: "🗑️",
};

type EditState = {
  title: string;
  description: string;
  priority: string;
  deadline: string;
  delegation_mode: string;
  max_retries: number;
};

function fmtDate(value?: string | null, withTime = true) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
  });
}

function fmtDuration(ms?: number | null) {
  if (ms == null) return "-";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function fmtBytes(size?: number | null) {
  const value = Number(size || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function isOverdue(value?: string | null, status?: string) {
  if (!value || (status && TERMINAL.has(status))) return false;
  const normalized = value.length === 10 ? `${value}T23:59:59` : value;
  const time = new Date(normalized).getTime();
  return !Number.isNaN(time) && time < Date.now();
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-edge/50 py-1.5 text-xs last:border-0">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 text-right text-slate-300">{children}</span>
    </div>
  );
}

export default function TaskDetailPage() {
  const { id } = useParams();
  const taskId = Number(id);
  const navigate = useNavigate();
  const agents = useStore((s) => s.agents);
  const loadAgents = useStore((s) => s.loadAgents);
  const pushNotif = useStore((s) => s.pushNotif);

  const [data, setData] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const [commentText, setCommentText] = useState("");
  const [applyInstruction, setApplyInstruction] = useState(true);
  const [assignId, setAssignId] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [attachments, setAttachments] = useState<any[]>([]);
  const dataRef = useRef<TaskDetailData | null>(null);

  const load = useCallback(
    async (showLoading = false) => {
      if (!Number.isFinite(taskId) || taskId <= 0) {
        setError("ID tugas tidak valid.");
        setLoading(false);
        return;
      }
      if (showLoading) setLoading(true);
      try {
        const next = await api.task(taskId);
        dataRef.current = next;
        setData(next);
        setError("");
        // Load attachments for this task
        try {
          const att = await api.listAttachments(taskId);
          setAttachments(Array.isArray(att) ? att : []);
        } catch {
          // Attachments endpoint may not exist yet; ignore
        }
      } catch (e: any) {
        if (!dataRef.current) setError(e.message || "Tugas tidak ditemukan.");
      } finally {
        if (showLoading) setLoading(false);
      }
    },
    [taskId]
  );

  useEffect(() => {
    dataRef.current = null;
    setData(null);
    setError("");
    setActionError("");
    setAssignId("");
    setEditOpen(false);
    setEdit(null);
    setCommentText("");
    load(true);
    loadAgents();
  }, [taskId, load, loadAgents]);

  useEffect(() => {
    const timer = setInterval(() => {
      const current = dataRef.current;
      if (current && !TERMINAL.has(current.task.status)) load();
    }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!data) return;
    setAssignId((current) => current || String(data.task.assigned_agent_id || ""));
  }, [data]);

  const active = data ? !TERMINAL.has(data.task.status) : false;

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  const run = async (fn: () => Promise<any>, success?: string) => {
    setBusy(true);
    setActionError("");
    try {
      const result = await fn();
      await load();
      loadAgents();
      if (success) pushNotif("success", success);
      return result;
    } catch (e: any) {
      const message = e.message || "Aksi gagal.";
      setActionError(message);
      pushNotif("error", message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const approve = async (value: boolean) => {
    await run(
      () => api.decideApproval(taskId, value),
      value ? "Tugas disetujui." : "Tugas ditolak dan dibatalkan."
    );
  };

  const retry = async () => {
    await run(() => api.retryTask(taskId), "Tugas diulang dan masuk antrean.");
  };

  const cancel = async () => {
    if (!window.confirm("Batalkan tugas ini beserta seluruh subtask aktif?")) return;
    await run(() => api.cancelTask(taskId), "Tugas dibatalkan.");
  };

  const remove = async () => {
    if (!window.confirm("Hapus tugas ini dari daftar? Data dan artefak tetap tersimpan (soft delete).")) return;
    const result = await run(() => api.deleteTask(taskId), "Tugas dihapus dari daftar.");
    if (result) navigate("/tasks");
  };

  const copyResult = async () => {
    const text = data?.task.result || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      pushNotif("success", "Hasil disalin ke clipboard.");
    } catch {
      pushNotif("error", "Gagal menyalin; gunakan tombol unduh artefak.");
    }
  };

  const submitComment = async () => {
    const body = commentText.trim();
    if (!body) return;
    const result = await run(() => api.addTaskComment(taskId, body), "Komentar ditambahkan.");
    if (result) setCommentText("");
  };

  const submitInstruction = async () => {
    const text = commentText.trim();
    if (!text) return;
    const result = await run(
      () => api.addTaskInstruction(taskId, text, applyInstruction),
      "Instruksi ditambahkan."
    );
    if (result) {
      setCommentText("");
      if (result.requires_approval) pushNotif("info", "Instruksi berisiko memerlukan approval baru.");
      else if (!result.applied) pushNotif("info", "Tugas sudah berjalan; instruksi disimpan sebagai komentar.");
    }
  };

  const openEdit = () => {
    if (!data) return;
    const t = data.task;
    setEdit({
      title: t.title,
      description: t.description || "",
      priority: t.priority,
      deadline: (t.deadline || "").slice(0, 10),
      delegation_mode: t.delegation_mode || "auto",
      max_retries: t.max_retries ?? 2,
    });
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!edit) return;
    const result = await run(
      () =>
        api.updateTask(taskId, {
          title: edit.title,
          description: edit.description,
          priority: edit.priority,
          deadline: edit.deadline || null,
          delegation_mode: edit.delegation_mode,
          max_retries: Number(edit.max_retries),
        }),
      "Tugas diperbarui."
    );
    if (result) setEditOpen(false);
  };

  const assign = async () => {
    if (!assignId) return;
    const result = await run(() => api.assignTask(taskId, Number(assignId)), "Tugas dipindahkan ke agen baru.");
    if (result?.assigned_agent_id) setAssignId(String(result.assigned_agent_id));
  };

  if (loading && !data) {
    return (
      <div className="card p-6 text-sm text-slate-400">
        <div className="animate-pulse">Memuat detail tugas...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-3">
        <Link to="/tasks" className="text-xs text-slate-400 hover:text-white">
          ← Kembali ke Task Manager
        </Link>
        <div className="card p-6">
          <div className="text-sm text-rose-200">{error || "Tugas tidak ditemukan."}</div>
          <button className="btn btn-sm mt-3" onClick={() => load(true)}>
            ↻ Coba lagi
          </button>
        </div>
      </div>
    );
  }

  const t = data.task;
  const comments = data.comments || [];
  const artifacts = data.artifacts || [];
  const collaborators = data.collaborators || [];
  const editable = EDITABLE.has(t.status);
  const assignable = ASSIGNABLE.has(t.status);
  const approvalPending = Boolean(t.approval_required && t.approval_status === "pending");
  const overdue = isOverdue(t.deadline, t.status);
  const elapsed =
    t.started_at && active ? Math.max(0, Math.round((nowTick - new Date(t.started_at).getTime()) / 1000)) : null;
  const assignedAgent = agents.find((a) => a.id === t.assigned_agent_id);
  const canApplyInstruction = t.status === "queued" || t.status === "assigned";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/tasks" className="text-xs text-slate-400 hover:text-white">
          ← Kembali ke Task Manager
        </Link>
        <button className="btn btn-sm" onClick={() => load(true)} disabled={loading}>
          {loading ? "Memuat..." : "↻ Muat ulang"}
        </button>
      </div>

      <div className="card p-4 md:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Tugas #{t.id}</span>
              {t.parent_task_id && (
                <Link to={`/tasks/${t.parent_task_id}`} className="text-violet-300 hover:underline">
                  ↳ subtask dari #{t.parent_task_id}
                </Link>
              )}
              <span>· dibuat oleh {t.requested_by}</span>
              {data.parent && (
                <Link to={`/tasks/${data.parent.id}`} className="text-violet-300 hover:underline">
                  · induk: {data.parent.title}
                </Link>
              )}
            </div>
            <h1 className="mt-1 break-words text-lg font-bold text-white md:text-xl">{t.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className={`chip ${STATUS_CLS[t.status] || ""}`}>{t.status}</span>
              {t.stage && t.stage !== t.status && <span className="chip">stage: {t.stage}</span>}
              <span className={`chip ${PRIORITY_CLS[t.priority] || ""}`}>prioritas: {t.priority}</span>
              {t.delegation_mode && t.delegation_mode !== "auto" && (
                <span className="chip text-violet-200">delegasi: {t.delegation_mode}</span>
              )}
              <span className="chip">
                {t.agent_avatar || "🤖"} {t.agent_name || "belum ditugaskan"}
              </span>
              {t.agent_role && <span className="chip">{t.agent_role}</span>}
              {t.deadline && (
                <span className={`chip ${overdue ? "text-rose-200 border-rose-500/40" : ""}`}>
                  📅 {fmtDate(t.deadline, false)}
                  {overdue ? " · terlambat" : ""}
                </span>
              )}
              {elapsed != null && <span className="chip text-sky-200">⏱️ berjalan {elapsed}s</span>}
              {!active && t.duration_ms != null && <span className="chip">⏱️ {fmtDuration(t.duration_ms)}</span>}
              <span className="chip">🔢 {t.token_usage || 0} token</span>
              <span className="chip">retry {t.retry_count || 0}/{t.max_retries ?? "-"}</span>
              {t.approval_required ? (
                <span className={`chip ${approvalPending ? "text-amber-200 border-amber-500/40" : ""}`}>
                  approval: {t.approval_status || "pending"}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 lg:max-w-sm lg:justify-end">
            {approvalPending && (
              <>
                <button className="btn-primary btn-sm" disabled={busy} onClick={() => approve(true)}>
                  ✅ Setujui
                </button>
                <button className="btn-danger btn-sm" disabled={busy} onClick={() => approve(false)}>
                  ⛔ Tolak
                </button>
              </>
            )}
            {(t.status === "failed" || t.status === "cancelled") && (
              <button className="btn btn-sm" disabled={busy} onClick={retry}>
                🔁 Ulangi
              </button>
            )}
            {editable && (
              <button className="btn btn-sm" disabled={busy} onClick={openEdit}>
                ✏️ Edit
              </button>
            )}
            {active && (
              <button className="btn-danger btn-sm" disabled={busy} onClick={cancel}>
                ✖ Batalkan
              </button>
            )}
            {TERMINAL.has(t.status) && (
              <button className="btn-danger btn-sm" disabled={busy} onClick={remove}>
                🗑️ Hapus
              </button>
            )}
          </div>
        </div>

        {actionError && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {actionError}
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="card p-4">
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

          <div className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="label mb-0">Hasil</div>
              <div className="flex flex-wrap gap-2">
                {t.result && (
                  <button className="btn btn-sm" onClick={copyResult}>
                    📋 Salin
                  </button>
                )}
                {t.artifact_path && (
                  <a className="btn btn-sm" href={api.artifactUrl(t.id)} download>
                    ⬇ Unduh hasil
                  </a>
                )}
              </div>
            </div>
            {t.result ? (
              <div className="md mt-3 max-h-[520px] overflow-auto rounded-lg border border-edge bg-ink/40 p-3 text-xs text-slate-200">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.result}</ReactMarkdown>
              </div>
            ) : (
              <div className="mt-3 rounded-lg border border-dashed border-edge p-4 text-center text-xs text-slate-500">
                {active ? "Hasil belum tersedia; tugas masih diproses." : "Belum ada hasil untuk tugas ini."}
              </div>
            )}
            {t.artifact_path && (
              <div className="mt-2 break-all text-[11px] text-slate-500">📄 {t.artifact_path}</div>
            )}
          </div>

          {data.children.length > 0 && (
            <div className="card p-4">
              <div className="label">Subtask ({data.children.length})</div>
              <div className="space-y-1.5">
                {data.children.map((child) => (
                  <Link
                    key={child.id}
                    to={`/tasks/${child.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-ink/30 px-3 py-2 text-xs transition hover:border-brand/50 hover:bg-panel2/40"
                  >
                    <span className="min-w-0 truncate text-slate-200">
                      #{child.id} {child.title}
                    </span>
                    <span className={`chip ${STATUS_CLS[child.status] || ""}`}>{child.status}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="label mb-0">Komentar & Instruksi ({comments.length})</div>
            </div>
            <div className="mt-2 space-y-2">
              {comments.map((comment: TaskComment) => {
                const owner = comment.author_type === "owner";
                const author = comment.author_agent_name || (owner ? comment.author_user || "Owner" : "Sistem");
                const avatar = comment.author_agent_avatar || (owner ? "👤" : "🤖");
                return (
                  <div key={comment.id} className="rounded-lg border border-edge bg-ink/40 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {avatar} <span className="text-slate-300">{author}</span>
                        <span className="ml-2 rounded-full border border-edge px-1.5 py-0.5">{comment.author_type}</span>
                      </span>
                      <span>{fmtDate(comment.created_at)}</span>
                    </div>
                    <div className="mt-1.5 whitespace-pre-wrap text-slate-300">{comment.body}</div>
                  </div>
                );
              })}
              {comments.length === 0 && (
                <div className="rounded-lg border border-dashed border-edge p-3 text-center text-xs text-slate-500">
                  Belum ada komentar.
                </div>
              )}
            </div>

            <div className="mt-3 border-t border-edge pt-3">
              <label className="label">Tambah komentar atau instruksi</label>
              <textarea
                className="input min-h-[92px]"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Tulis catatan untuk tim, atau instruksi tambahan untuk tugas ini..."
              />
              <label className="mt-2 flex items-start gap-2 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={applyInstruction}
                  onChange={(e) => setApplyInstruction(e.target.checked)}
                />
                <span>
                  Terapkan instruksi ke deskripsi bila tugas belum berjalan.
                  {!canApplyInstruction && " Tugas saat ini hanya menerima komentar."}
                </span>
              </label>
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                <button className="btn btn-sm" disabled={busy || !commentText.trim()} onClick={submitComment}>
                  💬 Kirim komentar
                </button>
                <button
                  className="btn-primary btn-sm"
                  disabled={busy || !commentText.trim()}
                  onClick={submitInstruction}
                >
                  📌 Kirim instruksi
                </button>
              </div>
            </div>
          </div>

          <div className="card p-4">
            <div className="label">Timeline ({data.events.length})</div>
            <div className="space-y-2">
              {data.events.map((event) => (
                <div key={event.id} className="flex gap-2 text-xs">
                  <span className="w-5 shrink-0 text-center">{EVENT_ICON[event.type] || "•"}</span>
                  <span className="w-28 shrink-0 text-slate-600">{fmtDate(event.created_at)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`chip ${event.type === "failed" || event.type === "error" ? "text-rose-200" : ""}`}>
                        {event.type}
                      </span>
                      {event.agent_name && <span className="text-[11px] text-slate-500">{event.agent_name}</span>}
                      {event.tokens != null && <span className="text-[11px] text-slate-600">{event.tokens} token</span>}
                      {event.duration_ms != null && (
                        <span className="text-[11px] text-slate-600">{fmtDuration(event.duration_ms)}</span>
                      )}
                    </div>
                    <div className="mt-1 whitespace-pre-wrap break-words text-slate-300">{event.message}</div>
                  </div>
                </div>
              ))}
              {data.events.length === 0 && <div className="text-xs text-slate-500">Belum ada event.</div>}
            </div>
          </div>

          {data.messages.length > 0 && (
            <div className="card p-4">
              <div className="label">Pesan & Handoff ({data.messages.length})</div>
              <div className="space-y-2">
                {data.messages.map((message) => (
                  <div key={message.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {message.from_name || "Owner"} → {message.to_name || "-"}
                      </span>
                      <span>{fmtDate(message.created_at)}</span>
                    </div>
                    <div className="md mt-1 text-slate-300">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          {editable && (
            <div className="card p-4">
              <div className="label">Kelola tugas</div>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-sm" disabled={busy} onClick={openEdit}>
                  ✏️ Edit detail
                </button>
                {(t.status === "failed" || t.status === "cancelled") && (
                  <button className="btn btn-sm" disabled={busy} onClick={retry}>
                    🔁 Ulangi
                  </button>
                )}
                {active && (
                  <button className="btn-danger btn-sm" disabled={busy} onClick={cancel}>
                    ✖ Batalkan
                  </button>
                )}
                {TERMINAL.has(t.status) && (
                  <button className="btn-danger btn-sm" disabled={busy} onClick={remove}>
                    🗑️ Hapus
                  </button>
                )}
              </div>
              {assignable && (
                <div className="mt-3 border-t border-edge pt-3">
                  <label className="label">Pindahkan ke agen</label>
                  <select className="input" value={assignId} onChange={(e) => setAssignId(e.target.value)}>
                    <option value="">Pilih agen aktif...</option>
                    {agents
                      .filter((agent) => Number(agent.is_active))
                      .map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name} — {agent.job_title}
                        </option>
                      ))}
                  </select>
                  <button
                    className="btn btn-sm mt-2 w-full"
                    disabled={busy || !assignId || Number(assignId) === t.assigned_agent_id}
                    onClick={assign}
                  >
                    Pindahkan tugas
                  </button>
                  {assignedAgent && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Saat ini: {assignedAgent.name} ({assignedAgent.job_title}). Approval akan diminta ulang bila perlu.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {editOpen && edit && (
            <div className="card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="label mb-0">Edit tugas</div>
                <button className="btn btn-sm" disabled={busy} onClick={() => setEditOpen(false)}>
                  ✕
                </button>
              </div>
              <div className="mt-3 space-y-3">
                <div>
                  <label className="label">Judul</label>
                  <input
                    className="input"
                    value={edit.title}
                    onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label">Deskripsi</label>
                  <textarea
                    className="input min-h-[120px]"
                    value={edit.description}
                    onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="label">Prioritas</label>
                    <select
                      className="input"
                      value={edit.priority}
                      onChange={(e) => setEdit({ ...edit, priority: e.target.value })}
                    >
                      <option value="low">low</option>
                      <option value="normal">normal</option>
                      <option value="high">high</option>
                      <option value="urgent">urgent</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Deadline</label>
                    <input
                      type="date"
                      className="input"
                      value={edit.deadline}
                      onChange={(e) => setEdit({ ...edit, deadline: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="label">Delegasi</label>
                    <select
                      className="input"
                      value={edit.delegation_mode}
                      onChange={(e) => setEdit({ ...edit, delegation_mode: e.target.value })}
                      disabled={assignedAgent?.slug !== "ceo"}
                    >
                      <option value="auto">auto</option>
                      <option value="single">single</option>
                      <option value="all">all</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Max retry</label>
                    <select
                      className="input"
                      value={edit.max_retries}
                      onChange={(e) => setEdit({ ...edit, max_retries: Number(e.target.value) })}
                    >
                      {[0, 1, 2, 3, 4, 5].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {assignedAgent?.slug !== "ceo" && (
                  <p className="text-[11px] text-slate-500">Mode delegasi hanya berlaku bila tugas ditugaskan ke CEO.</p>
                )}
                <div className="flex justify-end gap-2">
                  <button className="btn btn-sm" disabled={busy} onClick={() => setEditOpen(false)}>
                    Batal
                  </button>
                  <button className="btn-primary btn-sm" disabled={busy || !edit.title.trim()} onClick={saveEdit}>
                    {busy ? "Menyimpan..." : "Simpan"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="card p-4">
            <div className="label">Detail</div>
            <MetaRow label="Stage">{t.stage || t.status}</MetaRow>
            <MetaRow label="Dibuat">{fmtDate(t.created_at)}</MetaRow>
            <MetaRow label="Diperbarui">{fmtDate(t.updated_at)}</MetaRow>
            <MetaRow label="Mulai">{fmtDate(t.started_at)}</MetaRow>
            <MetaRow label="Selesai">{fmtDate(t.finished_at)}</MetaRow>
            <MetaRow label="Deadline">
              <span className={overdue ? "text-rose-200" : ""}>{fmtDate(t.deadline, false)}</span>
            </MetaRow>
            <MetaRow label="Verifikasi">{t.verification_status || "unverified"}</MetaRow>
            <MetaRow label="Token">{t.token_usage || 0}</MetaRow>
            <MetaRow label="Durasi">{fmtDuration(t.duration_ms)}</MetaRow>
            <MetaRow label="Retry">
              {t.retry_count || 0} / {t.max_retries ?? "-"}
            </MetaRow>
          </div>

          {t.approval_required ? (
            <div className="card p-4">
              <div className="label">Approval</div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="chip">{t.approval_status || "pending"}</span>
                {data.approval?.requested_by && <span className="text-slate-500">oleh {data.approval.requested_by}</span>}
              </div>
              {data.approval && (
                <div className="mt-2 space-y-1 text-[11px] text-slate-500">
                  <div>Diminta: {fmtDate(data.approval.created_at)}</div>
                  {data.approval.decided_by && (
                    <div>
                      Diputuskan: {data.approval.decided_by} · {fmtDate(data.approval.decided_at)}
                    </div>
                  )}
                </div>
              )}
              {approvalPending && (
                <div className="mt-3 flex gap-2">
                  <button className="btn-primary btn-sm flex-1" disabled={busy} onClick={() => approve(true)}>
                    ✅ Setujui
                  </button>
                  <button className="btn-danger btn-sm flex-1" disabled={busy} onClick={() => approve(false)}>
                    ⛔ Tolak
                  </button>
                </div>
              )}
            </div>
          ) : null}

          <div className="card p-4">
            <div className="label">Kolaborator ({collaborators.length})</div>
            <div className="space-y-2">
              {collaborators.map((person) => (
                <div key={person.agent_id} className="flex items-start gap-2 text-xs">
                  <span className="text-base">{person.avatar || "🤖"}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-200">{person.name}</span>
                      <span className="chip">{person.role}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">{person.job_title}</div>
                  </div>
                </div>
              ))}
              {collaborators.length === 0 && <div className="text-xs text-slate-500">Belum ada kolaborator.</div>}
            </div>
          </div>

          <div className="card p-4">
            <div className="label">Artefak ({artifacts.length})</div>
            <div className="space-y-2">
              {artifacts.map((artifact: TaskArtifact) => (
                <div key={artifact.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-slate-200">
                        v{artifact.version} · {artifact.filename}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1 text-[10px] text-slate-500">
                        <span>{artifact.mime_type}</span>
                        <span>· {fmtBytes(artifact.size_bytes)}</span>
                        <span>· {fmtDate(artifact.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {PREVIEWABLE.has(artifact.mime_type) && (
                        <a
                          className="btn btn-sm"
                          href={api.artifactPreviewUrl(artifact.id)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          👁
                        </a>
                      )}
                      <a className="btn btn-sm" href={api.artifactDownloadUrl(artifact.id)} download>
                        ⬇
                      </a>
                    </div>
                  </div>
                </div>
              ))}
              {artifacts.length === 0 && <div className="text-xs text-slate-500">Belum ada artefak.</div>}
            </div>
          </div>

          <div className="card p-4">
            <div className="label">Lampiran ({attachments.length})</div>
            <FileUploader
              taskId={taskId}
              initialAttachments={attachments}
              onUploadComplete={(updated) => setAttachments(updated)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

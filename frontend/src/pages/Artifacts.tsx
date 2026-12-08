import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useStore } from "../store";
import type { TaskArtifact } from "../types";

const PAGE = 60;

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

const MIME_OPTIONS = [
  { value: "", label: "Semua tipe" },
  { value: "text/markdown", label: "Markdown" },
  { value: "text/plain", label: "Teks" },
  { value: "text/csv", label: "CSV" },
  { value: "application/json", label: "JSON" },
  { value: "image/png", label: "PNG" },
  { value: "image/jpeg", label: "JPEG" },
  { value: "image/webp", label: "WebP" },
  { value: "image/gif", label: "GIF" },
  { value: "application/pdf", label: "PDF" },
  { value: "application/octet-stream", label: "Lainnya" },
];

function fmtDate(value?: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

function fmtBytes(size?: number | null) {
  const value = Number(size || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function mimeKind(mime: string) {
  if (mime === "text/markdown") return "markdown";
  if (mime === "application/json") return "json";
  if (mime === "text/csv") return "csv";
  if (mime.startsWith("text/")) return "text";
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  return "file";
}

function mimeIcon(mime: string) {
  return { markdown: "📝", json: "🧩", csv: "📊", text: "📄", image: "🖼️", pdf: "📕", file: "📦" }[
    mimeKind(mime)
  ];
}

function shortSha(value?: string | null) {
  if (!value) return "-";
  return `${value.slice(0, 12)}…${value.slice(-6)}`;
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-edge/50 py-1.5 text-xs last:border-0">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 break-all text-right text-slate-300">{children}</span>
    </div>
  );
}

function ArtifactPreview({ artifact, onClose }: { artifact: TaskArtifact; onClose: () => void }) {
  const pushNotif = useStore((s) => s.pushNotif);
  const kind = mimeKind(artifact.mime_type);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(kind === "markdown" || kind === "json" || kind === "csv" || kind === "text");
  const [error, setError] = useState("");
  const [imageError, setImageError] = useState(false);
  const previewUrl = api.artifactPreviewUrl(artifact.id);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!["markdown", "json", "csv", "text"].includes(kind)) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(previewUrl, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          window.dispatchEvent(new Event("zavro:unauthorized"));
          throw new Error("Belum login.");
        }
        const text = await response.text();
        if (!response.ok) {
          let detail = text;
          try {
            const parsed = JSON.parse(text);
            detail = parsed.detail || parsed.message || text;
          } catch {
            /* keep raw text */
          }
          throw new Error(detail || `HTTP ${response.status}`);
        }
        if (kind === "json") {
          try {
            return JSON.stringify(JSON.parse(text), null, 2);
          } catch {
            return text;
          }
        }
        return text;
      })
      .then((text) => setContent(text))
      .catch((e: any) => {
        if (e.name !== "AbortError") setError(e.message || "Gagal memuat pratinjau.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [artifact.id, kind, previewUrl]);

  const copySha = async () => {
    if (!artifact.sha256) return;
    try {
      await navigator.clipboard.writeText(artifact.sha256);
      pushNotif("success", "SHA-256 disalin.");
    } catch {
      pushNotif("error", "Gagal menyalin SHA-256.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/75 p-3 md:p-8"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-5xl p-4 md:p-5"
        role="dialog"
        aria-modal="true"
        aria-label={`Pratinjau ${artifact.filename}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xl">{mimeIcon(artifact.mime_type)}</span>
              <h2 className="break-all text-base font-bold text-white">{artifact.filename}</h2>
              <span className="chip">v{artifact.version}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-slate-500">
              <span>{artifact.mime_type}</span>
              <span>· {fmtBytes(artifact.size_bytes)}</span>
              <span>· {fmtDate(artifact.created_at)}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-sm" href={previewUrl} target="_blank" rel="noreferrer">
              ↗ Buka tab
            </a>
            <a className="btn btn-sm" href={api.artifactDownloadUrl(artifact.id)} download>
              ⬇ Unduh
            </a>
            <button className="btn btn-sm" onClick={onClose} aria-label="Tutup pratinjau">
              ✕
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_260px]">
          <div className="min-h-[320px] overflow-hidden rounded-lg border border-edge bg-ink/50">
            {error ? (
              <div className="p-4 text-sm text-rose-200">{error}</div>
            ) : kind === "image" ? (
              imageError ? (
                <div className="p-4 text-sm text-rose-200">Gambar tidak dapat dimuat; coba unduh.</div>
              ) : (
                <div className="grid min-h-[320px] place-items-center p-3">
                  <img
                    src={previewUrl}
                    alt={artifact.filename}
                    className="max-h-[68vh] max-w-full rounded-lg object-contain"
                    onError={() => setImageError(true)}
                  />
                </div>
              )
            ) : kind === "pdf" ? (
              <iframe src={previewUrl} title={artifact.filename} className="h-[68vh] w-full bg-white" />
            ) : loading ? (
              <div className="animate-pulse p-4 text-sm text-slate-500">Memuat pratinjau...</div>
            ) : kind === "markdown" ? (
              <div className="md max-h-[68vh] overflow-auto p-4 text-sm text-slate-200">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
              </div>
            ) : (
              <pre className="max-h-[68vh] overflow-auto whitespace-pre-wrap break-words p-4 text-xs text-slate-300">
                {content || "(file kosong)"}
              </pre>
            )}
          </div>

          <div className="space-y-3">
            <div className="card bg-ink/40 p-3">
              <div className="label">Metadata</div>
              <Meta label="Tugas">
                <Link to={`/tasks/${artifact.task_id}`} className="text-amber-300 hover:underline">
                  #{artifact.task_id} {artifact.task_title || ""}
                </Link>
              </Meta>
              <Meta label="Status tugas">{artifact.task_status || "-"}</Meta>
              <Meta label="Agen">
                {artifact.agent_avatar || "🤖"} {artifact.agent_name || "-"}
              </Meta>
              <Meta label="Versi">v{artifact.version}</Meta>
              <Meta label="Ukuran">{fmtBytes(artifact.size_bytes)}</Meta>
              <Meta label="Dibuat">{fmtDate(artifact.created_at)}</Meta>
              <Meta label="Path">{artifact.stored_path}</Meta>
            </div>

            <div className="card bg-ink/40 p-3">
              <div className="label">SHA-256</div>
              <div className="break-all rounded-lg border border-edge bg-ink/60 p-2 text-[10px] text-slate-400">
                {artifact.sha256 || "-"}
              </div>
              {artifact.sha256 && (
                <button className="btn btn-sm mt-2 w-full" onClick={copySha}>
                  📋 Salin SHA-256
                </button>
              )}
              <div className="mt-1 text-[10px] text-slate-600">Ringkas: {shortSha(artifact.sha256)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Artifacts() {
  const agents = useStore((s) => s.agents);
  const loadAgents = useStore((s) => s.loadAgents);
  const revision = useStore((s) => s.revision);
  const [artifacts, setArtifacts] = useState<TaskArtifact[]>([]);
  const [q, setQ] = useState("");
  const [agentId, setAgentId] = useState("");
  const [mime, setMime] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<TaskArtifact | null>(null);
  const artifactsRef = useRef<TaskArtifact[]>([]);
  const requestSeq = useRef(0);

  useEffect(() => {
    artifactsRef.current = artifacts;
  }, [artifacts]);

  const load = useCallback(
    async (reset = true) => {
      const seq = ++requestSeq.current;
      if (reset) setLoading(true);
      else setLoadingMore(true);
      try {
        const rows = await api.artifacts({
          q: q.trim() || undefined,
          agent_id: agentId ? Number(agentId) : undefined,
          mime: mime || undefined,
          limit: PAGE,
          offset: reset ? 0 : artifactsRef.current.length,
        });
        if (seq !== requestSeq.current) return;
        setArtifacts((prev) => {
          if (reset) return rows;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...rows.filter((item) => !seen.has(item.id))];
        });
        setHasMore(rows.length === PAGE);
        setError("");
      } catch (e: any) {
        if (seq === requestSeq.current) setError(e.message || "Gagal memuat artefak.");
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [q, agentId, mime]
  );

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  useEffect(() => {
    const timer = setTimeout(() => load(true), 250);
    return () => clearTimeout(timer);
  }, [q, agentId, mime, revision, load]);

  const loadMore = async () => {
    if (loadingMore) return;
    await load(false);
  };

  const clearFilters = () => {
    setQ("");
    setAgentId("");
    setMime("");
  };

  const totalBytes = artifacts.reduce((sum, item) => sum + Number(item.size_bytes || 0), 0);
  const previewable = artifacts.filter((item) => PREVIEWABLE.has(item.mime_type)).length;
  const filtered = Boolean(q.trim() || agentId || mime);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Artifact Manager</h1>
          <p className="text-xs text-slate-500">
            Semua hasil tugas dalam satu tempat: pratinjau aman, unduh, dan telusuri versinya.
          </p>
        </div>
        <button className="btn btn-sm" onClick={() => load(true)} disabled={loading}>
          {loading ? "Memuat..." : "↻ Muat ulang"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        <span className="chip">📦 {artifacts.length} artefak dimuat</span>
        <span className="chip">👁️ {previewable} dapat dipratinjau</span>
        <span className="chip">💾 {fmtBytes(totalBytes)} total</span>
        {artifacts[0]?.created_at && <span className="chip">🕒 terbaru {fmtDate(artifacts[0].created_at)}</span>}
      </div>

      <div className="card p-3">
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_180px_180px_auto]">
          <input
            className="input"
            placeholder="Cari nama file atau judul tugas..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Semua agen</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.avatar} {agent.name}
              </option>
            ))}
          </select>
          <select className="input" value={mime} onChange={(e) => setMime(e.target.value)}>
            {MIME_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button className="btn btn-sm" onClick={clearFilters} disabled={!filtered}>
            Reset filter
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="space-y-2">
        {loading && artifacts.length === 0 ? (
          <div className="card animate-pulse p-6 text-sm text-slate-500">Memuat artefak...</div>
        ) : artifacts.length === 0 ? (
          <div className="card p-8 text-center">
            <div className="text-2xl">🗂️</div>
            <div className="mt-2 text-sm text-slate-300">Tidak ada artefak pada filter ini.</div>
            <div className="mt-1 text-xs text-slate-500">
              Artefak dibuat otomatis setelah tugas selesai dan menyimpan hasil.
            </div>
          </div>
        ) : (
          artifacts.map((artifact) => (
            <div
              key={artifact.id}
              className="card card-hover flex flex-col gap-3 p-3 md:flex-row md:items-center"
            >
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-edge bg-ink/60 text-xl">
                {mimeIcon(artifact.mime_type)}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    className="break-all text-left text-sm font-bold text-slate-100 hover:text-amber-200"
                    onClick={() => setSelected(artifact)}
                  >
                    {artifact.filename}
                  </button>
                  <span className="chip">v{artifact.version}</span>
                  <span className="chip">{fmtBytes(artifact.size_bytes)}</span>
                  {artifact.mime_type && <span className="chip text-slate-500">{artifact.mime_type}</span>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <Link to={`/tasks/${artifact.task_id}`} className="text-amber-300 hover:underline">
                    #{artifact.task_id} {artifact.task_title || "Tugas"}
                  </Link>
                  {artifact.task_status && <span className="chip">{artifact.task_status}</span>}
                  <span>
                    {artifact.agent_avatar || "🤖"} {artifact.agent_name || "-"}
                  </span>
                  <span>· {fmtDate(artifact.created_at)}</span>
                </div>
                <div className="mt-1 truncate text-[10px] text-slate-600" title={artifact.sha256 || ""}>
                  SHA-256 {shortSha(artifact.sha256)} · {artifact.stored_path}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                {PREVIEWABLE.has(artifact.mime_type) && (
                  <button className="btn btn-sm" onClick={() => setSelected(artifact)}>
                    👁 Pratinjau
                  </button>
                )}
                <a className="btn btn-sm" href={api.artifactDownloadUrl(artifact.id)} download>
                  ⬇ Unduh
                </a>
              </div>
            </div>
          ))
        )}
      </div>

      {hasMore && (
        <div className="text-center">
          <button className="btn btn-sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Memuat..." : "Muat lebih banyak"}
          </button>
        </div>
      )}

      {selected && <ArtifactPreview artifact={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

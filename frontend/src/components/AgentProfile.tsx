import { useEffect, useState } from "react";
import { api } from "../api";
import type { AgentProfileData } from "../types";
import StatusBadge from "./StatusBadge";

const TABS = ["Ringkasan", "Tugas", "Aktivitas", "Pesan", "Konfigurasi"] as const;

export default function AgentProfile({
  agentId,
  onClose,
  onChanged,
}: {
  agentId: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<AgentProfileData | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Ringkasan");
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<any>({});
  const [providers, setProviders] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const d = await api.agent(agentId);
    setData(d);
    setForm({
      name: d.agent.name,
      job_title: d.agent.job_title,
      avatar: d.agent.avatar,
      personality: d.agent.personality,
      system_prompt: d.agent.system_prompt,
      capabilities: d.agent.capabilities,
      provider_id: d.agent.provider_id,
      model: d.agent.model || "",
      memory_config: d.agent.memory_config,
    });
  };

  useEffect(() => {
    load();
    api.providers().then(setProviders).catch(() => {});
    api.models().then(setModels).catch(() => {});
  }, [agentId]);

  useEffect(() => {
    const allowed = models.filter(
      (m) => !form.provider_id || m.provider_id === form.provider_id
    );
    if (form.model && !allowed.some((m) => m.name === form.model)) {
      setForm({ ...form, model: "" });
    }
  }, [form.provider_id, models, form.model]);

  const allowedModels = models.filter(
    (m) => !form.provider_id || m.provider_id === form.provider_id
  );

  const save = async () => {
    setBusy(true);
    try {
      await api.updateAgent(agentId, form);
      await load();
      onChanged();
      setEditing(false);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    await api.toggleAgent(agentId);
    await load();
    onChanged();
  };

  if (!data) {
    return (
      <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4" onClick={onClose}>
        <div className="card p-6 text-sm text-slate-400">Memuat profil...</div>
      </div>
    );
  }

  const a = data.agent;
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/70 p-3 md:p-8" onClick={onClose}>
      <div className="card w-full max-w-3xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-4 border-b border-edge p-4">
          <div
            className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl text-3xl"
            style={{ background: `${a.dept_color || "#64748b"}22`, border: `1px solid ${a.dept_color || "#64748b"}66` }}
          >
            {a.avatar}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-white">{a.name}</h2>
              <StatusBadge status={a.status} />
              {!a.is_active && <span className="chip text-slate-400">nonaktif</span>}
            </div>
            <div className="text-sm text-slate-400">
              {a.job_title} · {a.dept_emoji} {a.dept_name}
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-slate-500">
              <span className="chip">🤖 {a.model || "model default"}</span>
              <span className="chip">🧠 {a.provider_name || "provider default"}</span>
              <span className="chip">📥 {a.active_tasks ?? 0} tugas aktif</span>
            </div>
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="flex gap-1 overflow-x-auto border-b border-edge px-3 py-2">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs ${
                tab === t ? "bg-amber-500/15 text-amber-200" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-4">
          {tab === "Ringkasan" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Selesai", data.stats.completed, "text-emerald-300"],
                  ["Gagal", data.stats.failed, "text-rose-300"],
                  ["Token", data.stats.tokens, "text-sky-300"],
                  ["Rata2 durasi", `${Math.round(data.stats.avg_duration_ms / 100) / 10}s`, "text-amber-300"],
                ].map(([k, v, c]) => (
                  <div key={k as string} className="rounded-lg border border-edge bg-ink/50 p-3">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500">{k}</div>
                    <div className={`text-lg font-bold ${c}`}>{v}</div>
                  </div>
                ))}
              </div>
              <div>
                <div className="label">Kepribadian</div>
                <p className="rounded-lg border border-edge bg-ink/40 p-3 text-sm text-slate-300">{a.personality || "-"}</p>
              </div>
              <div>
                <div className="label">Kapabilitas (multifungsi)</div>
                <div className="flex flex-wrap gap-1.5">
                  {(a.capabilities || "").split(",").filter(Boolean).map((c) => (
                    <span key={c} className="chip text-slate-300">
                      {c.trim()}
                    </span>
                  ))}
                </div>
              </div>
              {a.current_task_id && (
                <div className="chip text-amber-200">🎯 Sedang mengerjakan tugas #{a.current_task_id}</div>
              )}
            </div>
          )}

          {tab === "Tugas" && (
            <div className="space-y-2">
              {data.tasks.length === 0 && <div className="text-sm text-slate-500">Belum ada tugas.</div>}
              {data.tasks.map((t) => (
                <div key={t.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-200">
                      #{t.id} {t.title}
                    </span>
                    <span className="chip">{t.status}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {t.priority} · {t.duration_ms ? `${Math.round(t.duration_ms / 1000)}s` : "-"} · {t.token_usage} token
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "Aktivitas" && (
            <div className="space-y-2">
              {data.logs.length === 0 && <div className="text-sm text-slate-500">Belum ada aktivitas.</div>}
              {data.logs.map((l) => (
                <div key={l.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`chip ${l.level === "error" ? "text-rose-300" : l.level === "warning" ? "text-amber-300" : "text-slate-300"}`}>
                      {l.level}
                    </span>
                    <span className="text-slate-500">{new Date(l.created_at).toLocaleString("id-ID")}</span>
                  </div>
                  <div className="mt-1 text-slate-300">{l.message}</div>
                </div>
              ))}
            </div>
          )}

          {tab === "Pesan" && (
            <div className="space-y-2">
              {data.messages.length === 0 && <div className="text-sm text-slate-500">Belum ada pesan.</div>}
              {data.messages.map((m) => (
                <div key={m.id} className="rounded-lg border border-edge bg-ink/40 p-2 text-xs">
                  <div className="text-slate-500">
                    {m.from_name || "Owner"} → {m.to_name || "-"} · {new Date(m.created_at).toLocaleString("id-ID")}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap text-slate-300">{m.content}</div>
                </div>
              ))}
            </div>
          )}

          {tab === "Konfigurasi" && (
            <div className="space-y-3">
              {!editing ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <div className="label">Model</div>
                      <div className="text-sm text-slate-300">{a.model || "(default)"}</div>
                    </div>
                    <div>
                      <div className="label">Provider</div>
                      <div className="text-sm text-slate-300">{a.provider_name || "(default)"}</div>
                    </div>
                  </div>
                  <div>
                    <div className="label">System Prompt</div>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-edge bg-ink/50 p-3 text-xs text-slate-300">
                      {a.system_prompt || "-"}
                    </pre>
                  </div>
                  <div>
                    <div className="label">Memory Config</div>
                    <pre className="rounded-lg border border-edge bg-ink/50 p-3 text-xs text-slate-300">{a.memory_config}</pre>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-primary" onClick={() => setEditing(true)}>
                      ✏️ Edit Profil
                    </button>
                    <button className={a.is_active ? "btn-danger" : "btn"} onClick={toggle}>
                      {a.is_active ? "⛔ Nonaktifkan" : "✅ Aktifkan"}
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label">Nama</label>
                      <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    </div>
                    <div>
                      <label className="label">Jabatan</label>
                      <input className="input" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
                    </div>
                    <div>
                      <label className="label">Provider</label>
                      <select
                        className="input"
                        value={form.provider_id || ""}
                        onChange={(e) => setForm({ ...form, provider_id: e.target.value ? Number(e.target.value) : null })}
                      >
                        <option value="">(default)</option>
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="label">Model</label>
                      <select className="input" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
                        <option value="">(default)</option>
                        {allowedModels.map((m) => (
                          <option key={m.id} value={m.name}>
                            {m.name} {m.installed ? "" : "(belum terpasang)"}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="label">Kepribadian</label>
                    <textarea className="input min-h-[60px]" value={form.personality} onChange={(e) => setForm({ ...form, personality: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">Kapabilitas (pisahkan koma)</label>
                    <input className="input" value={form.capabilities} onChange={(e) => setForm({ ...form, capabilities: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">System Prompt</label>
                    <textarea className="input min-h-[120px]" value={form.system_prompt} onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} />
                  </div>
                  <div>
                    <label className="label">Memory Config (JSON)</label>
                    <input className="input" value={form.memory_config} onChange={(e) => setForm({ ...form, memory_config: e.target.value })} />
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-primary" onClick={save} disabled={busy}>
                      {busy ? "Menyimpan..." : "Simpan"}
                    </button>
                    <button className="btn" onClick={() => setEditing(false)}>
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

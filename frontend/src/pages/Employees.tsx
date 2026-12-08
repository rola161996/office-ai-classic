import { useEffect, useState } from "react";
import { api } from "../api";
import AgentProfile from "../components/AgentProfile";
import StatusBadge from "../components/StatusBadge";
import { useStore } from "../store";
import type { Department, Provider } from "../types";

export default function Employees() {
  const agents = useStore((s) => s.agents);
  const loadAgents = useStore((s) => s.loadAgents);
  const pushNotif = useStore((s) => s.pushNotif);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [form, setForm] = useState<any>({
    name: "",
    slug: "",
    department_id: 0,
    job_title: "",
    avatar: "🧑‍💼",
    personality: "",
    system_prompt: "",
    capabilities: "",
    provider_id: null,
    model: "",
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadAgents();
    api.departments().then((d) => {
      setDepartments(d);
      setForm((f: any) => ({ ...f, department_id: f.department_id || d[0]?.id }));
    });
    api.providers().then(setProviders).catch(() => {});
    api.models().then(setModels).catch(() => {});
  }, [loadAgents]);

  useEffect(() => {
    const allowed = models.filter(
      (m) => !form.provider_id || m.provider_id === form.provider_id
    );
    if (form.model && !allowed.some((m) => m.name === form.model)) {
      setForm((prev: any) => ({ ...prev, model: "" }));
    }
  }, [form.provider_id, models, form.model]);

  const allowedModels = models.filter(
    (m) => !form.provider_id || m.provider_id === form.provider_id
  );

  const create = async () => {
    if (!form.name || !form.slug || !form.job_title) {
      alert("Nama, slug, dan jabatan wajib diisi.");
      return;
    }
    setBusy(true);
    try {
      await api.createAgent({ ...form, memory_config: '{"window":12,"notes":true}', is_active: 1 });
      await loadAgents();
      setCreating(false);
      setForm({ ...form, name: "", slug: "", job_title: "", personality: "", system_prompt: "", capabilities: "", model: "" });
      pushNotif("success", "Karyawan baru ditambahkan.");
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const removeAgent = async (id: number, name: string) => {
    if (!window.confirm(`Yakin ingin memecat ${name}? Tindakan ini tidak dapat dibatalkan.`)) return;
    setDeleting(id);
    try {
      await api.deleteAgent(id);
      await loadAgents();
      setDeleteConfirmId(null);
      pushNotif("warning", `${name} telah dipecat dari kantor.`);
    } catch (e: any) {
      alert(e.message || "Gagal menghapus karyawan.");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-white">Employee Management</h1>
          <p className="text-xs text-slate-500">Semua karyawan multifungsi; departemen = keahlian utama.</p>
        </div>
        <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
          + Karyawan
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {agents.map((a) => (
          <div key={a.id} className="card card-hover cursor-pointer p-3" onClick={() => setSelected(a.id)}>
            <div className="flex items-start gap-3">
              <div
                className="grid h-12 w-12 place-items-center rounded-xl text-2xl"
                style={{ background: `${a.dept_color}22`, border: `1px solid ${a.dept_color}55` }}
              >
                {a.avatar}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold text-white">{a.name}</div>
                <div className="truncate text-[11px] text-slate-400">{a.job_title}</div>
                <div className="mt-1 text-[10px] text-slate-500">
                  {a.dept_emoji} {a.dept_name}
                </div>
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <StatusBadge status={a.status} small />
              <span className="text-[10px] text-slate-500">{a.active_tasks ?? 0} aktif</span>
              <button
                className="btn btn-xs text-rose-400 hover:bg-rose-500/20"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteConfirmId(a.id);
                }}
                disabled={deleting === a.id || a.slug === "ceo"}
                title={a.slug === "ceo" ? "CEO/Orchestrator tidak bisa dihapus" : "Pecat karyawan"}
              >
                ✕
              </button>
            </div>
            <div className="mt-2 truncate text-[10px] text-slate-500">🤖 {a.model || "model default"}</div>
            {deleteConfirmId === a.id && (
              <div className="mt-1 flex gap-1">
                <button
                  className="btn btn-xs btn-primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeAgent(a.id, a.name);
                  }}
                  disabled={deleting === a.id}
                >
                  Yakin pecat?
                </button>
                <button
                  className="btn btn-xs text-slate-400"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteConfirmId(null);
                  }}
                >
                  Batal
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {selected && (
        <AgentProfile agentId={selected} onClose={() => setSelected(null)} onChanged={() => loadAgents()} />
      )}

      {creating && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/70 p-3 md:p-8" onClick={() => setCreating(false)}>
          <div className="card w-full max-w-lg p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Karyawan Baru</h3>
              <button className="btn btn-sm" onClick={() => setCreating(false)}>
                ✕
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Nama</label>
                  <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <label className="label">Slug (unik)</label>
                  <input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="mis. writer" />
                </div>
                <div>
                  <label className="label">Departemen</label>
                  <select className="input" value={form.department_id} onChange={(e) => setForm({ ...form, department_id: Number(e.target.value) })}>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.emoji} {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">Jabatan</label>
                  <input className="input" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
                </div>
                <div>
                  <label className="label">Avatar (emoji)</label>
                  <input className="input" value={form.avatar} onChange={(e) => setForm({ ...form, avatar: e.target.value })} />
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
                    <select
                      className="input"
                      value={form.model}
                      onChange={(e) => setForm({ ...form, model: e.target.value })}
                    >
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
                  <label className="label">Kapabilitas (koma)</label>
                <input className="input" value={form.capabilities} onChange={(e) => setForm({ ...form, capabilities: e.target.value })} placeholder="research, writing, analysis" />
              </div>
              <div>
                <label className="label">Kepribadian</label>
                <textarea className="input min-h-[60px]" value={form.personality} onChange={(e) => setForm({ ...form, personality: e.target.value })} />
              </div>
              <div>
                <label className="label">System Prompt (keahlian utama)</label>
                <textarea className="input min-h-[100px]" value={form.system_prompt} onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2">
                <button className="btn" onClick={() => setCreating(false)}>
                  Batal
                </button>
                <button className="btn-primary" onClick={create} disabled={busy}>
                  {busy ? "Menyimpan..." : "Simpan"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

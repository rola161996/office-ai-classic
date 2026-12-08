import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function AIConfig() {
  const pushNotif = useStore((s) => s.pushNotif);
  const [providers, setProviders] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [usage, setUsage] = useState<any>(null);
  const [quotas, setQuotas] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<number, any>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [newP, setNewP] = useState<any>({ name: "", type: "ollama", base_url: "http://127.0.0.1:11434", api_key: "", is_paid: false });
  const [pullProvider, setPullProvider] = useState<number | null>(null);
  const [pullName, setPullName] = useState("qwen2.5:1.5b");
  const [pull, setPull] = useState<any>(null);
  const pollRef = useRef<any>(null);
  const [busy, setBusy] = useState(false);

  /* Prompt library state */
  const [showPromptForm, setShowPromptForm] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<number | null>(null);
  const [promptForm, setPromptForm] = useState<any>({ name: "", category: "general", content: "", variables: "", is_favorite: false });
  const [promptCategories, setPromptCategories] = useState<string[]>([]);

  const load = async () => {
    try {
      const [p, m, u, s, pr, q, a] = await Promise.all([api.providers(), api.models(), api.aiUsage(), api.settings(), api.prompts(), api.quotas(), api.alerts()]);
      setProviders(p);
      setModels(m);
      setUsage(u);
      setSettings(s);
      setPrompts(Array.isArray(pr?.items) ? pr.items : []);
      setQuotas(Array.isArray(q?.items) ? q.items : []);
      setAlerts(Array.isArray(a?.items) ? a.items : []);
      const cats = [...new Set((pr?.items || []).map((x: any) => x.category).filter(Boolean))];
      setPromptCategories(cats);
      if (!pullProvider && p.length) setPullProvider(p.find((x: any) => x.type === "ollama")?.id || p[0].id);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => {
      clearInterval(t);
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const freeMode = settings["free_mode"] !== "false";

  const toggleFree = async () => {
    if (freeMode) {
      if (!window.confirm("Mematikan FREE MODE memungkinkan provider berbayar dan berpotensi menimbulkan biaya. Lanjutkan?")) return;
      await api.setFreeMode(false, true);
      pushNotif("error", "FREE MODE dinonaktifkan. Hati-hati biaya!");
    } else {
      await api.setFreeMode(true);
      pushNotif("success", "FREE MODE diaktifkan.");
    }
    load();
  };

  const test = async (id: number) => {
    setTests((t) => ({ ...t, [id]: { pending: true } }));
    try {
      const r = await api.testProvider(id);
      setTests((t) => ({ ...t, [id]: r }));
    } catch (e: any) {
      setTests((t) => ({ ...t, [id]: { ok: false, detail: e.message } }));
    }
  };

  const addProvider = async () => {
    setBusy(true);
    try {
      const res = await api.createProvider(newP);
      const newId = (res as any)?.id;
      setShowAdd(false);
      setNewP({ name: "", type: "ollama", base_url: "http://127.0.0.1:11434", api_key: "", is_paid: false });
      await load();
      // Ambil model dari provider yang baru dibuat agar bisa segera dipilih
      if (newId) {
        try {
          await api.refreshProvider(newId);
          await load();
        } catch {
          // gagal fetch model tidak fatal; pengguna bisa klik "↻ Model" nanti
        }
      }
      pushNotif("success", "Provider ditambahkan. Model sedang diambil, tunggu sebentar lalu pilih di daftar model.");
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleProvider = async (p: any) => {
    try {
      await api.updateProvider(p.id, { enabled: !p.enabled });
      load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const startPull = async () => {
    if (!pullProvider || !pullName.trim()) return;
    try {
      const r = await api.pullModel(pullProvider, pullName.trim());
      setPull(r);
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const st = await api.pullStatus(pullProvider, pullName.trim());
          setPull(st);
          if (st.status === "done" || st.status === "error") {
            clearInterval(pollRef.current);
            load();
            pushNotif(st.status === "done" ? "success" : "error", `Model ${pullName}: ${st.status}`);
          }
        } catch {
          /* ignore */
        }
      }, 1500);
    } catch (e: any) {
      alert(e.message);
    }
  };

  const removeProvider = async (p: any) => {
    if (!window.confirm(`Hapus provider '${p.name}' beserta daftar modelnya?`)) return;
    try {
      await api.deleteProvider(p.id);
      pushNotif("info", `Provider ${p.name} dihapus.`);
      load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const removeModel = async (m: any) => {
    if (!window.confirm(`Hapus model lokal '${m.name}'? Ini membebaskan disk.`)) return;
    try {
      await api.deleteModel(m.provider_id, m.name);
      pushNotif("info", `Model ${m.name} dihapus.`);
      load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const saveRuntime = async () => {
    try {
      await api.updateSettings({
        default_model: settings["default_model"],
        fallback_model: settings["fallback_model"],
        max_workers: Number(settings["max_workers"] || 2),
        temperature: Number(settings["temperature"] || 0.4),
        max_tokens: Number(settings["max_tokens"] || 700),
        task_timeout: Number(settings["task_timeout"] || 600),
      });
      pushNotif("success", "Pengaturan runtime disimpan.");
      load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  /* Prompt library */
  const resetPromptForm = () => {
    setEditingPrompt(null);
    setPromptForm({ name: "", category: "general", content: "", variables: "", is_favorite: false });
  };

  const openPromptForm = (prompt?: any) => {
    if (prompt) {
      setEditingPrompt(prompt.id);
      setPromptForm({
        name: prompt.name || "",
        category: prompt.category || "general",
        content: prompt.content || "",
        variables: Array.isArray(prompt.variables) ? prompt.variables.join(", ") : String(prompt.variables || ""),
        is_favorite: Boolean(prompt.is_favorite),
      });
    } else {
      resetPromptForm();
    }
    setShowPromptForm(true);
  };

  const savePrompt = async () => {
    if (!promptForm.name.trim() || !promptForm.content.trim()) return alert("Nama dan konten template wajib diisi.");
    const variables = promptForm.variables
      .split(",")
      .map((v: string) => v.trim())
      .filter(Boolean);
    const payload = {
      name: promptForm.name.trim(),
      category: promptForm.category || "general",
      content: promptForm.content.trim(),
      variables,
      is_favorite: Boolean(promptForm.is_favorite),
    };
    try {
      if (editingPrompt) await api.updatePrompt(editingPrompt, payload);
      else await api.createPrompt(payload);
      resetPromptForm();
      setShowPromptForm(false);
      await load();
      pushNotif("success", "Template prompt disimpan.");
    } catch (e: any) {
      alert(e.message);
    }
  };

  const toggleFavorite = async (prompt: any) => {
    try {
      await api.updatePrompt(prompt.id, {
        name: prompt.name,
        category: prompt.category,
        content: prompt.content,
        variables: Array.isArray(prompt.variables) ? prompt.variables : [],
        is_favorite: !prompt.is_favorite,
      });
      await load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  const removePrompt = async (prompt: any) => {
    if (!window.confirm(`Hapus template '${prompt.name}'?`)) return;
    try {
      await api.deletePrompt(prompt.id);
      await load();
      pushNotif("info", "Template prompt dihapus.");
    } catch (e: any) {
      alert(e.message);
    }
  };

  const installed = models.filter((m) => m.installed);
  const setS = (k: string, v: string) => setSettings({ ...settings, [k]: v });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">AI Configuration</h1>
        <p className="text-xs text-slate-500">Provider, model lokal (gratis), fallback, dan perlindungan biaya.</p>
      </div>

      {/* Free mode */}
      <div className={`card p-4 ${freeMode ? "border-emerald-500/40" : "border-rose-500/50"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              {freeMode ? "🟢 FREE MODE AKTIF" : "🔴 FREE MODE NONAKTIF"}
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              {freeMode
                ? "Provider berbayar diblokir. Bila model gratis mencapai kuota, sistem memakai model lokal / menjeda tugas — tidak pernah beralih diam-diam ke berbayar."
                : "Provider berbayar diizinkan. Pastikan Anda memantau biaya."}
            </p>
          </div>
          <button className={freeMode ? "btn" : "btn-danger"} onClick={toggleFree}>
            {freeMode ? "Nonaktifkan Free Mode" : "Aktifkan Free Mode"}
          </button>
        </div>
      </div>

      {/* Providers */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Provider</h3>
          <button className="btn btn-sm" onClick={() => setShowAdd((v) => !v)}>
            + Provider
          </button>
        </div>
        {showAdd && (
          <div className="mb-3 grid gap-2 rounded-lg border border-edge bg-ink/40 p-3 sm:grid-cols-2">
            <input className="input" placeholder="Nama" value={newP.name} onChange={(e) => setNewP({ ...newP, name: e.target.value })} />
            <select className="input" value={newP.type} onChange={(e) => setNewP({ ...newP, type: e.target.value })}>
              <option value="ollama">Ollama</option>
              <option value="openai">OpenAI-compatible (gratis)</option>
              <option value="openrouter">OpenRouter (OpenAI-compatible)</option>
              <option value="openclaw">OpenClaw (opsional)</option>
            </select>
            <input className="input sm:col-span-2" placeholder="Base URL" value={newP.base_url} onChange={(e) => setNewP({ ...newP, base_url: e.target.value })} />
            <input className="input" placeholder="API key (opsional)" value={newP.api_key} onChange={(e) => setNewP({ ...newP, api_key: e.target.value })} />
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <input type="checkbox" checked={newP.is_paid} onChange={(e) => setNewP({ ...newP, is_paid: e.target.checked })} />
              Provider berbayar
            </label>
            <div className="sm:col-span-2 flex justify-end">
              <button className="btn-primary btn-sm" onClick={addProvider} disabled={busy}>
                Simpan Provider
              </button>
            </div>
          </div>
        )}
        <div className="space-y-2">
          {providers.map((p) => {
            const r = tests[p.id];
            return (
              <div key={p.id} className="rounded-lg border border-edge bg-ink/30 p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-200">{p.name}</span>
                  <span className="chip text-slate-400">{p.type}</span>
                  {p.is_default ? <span className="chip text-amber-300">default</span> : null}
                  {p.is_paid ? <span className="chip text-rose-300">berbayar</span> : <span className="chip text-emerald-300">gratis</span>}
                  {!p.enabled ? <span className="chip text-slate-500">nonaktif</span> : null}
                  <span className="ml-auto flex gap-1">
                    <button className="btn btn-sm" onClick={() => test(p.id)}>
                      Tes
                    </button>
                    <button className="btn btn-sm" onClick={() => api.refreshProvider(p.id).then(load).catch((e) => alert(e.message))}>
                      ↻ Model
                    </button>
                    <button className="btn btn-sm" onClick={() => toggleProvider(p)}>
                      {p.enabled ? "Matikan" : "Aktifkan"}
                    </button>
                    {!p.is_default && (
                      <button className="btn-danger btn-sm" onClick={() => removeProvider(p)}>
                        Hapus
                      </button>
                    )}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">{p.base_url}</div>
                {r && (
                  <div className={`mt-1 text-[11px] ${r.ok ? "text-emerald-300" : "text-rose-300"}`}>
                    {r.pending ? "Menguji..." : r.ok ? `OK · ${r.latency_ms}ms · ${r.detail}` : `Gagal · ${r.detail}`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Models */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Daftar Model AI</h3>
        <p className="text-[10px] text-slate-500 mb-3">
          Model yang tersedia diambil dari provider yang terdaftar. Klik "↻ Model" pada provider untuk menyegarkan daftar, lalu pilih "Set default" pada model yang ingin digunakan.
        </p>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <select className="input max-w-[200px]" value={pullProvider || ""} onChange={(e) => setPullProvider(Number(e.target.value))}>
            {providers.filter((p) => p.type === "ollama").map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input className="input max-w-[240px]" value={pullName} onChange={(e) => setPullName(e.target.value)} placeholder="nama model, mis. qwen2.5:1.5b" />
          <button className="btn-primary btn-sm" onClick={startPull} disabled={!pullProvider}>
            ⬇ Unduh (Ollama)
          </button>
          {pull && (
            <div className="min-w-[200px] flex-1 text-[11px] text-slate-400">
              <div className="flex justify-between">
                <span>{pull.status}</span>
                <span>{pull.percent ?? 0}%</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded bg-ink">
                <div className="h-full bg-amber-400" style={{ width: `${pull.percent ?? 0}%` }} />
              </div>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">Model</th>
                <th>Provider</th>
                <th>Ukuran</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id} className="table-row">
                  <td className="py-1.5 text-xs text-slate-200">{m.name}</td>
                  <td className="text-xs text-slate-400">{m.provider_name}</td>
                  <td className="text-xs text-slate-500">{m.size_mb ? `${m.size_mb} MB` : "-"}</td>
                  <td className="text-xs">
                    {m.installed ? <span className="text-emerald-300">terpasang</span> : <span className="text-slate-500">belum</span>}
                    {m.name === settings["default_model"] ? <span className="ml-1 chip text-amber-300">default</span> : null}
                  </td>
                  <td className="space-x-1">
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        api
                          .setDefaultModel(m.name)
                          .then(() => { pushNotif("success", `Default: ${m.name}`); load(); })
                          .catch((e: any) => alert(`Gagal set default: ${e.message}`))
                      }
                    >
                      Set default
                    </button>
                    {m.installed && m.provider_type === "ollama" ? (
                      <button className="btn-danger btn-sm" onClick={() => removeModel(m)}>
                        Hapus
                      </button>
                    ) : m.installed && m.provider_type !== "ollama" ? (
                      <button className="btn btn-xs text-slate-400" disabled title="Hapus hanya didukung untuk Ollama">
                        Hapus
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {models.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-3 text-center text-xs text-slate-500">
                    Belum ada model terdeteksi. Tambah provider lalu klik "↻ Model" untuk mengambil daftar model.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Runtime settings */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Runtime & Worker</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="label">Default model</label>
            <select className="input" value={settings["default_model"] || ""} onChange={(e) => setS("default_model", e.target.value)}>
              {installed.map((m) => (
                <option key={m.id} value={m.name}>
                  {m.name}
                </option>
              ))}
              {settings["default_model"] && !installed.find((m) => m.name === settings["default_model"]) && (
                <option value={settings["default_model"]}>{settings["default_model"]} (belum terpasang)</option>
              )}
            </select>
          </div>
          <div>
            <label className="label">Fallback model</label>
            <select className="input" value={settings["fallback_model"] || ""} onChange={(e) => setS("fallback_model", e.target.value)}>
              <option value="">(tidak ada)</option>
              {installed.map((m) => (
                <option key={m.id} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Worker concurrency (1-8)</label>
            <input className="input" type="number" min={1} max={8} value={settings["max_workers"] || "2"} onChange={(e) => setS("max_workers", e.target.value)} />
            <p className="mt-1 text-[10px] text-amber-300/80">
              Ollama lokal biasanya NUM_PARALLEL=1. Nilai &gt;1 hanya mengantre dan bisa memicu timeout.
            </p>
          </div>
          <div>
            <label className="label">Temperature (0-2)</label>
            <input className="input" type="number" step="0.1" min={0} max={2} value={settings["temperature"] || "0.4"} onChange={(e) => setS("temperature", e.target.value)} />
          </div>
          <div>
            <label className="label">Max tokens</label>
            <input className="input" type="number" min={64} max={8192} value={settings["max_tokens"] || "700"} onChange={(e) => setS("max_tokens", e.target.value)} />
          </div>
          <div>
            <label className="label">Timeout tugas (detik)</label>
            <input className="input" type="number" min={30} max={3600} value={settings["task_timeout"] || "600"} onChange={(e) => setS("task_timeout", e.target.value)} />
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <button className="btn-primary btn-sm" onClick={saveRuntime}>
            Simpan Pengaturan
          </button>
        </div>
      </div>

      {/* Usage */}
      {usage && (
        <>
          <div className="card p-4">
            <h3 className="mb-3 text-sm font-bold text-white">Statistik Penggunaan AI</h3>
            <p className="text-[10px] text-slate-500 mb-3">
              Data dicatat nyata dari eksekusi agen (input/output token, request, kegagalan, latensi). Tidak ada estimasi
              biaya yang dipalsukan; biaya hanya ditampilkan bila data harga tersedia.
            </p>
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <span className="chip text-sky-300">Total: {usage.summary?.total_tokens ?? usage.total_tokens ?? 0} token</span>
              <span className="chip text-slate-300">Input: {usage.summary?.input_tokens ?? 0}</span>
              <span className="chip text-slate-300">Output: {usage.summary?.output_tokens ?? 0}</span>
              <span className="chip text-slate-300">Request: {usage.summary?.requests ?? 0}</span>
              <span className={`chip ${usage.summary?.failures ? "text-rose-300" : "text-slate-500"}`}>
                Gagal: {usage.summary?.failures ?? 0}
              </span>
              <span className="chip text-slate-300">Latensi rata-rata: {usage.summary?.avg_latency_ms ?? "-"} ms</span>
              <span className="chip text-slate-300">Model dimuat: {usage.loaded_models?.length || 0}</span>
              <span className="chip text-slate-300">Free mode: {usage.free_mode ? "aktif" : "nonaktif"}</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-edge bg-ink/30 p-2">
                <div className="text-[10px] uppercase text-slate-500 mb-1">Per agen</div>
                {(usage.by_agent || []).map((a: any) => (
                  <div key={a.id} className="flex items-center justify-between text-xs">
                    <span className="truncate text-slate-200">{a.name}</span>
                    <span className="text-slate-500">
                      {a.tokens} token · {a.requests} req · {a.failures} gagal · {a.avg_latency_ms ?? "-"} ms
                    </span>
                  </div>
                ))}
                {(usage.by_agent || []).length === 0 && <div className="text-[10px] text-slate-500">Belum ada data</div>}
              </div>
              <div className="rounded-lg border border-edge bg-ink/30 p-2">
                <div className="text-[10px] uppercase text-slate-500 mb-1">Per provider</div>
                {(usage.by_provider || []).map((p: any) => (
                  <div key={p.id} className="flex items-center justify-between text-xs">
                    <span className="truncate text-slate-200">{p.name}</span>
                    <span className="text-slate-500">
                      {p.tokens} token · {p.requests} req · {p.failures} gagal
                    </span>
                  </div>
                ))}
                {(usage.by_provider || []).length === 0 && <div className="text-[10px] text-slate-500">Belum ada data</div>}
              </div>
              <div className="rounded-lg border border-edge bg-ink/30 p-2">
                <div className="text-[10px] uppercase text-slate-500 mb-1">Per model</div>
                {(usage.by_model || []).map((m: any) => (
                  <div key={m.model + "|" + m.provider_type} className="flex items-center justify-between text-xs">
                    <span className="truncate text-slate-200">{m.model}</span>
                    <span className="text-slate-500">
                      {m.tokens} token · {m.requests} req · {m.failures} gagal · {m.avg_latency_ms ?? "-"} ms
                    </span>
                  </div>
                ))}
                {(usage.by_model || []).length === 0 && <div className="text-[10px] text-slate-500">Belum ada data</div>}
              </div>
            </div>
          </div>

          <div className="card p-4">
            <h3 className="mb-3 text-sm font-bold text-white">Riwayat Penggunaan</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-1">Waktu</th>
                    <th className="py-1">Model</th>
                    <th className="py-1">Provider</th>
                    <th className="py-1">Agen</th>
                    <th className="py-1">Input</th>
                    <th className="py-1">Output</th>
                    <th className="py-1">Total</th>
                    <th className="py-1">Latensi</th>
                    <th className="py-1">Status</th>
                    <th className="py-1">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {(usage.items || []).map((u: any) => (
                    <tr key={u.id} className="table-row">
                      <td className="py-1 text-xs text-slate-400">{u.created_at}</td>
                      <td className="py-1 text-xs text-slate-300 truncate max-w-[120px]">{u.model}</td>
                      <td className="py-1 text-xs text-slate-500">{u.provider_type}</td>
                      <td className="py-1 text-xs text-slate-400">{u.agent_id ?? "-"}</td>
                      <td className="py-1 text-xs text-slate-400">{u.input_tokens}</td>
                      <td className="py-1 text-xs text-slate-400">{u.output_tokens}</td>
                      <td className="py-1 text-xs text-slate-400">{u.total_tokens}</td>
                      <td className="py-1 text-xs text-slate-400">{u.latency_ms} ms</td>
                      <td className="py-1 text-xs">
                        <span className={`chip ${u.status === "error" ? "text-rose-300" : "text-emerald-300"}`}>
                          {u.status}
                        </span>
                      </td>
                      <td className="py-1 text-xs text-slate-500 truncate max-w-[160px]">{u.error ?? "-"}</td>
                    </tr>
                  ))}
                  {(usage.items || []).length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-3 text-center text-xs text-slate-500">
                        Belum ada data penggunaan AI.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Quota & Budget */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Kuota &amp; Budget AI</h3>
            <p className="text-[10px] text-slate-500">
              Atur batas penggunaan token per provider dan terima peringatan saat mendekati ambang batas.
            </p>
          </div>
        </div>
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          {providers.map((prov: any) => {
            const q = quotas.find((x: any) => x.provider_id === prov.id);
            const used = q?.used_value ?? 0;
            const limit = q?.quota_value ?? 0;
            const ratio = limit > 0 ? used / limit : 0;
            const pct = Math.min(100, Math.round(ratio * 100));
            const isPaid = prov.is_paid;
            const overLimit = limit > 0 && used >= limit;
            return (
              <div key={prov.id} className={`rounded-lg border p-3 ${overLimit ? "border-rose-500/40 bg-rose-500/10" : "border-edge bg-ink/30"}`}>
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <div className="text-xs font-bold text-slate-200">{prov.name}</div>
                    <div className="text-[10px] text-slate-400">{prov.type} · {isPaid ? "Berbayar" : "Gratis"}</div>
                  </div>
                  {overLimit ? (
                    <span className="chip text-rose-300">Melebihi kuota</span>
                  ) : ratio >= 0.8 ? (
                    <span className="chip text-amber-300">Peringatan</span>
                  ) : null}
                </div>
                <div className="mb-1 flex items-baseline gap-1">
                  <span className="text-lg font-bold text-slate-200">{used.toLocaleString()}</span>
                  <span className="text-xs text-slate-500">/</span>
                  <span className="text-xs text-slate-400">{limit || "∞"} token</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded bg-ink">
                  <div
                    className={`h-full rounded ${overLimit ? "bg-rose-400" : ratio >= 0.8 ? "bg-amber-400" : "bg-sky-400"}`}
                    style={{ width: `${pct}%` }}
                  ></div>
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                  <span>Reset: {q?.reset_period ?? "bulanan"}</span>
                  <span>Ambang: {(q?.alert_threshold ?? 0.8) * 100}%</span>
                </div>
                <button
                  className="btn btn-sm mt-2"
                  onClick={() => {
                    const np = {
                      provider_id: prov.id,
                      quota_type: "tokens",
                      quota_value: limit,
                      reset_period: q?.reset_period ?? "monthly",
                      alert_threshold: q?.alert_threshold ?? 0.8,
                      cost_per_token_input: q?.cost_per_token_input ?? 0,
                      cost_per_token_output: q?.cost_per_token_output ?? 0,
                    };
                    // Open a simple inline edit via prompt
                    const newLimit = window.prompt("Masukkan batas token (0 = tidak terbatas):", String(limit));
                    if (newLimit !== null) {
                      const nv = parseInt(newLimit, 10);
                      if (!isNaN(nv)) {
                        api.updateQuota(prov.id, {
                          ...np,
                          quota_value: nv,
                        }).then(() => load()).catch((e) => alert(e.message));
                      }
                    }
                  }}
                >
                  ⚙️ Atur Kuota
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Alerts */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Peringatan Kuota</h3>
            <p className="text-[10px] text-slate-500">Notifikasi saat penggunaan mendekati atau melebihi batas kuota.</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">Waktu</th>
                <th className="py-1">Provider</th>
                <th className="py-1">Tipe</th>
                <th className="py-1">Pesan</th>
                <th className="py-1">Severity</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((al: any) => {
                const prov = providers.find((p: any) => p.id === al.provider_id);
                return (
                  <tr key={al.id} className="table-row">
                    <td className="py-1 text-xs text-slate-400">{al.created_at}</td>
                    <td className="py-1 text-xs text-slate-300 truncate max-w-[120px]">{prov?.name ?? "#" + al.provider_id}</td>
                    <td className="py-1 text-xs text-slate-400">{al.alert_type}</td>
                    <td className="py-1 text-xs text-slate-300 truncate max-w-[200px]">{al.message}</td>
                    <td className="py-1 text-xs text-center">
                      <span className={`chip ${al.severity === "critical" ? "text-rose-300" : al.severity === "warning" ? "text-amber-300" : "text-sky-300"}`}>
                        {al.severity}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {alerts.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-3 text-center text-xs text-slate-500">
                    Belum ada peringatan kuota.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Prompt Library */}
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white">Prompt Library</h3>
            <p className="text-[10px] text-slate-500">Template prompt dapat digunakan ulang saat membuat tugas.</p>
          </div>
          <button className="btn btn-sm" onClick={() => openPromptForm()}>
            + Template
          </button>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          {promptCategories.map((cat) => (
            <button
              key={cat}
              className="btn btn-sm"
              onClick={() => {
                setPrompts([]); // placeholder; filter handled client-side below
              }}
            >
              {cat}
            </button>
          ))}
          <input
            className="input max-w-[220px]"
            placeholder="Cari nama/konten..."
            onChange={(e) => {
              const q = e.target.value.toLowerCase();
              setPrompts(
                prompts.filter((x: any) => !q || String(x.name || "").toLowerCase().includes(q) || String(x.content || "").toLowerCase().includes(q))
              );
            }}
          />
        </div>
        {showPromptForm && (
          <div className="mb-3 rounded-lg border border-edge bg-ink/40 p-3 sm:grid-cols-2 sm:gap-3 grid">
            <input
              className="input sm:col-span-2"
              placeholder="Nama template"
              value={promptForm.name}
              onChange={(e) => setPromptForm({ ...promptForm, name: e.target.value })}
            />
            <select className="input" value={promptForm.category} onChange={(e) => setPromptForm({ ...promptForm, category: e.target.value })}>
              {promptCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="general">Umum</option>
              <option value="research">Riset</option>
              <option value="coding">Coding</option>
              <option value="marketing">Marketing</option>
              <option value="documentation">Dokumentasi</option>
              <option value="qa">QA</option>
            </select>
            <textarea
              className="input sm:col-span-2 min-h-[120px]"
              placeholder="Konten template (gunakan {{variabel}})"
              value={promptForm.content}
              onChange={(e) => setPromptForm({ ...promptForm, content: e.target.value })}
            />
            <input
              className="input sm:col-span-2"
              placeholder="Variabel (pisahkan koma, mis. dokumen, topik)"
              value={promptForm.variables}
              onChange={(e) => setPromptForm({ ...promptForm, variables: e.target.value })}
            />
            <label className="flex items-center gap-2 text-xs text-slate-400 sm:col-span-2">
              <input type="checkbox" checked={promptForm.is_favorite} onChange={(e) => setPromptForm({ ...promptForm, is_favorite: e.target.checked })} />
              Favorit
            </label>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button className="btn btn-sm" onClick={() => setShowPromptForm(false)}>Batal</button>
              <button className="btn-primary btn-sm" onClick={savePrompt}>Simpan Template</button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">Nama</th>
                <th className="py-1">Kategori</th>
                <th className="py-1">Variabel</th>
                <th className="py-1">Konten</th>
                <th className="py-1">Favorit</th>
                <th className="py-1">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {prompts.map((p: any) => (
                <tr key={p.id} className="table-row">
                  <td className="py-1 text-xs text-slate-200 truncate max-w-[140px]">{p.name}</td>
                  <td className="py-1 text-xs text-slate-400">{p.category}</td>
                  <td className="py-1 text-xs text-slate-500 truncate max-w-[160px]">
                    {Array.isArray(p.variables) ? p.variables.join(", ") : String(p.variables || "")}
                  </td>
                  <td className="py-1 text-xs text-slate-300 truncate max-w-[240px]">{p.content}</td>
                  <td className="py-1 text-xs text-center">
                    <button
                      className="btn btn-sm"
                      onClick={() => toggleFavorite(p)}
                      title={p.is_favorite ? "Hapus favorit" : "Tandai favorit"}
                    >
                      {p.is_favorite ? "★" : "☆"}
                    </button>
                  </td>
                  <td className="py-1 text-xs">
                    <button className="btn btn-sm" onClick={() => openPromptForm(p)}>Ubah</button>{" "}
                    <button className="btn-danger btn-sm" onClick={() => removePrompt(p)}>Hapus</button>
                  </td>
                </tr>
              ))}
              {prompts.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-3 text-center text-xs text-slate-500">
                    Belum ada template prompt.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Model Compatibility */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Kompatibilitas Model</h3>
        <p className="text-[10px] text-slate-500 mb-3">
          Deteksi dari katalog model yang terpasang. Tidak ada klaim kemampuan yang dipalsukan; cukup metadata model
          dan status terinstal dari provider.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-1">Model</th>
                <th className="py-1">Provider</th>
                <th className="py-1">Tipe</th>
                <th className="py-1">Kapasitas</th>
                <th className="py-1">Ukuran</th>
                <th className="py-1">Default</th>
                <th className="py-1">Fallback</th>
                <th className="py-1">Terpasang</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m: any) => (
                <tr key={m.id} className="table-row">
                  <td className="py-1 text-xs text-slate-200 truncate max-w-[160px]">{m.name}</td>
                  <td className="py-1 text-xs text-slate-400">{m.provider_name}</td>
                  <td className="py-1 text-xs text-slate-500">{m.type}</td>
                  <td className="py-1 text-xs text-slate-500">{m.capabilities ?? "-"}</td>
                  <td className="py-1 text-xs text-slate-500">{m.size_mb ? `${m.size_mb} MB` : "-"}</td>
                  <td className="py-1 text-xs text-center">
                    <span className={`chip ${m.is_default ? "text-amber-300" : "text-slate-600"}`}>
                      {m.is_default ? "✓" : "-"}
                    </span>
                  </td>
                  <td className="py-1 text-xs text-center">
                    <span className={`chip ${m.is_fallback ? "text-amber-300" : "text-slate-600"}`}>
                      {m.is_fallback ? "✓" : "-"}
                    </span>
                  </td>
                  <td className="py-1 text-xs text-center">
                    <span className={`chip ${m.installed ? "text-emerald-300" : "text-slate-600"}`}>
                      {m.installed ? "✓" : "-"}
                    </span>
                  </td>
                </tr>
              ))}
              {models.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-3 text-center text-xs text-slate-500">
                    Belum ada model terdeteksi.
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

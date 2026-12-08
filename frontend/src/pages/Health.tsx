import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Health() {
  const [health, setHealth] = useState<any>(null);
  const [ready, setReady] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [h, r] = await Promise.all([api.health(), api.readiness()]);
      setHealth(h);
      setReady(r);
    } catch (e: any) {
      setError(e.message || "Gagal memuat status sistem.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const statusBadge = (ok: boolean) => (
    <span className={`chip ${ok ? "text-emerald-300" : "text-rose-300"}`}>
      {ok ? "✅ Sehat" : "❌ Tidak Sehat"}
    </span>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-white">System Health</h1>
        <p className="text-xs text-slate-500">
          Kesehatan sistem dan layanan Zavro AI Office secara real-time.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Overall Health */}
      <div className="card p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Status Sistem</h3>
            <p className="text-[10px] text-slate-500">
              Status aplikasi utama Zavro AI Office.
            </p>
          </div>
          {health ? (
            <span className={`chip ${health.ok ? "text-emerald-300" : "text-rose-300"}`}>
              {health.ok ? "✅ Sehat" : "❌ Tidak Sehat"} · v{health.version ?? "-"}
            </span>
          ) : (
            <span className="chip text-slate-500">Memuat…</span>
          )}
        </div>
      </div>

      {/* Readiness Checks */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-bold text-white">Kesiapan Layanan</h3>
        <div className="space-y-2">
          {ready ? (
            Object.entries(ready.checks ?? {}).map(([name, ok]: [string, any]) => (
              <div key={name} className="flex items-center justify-between">
                <span className="text-xs text-slate-300">{name}</span>
                <span className={`chip ${ok ? "text-emerald-300" : "text-rose-300"}`}>
                  {ok ? "✅ Siap" : "❌ Tidak Siap"}
                </span>
              </div>
            ))
          ) : (
            <span className="text-xs text-slate-500">Memuat…</span>
          )}
        </div>
      </div>

      {/* Overall Readiness */}
      <div className="card p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Kesimpulan</h3>
            <p className="text-[10px] text-slate-500">
              Semua layanan kritis harus siap agar sistem berfungsi dengan baik.
            </p>
          </div>
          {ready && health ? (
            <span className={`chip ${ready.ok && health.ok ? "text-emerald-300" : "text-rose-300"}`}>
              {ready.ok && health.ok ? "✅ Sistem Siap" : "❌ Sistem Tidak Siap"}
            </span>
          ) : (
            <span className="chip text-slate-500">Memuat…</span>
          )}
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-4">
          <span className="text-xs text-slate-500 animate-pulse">Memuat data kesehatan…</span>
        </div>
      )}
    </div>
  );
}
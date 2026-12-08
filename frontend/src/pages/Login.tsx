import { FormEvent, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Login() {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bootstrap = useStore((s) => s.bootstrap);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.login(username, password);
      await bootstrap();
    } catch (err: any) {
      setError(err.message || "Gagal login.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-3xl">
            🏢
          </div>
          <h1 className="text-xl font-bold text-white">ZAVRO AI OFFICE</h1>
          <p className="mt-1 text-xs text-slate-500">Kantor virtual multi-agen — self-hosted</p>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-5">
          <div>
            <label className="label">Username</label>
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
          </div>
          <div>
            <label className="label">Password</label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
            />
          </div>
          {error && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>}
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Memeriksa..." : "Masuk"}
          </button>
          <p className="text-center text-[11px] leading-relaxed text-slate-500">
            Kredensial awal dibuat otomatis di server: <span className="text-slate-400">data/initial_admin.txt</span>.
            Ganti password setelah login.
          </p>
        </form>
      </div>
    </div>
  );
}

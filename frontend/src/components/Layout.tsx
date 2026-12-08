import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useStore } from "../store";

const NAV = [
  { to: "/", label: "Kantor", icon: "🏢" },
  { to: "/overview", label: "Overview", icon: "📈" },
  { to: "/monitor", label: "Monitor", icon: "📡" },
  { to: "/tasks", label: "Tugas", icon: "📋" },
  { to: "/artifacts", label: "Artefak", icon: "📁" },
  { to: "/employees", label: "Karyawan", icon: "🧑‍💼" },
  { to: "/comms", label: "Komunikasi", icon: "💬" },
  { to: "/ai", label: "AI Config", icon: "🧠" },
  { to: "/logs", label: "Logs", icon: "📜" },
  { to: "/backup", label: "Backup", icon: "💾" },
  { to: "/health", label: "Health", icon: "❤️" },
  { to: "/reports", label: "Reports", icon: "📊" },
  { to: "/users", label: "Users", icon: "👥" },
  { to: "/settings", label: "Pengaturan", icon: "⚙️" },
];

export default function Layout() {
  const user = useStore((s) => s.user);
  const wsConnected = useStore((s) => s.wsConnected);
  const notifications = useStore((s) => s.notifications);
  const dismiss = useStore((s) => s.dismiss);
  const setUser = useStore((s) => s.setUser);
  const disconnectWS = useStore((s) => s.disconnectWS);
  const inbox = useStore((s) => s.inbox);
  const inboxUnread = useStore((s) => s.inboxUnread);
  const markInboxRead = useStore((s) => s.markInboxRead);
  const clearInbox = useStore((s) => s.clearInbox);
  const navigate = useNavigate();
  const [desktopNotify, setDesktopNotify] = useState(() => localStorage.getItem("zavro_desktop_notify") === "1");
  const [inboxOpen, setInboxOpen] = useState(false);

  useEffect(() => {
    if (inboxOpen && inboxUnread > 0) markInboxRead();
  }, [inboxOpen, inboxUnread, markInboxRead]);

  const toggleNotify = async () => {
    if (desktopNotify) {
      localStorage.setItem("zavro_desktop_notify", "0");
      setDesktopNotify(false);
      return;
    }
    if (!("Notification" in window)) {
      alert("Browser ini tidak mendukung notifikasi desktop.");
      return;
    }
    const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (perm === "granted") {
      localStorage.setItem("zavro_desktop_notify", "1");
      setDesktopNotify(true);
    } else {
      alert("Izin notifikasi ditolak. Aktifkan lewat pengaturan browser.");
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      /* ignore */
    }
    disconnectWS();
    setUser(null);
    navigate("/");
  };

  const notifColor = (kind: string) =>
    kind === "error"
      ? "border-rose-500/60 bg-rose-950/80 text-rose-100"
      : kind === "success"
      ? "border-emerald-500/60 bg-emerald-950/80 text-emerald-100"
      : "border-sky-500/60 bg-sky-950/80 text-sky-100";

  return (
    <div className="flex min-h-full">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-edge bg-panel/60 p-3 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2 pt-2">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-amber-500/20 text-lg">🏢</div>
          <div>
            <div className="text-sm font-bold text-white">ZAVRO AI</div>
            <div className="text-[10px] uppercase tracking-widest text-slate-500">Virtual Office</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                  isActive ? "bg-amber-500/15 text-amber-200" : "text-slate-400 hover:bg-panel2 hover:text-slate-200"
                }`
              }
            >
              <span>{n.icon}</span>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-3 rounded-lg border border-edge bg-ink/50 p-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${wsConnected ? "bg-emerald-400 animate-pulse" : "bg-rose-500"}`} />
            {wsConnected ? "Realtime aktif" : "Realtime terputus"}
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-edge bg-panel/40 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <span className="text-lg">🏢</span>
            <span className="truncate text-sm font-bold text-white">ZAVRO AI OFFICE</span>
          </div>
          <div className="hidden items-center gap-2 text-xs text-slate-500 md:flex">
            <span className={`h-2 w-2 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-rose-500"}`} />
            {wsConnected ? "Terhubung realtime" : "Realtime terputus"}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              className="btn btn-sm relative"
              onClick={() => setInboxOpen(true)}
              title="Buka pusat notifikasi"
            >
              🔔
              {inboxUnread > 0 && (
                <span className="absolute -right-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                  {inboxUnread > 99 ? "99+" : inboxUnread}
                </span>
              )}
            </button>
            <span className="text-slate-400">👤 {user?.username}</span>
            <button className="btn btn-sm" onClick={logout}>
              Keluar
            </button>
          </div>
        </header>

        <nav className="flex gap-1 overflow-x-auto border-b border-edge bg-panel/20 px-2 py-2 md:hidden">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-lg px-3 py-1.5 text-xs ${
                  isActive ? "bg-amber-500/15 text-amber-200" : "text-slate-400"
                }`
              }
            >
              {n.icon} {n.label}
            </NavLink>
          ))}
        </nav>

        <main className="min-h-0 flex-1 overflow-y-auto p-3 md:p-5">
          <Outlet />
        </main>
      </div>

      {inboxOpen && (
        <>
          <div className="fixed inset-0 z-30 bg-black/60" onClick={() => setInboxOpen(false)} />
          <aside
            className="fixed right-0 top-0 z-40 flex h-full w-full max-w-sm flex-col border-l border-edge bg-panel shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Pusat notifikasi"
          >
            <div className="flex items-center justify-between border-b border-edge px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-white">Pusat Notifikasi</h2>
                <p className="text-[10px] text-slate-500">Toast, event penting, dan hasil tugas terbaru.</p>
              </div>
              <button className="btn btn-sm" onClick={() => setInboxOpen(false)} aria-label="Tutup notifikasi">
                ✕
              </button>
            </div>

            <div className="border-b border-edge px-4 py-3">
              <button
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                  desktopNotify
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-edge bg-ink/40 text-slate-400"
                }`}
                onClick={toggleNotify}
              >
                <span>{desktopNotify ? "🔔 Notifikasi desktop & suara aktif" : "🔕 Notifikasi desktop & suara nonaktif"}</span>
                <span className="text-[10px]">{desktopNotify ? "matikan" : "aktifkan"}</span>
              </button>
              <button
                className="btn btn-sm mt-2 w-full"
                onClick={() => {
                  setInboxOpen(false);
                  navigate("/monitor");
                }}
              >
                📡 Buka Live Monitor
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {inbox.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Belum ada notifikasi.
                  <div className="mt-1 text-[10px] text-slate-600">Event penting akan muncul di sini.</div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {inbox.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        item.kind === "error"
                          ? "border-rose-500/40 bg-rose-500/10"
                          : item.kind === "success"
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-edge bg-ink/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                        <span>
                          {item.kind === "error" ? "⚠️" : item.kind === "success" ? "✅" : "ℹ️"} {item.kind}
                        </span>
                        <span>{new Date(item.created_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}</span>
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words text-slate-300">{item.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-edge px-4 py-3 space-y-2">
              <span className="text-[10px] text-slate-500">{inbox.length} tersimpan · maks 100</span>
              <div className="flex gap-2">
                <button
                  className="btn btn-sm"
                  onClick={() => markInboxRead()}
                  disabled={inboxUnread === 0}
                >
                  Tandai semua dibaca
                </button>
                <button className="btn btn-sm" onClick={clearInbox} disabled={inbox.length === 0}>
                  Bersihkan
                </button>
              </div>
            </div>
          </aside>
        </>
      )}

      <div className="pointer-events-none fixed right-3 top-3 z-50 flex w-72 flex-col gap-2">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={`pointer-events-auto cursor-pointer rounded-lg border px-3 py-2 text-xs shadow-lg ${notifColor(n.kind)}`}
            onClick={() => dismiss(n.id)}
          >
            {n.message}
          </div>
        ))}
      </div>
    </div>
  );
}

import { create } from "zustand";
import { api } from "./api";
import type { ActivityLog, Agent, LiveEvent, Notification, User } from "./types";

type Notif = { id: number; kind: string; message: string };
type InboxNotif = {
  id: string;
  kind: string;
  title?: string | null;
  category?: string | null;
  level?: string | null;
  message: string;
  created_at: string;
  read: boolean;
  task_id?: number | null;
  agent_id?: number | null;
  dedupe_key?: string | null;
};

const INBOX_KEY = "zavro_notification_inbox";
const DEFAULT_PREFS: Record<string, Record<string, boolean>> = {
  task: { toast: true, desktop: true, sound: true },
  approval: { toast: true, desktop: true, sound: true },
  agent: { toast: true, desktop: false, sound: true },
  provider: { toast: true, desktop: true, sound: false },
  backup: { toast: true, desktop: true, sound: false },
  storage: { toast: true, desktop: true, sound: true },
  system: { toast: true, desktop: false, sound: true },
};

function loadInbox(): InboxNotif[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.message === "string")
      .slice(0, 100)
      .map((item) => ({
        id: String(item.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`),
        kind: String(item.kind || "info"),
        title: item.title ?? null,
        category: item.category ?? null,
        level: item.level ?? null,
        message: String(item.message),
        created_at: String(item.created_at || new Date().toISOString()),
        read: Boolean(item.read),
        task_id: item.task_id ?? null,
        agent_id: item.agent_id ?? null,
        dedupe_key: item.dedupe_key ?? null,
      }));
  } catch {
    return [];
  }
}

function persistInbox(items: InboxNotif[]) {
  try {
    localStorage.setItem(INBOX_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {
    /* ignore */
  }
}

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let notifSeq = 0;
const initialInbox = loadInbox();

function beep() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch {
    /* ignore */
  }
}

function notifyDesktop(kind: string, message: string) {
  if (localStorage.getItem("zavro_desktop_notify") !== "1") return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    new Notification(kind === "error" ? "Zavro: tugas gagal" : "Zavro AI Office", {
      body: message.slice(0, 240),
      tag: "zavro-task",
    });
  } catch {
    /* ignore */
  }
}

interface State {
  user: User | null;
  authChecked: boolean;
  agents: Agent[];
  activities: ActivityLog[];
  liveEvents: LiveEvent[];
  notifications: Notif[];
  inbox: InboxNotif[];
  inboxUnread: number;
  notificationPrefs: Record<string, Record<string, boolean>>;
  wsConnected: boolean;
  revision: number;
  bootstrap: () => Promise<void>;
  loadNotifications: () => Promise<void>;
  loadNotificationPrefs: () => Promise<void>;
  receiveNotification: (n: Notification) => void;
  setUser: (u: User | null) => void;
  loadAgents: () => Promise<void>;
  connectWS: () => void;
  disconnectWS: () => void;
  pushLiveEvent: (event: LiveEvent) => void;
  pushNotif: (kind: string, message: string) => void;
  dismiss: (id: number) => void;
  markInboxRead: (id?: number | string) => void;
  clearInbox: () => void;
  applyAgentStatus: (id: number, status: string, current_task_id: number | null) => void;
}

export const useStore = create<State>((set, get) => ({
  user: null,
  authChecked: false,
  agents: [],
  activities: [],
  liveEvents: [],
  notifications: [],
  inbox: initialInbox,
  inboxUnread: initialInbox.filter((item) => !item.read).length,
  notificationPrefs: DEFAULT_PREFS,
  wsConnected: false,
  revision: 0,

  setUser: (u) => set({ user: u }),

  bootstrap: async () => {
    try {
      const { user } = await api.me();
      set({ user, authChecked: true });
      await get().loadAgents();
      await get().loadNotifications();
      await get().loadNotificationPrefs();
      get().connectWS();
    } catch {
      set({ user: null, authChecked: true });
    }
  },

  loadAgents: async () => {
    try {
      const agents = await api.agents();
      set({ agents });
    } catch {
      /* ignore */
    }
  },

  loadNotifications: async () => {
    try {
      const data = await api.notifications({ limit: 100 });
      const items: InboxNotif[] = data.items.map((n) => ({
        id: String(n.id),
        kind: n.level || "info",
        title: n.title ?? null,
        category: n.category ?? null,
        level: n.level ?? null,
        message: n.message,
        created_at: n.created_at,
        read: Boolean(n.read_at),
        task_id: n.task_id ?? null,
        agent_id: n.agent_id ?? null,
        dedupe_key: n.dedupe_key ?? null,
      }));
      set({ inbox: items, inboxUnread: items.filter((item) => !item.read).length });
      persistInbox(items);
    } catch {
      /* ignore */
    }
  },

  loadNotificationPrefs: async () => {
    try {
      const prefs = await api.getNotificationPrefs();
      if (prefs && typeof prefs === "object") set({ notificationPrefs: prefs });
    } catch {
      /* ignore */
    }
  },

  receiveNotification: (n: Notification) => {
    const item: InboxNotif = {
      id: String(n.id),
      kind: n.level || "info",
      title: n.title ?? null,
      category: n.category ?? null,
      level: n.level ?? null,
      message: n.message,
      created_at: n.created_at,
      read: Boolean(n.read_at),
      task_id: n.task_id ?? null,
      agent_id: n.agent_id ?? null,
      dedupe_key: n.dedupe_key ?? null,
    };
    set((s) => {
      const inbox = [item, ...s.inbox.filter((old) => old.id !== item.id)].slice(0, 100);
      persistInbox(inbox);
      return {
        inbox,
        inboxUnread: inbox.filter((x) => !x.read).length,
      };
    });
    const prefs = get().notificationPrefs[n.category] || DEFAULT_PREFS[n.category] || {};
    if (prefs.toast !== false) get().pushNotif(item.kind, `${item.title || ""} ${item.message}`.trim());
    if (prefs.desktop !== false) notifyDesktop(item.kind, item.message);
    if (prefs.sound !== false) beep();
  },

  connectWS: () => {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      return;
    }
    ws.onopen = () => {
      set({ wsConnected: true });
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        try {
          ws?.send("ping");
        } catch {
          /* ignore */
        }
      }, 25000);
    };
    ws.onclose = (ev) => {
      set({ wsConnected: false });
      if (pingTimer) clearInterval(pingTimer);
      // 4401/4403 = sesi dicabut/origin ditolak: berhenti reconnect sampai login ulang.
      if (ev.code === 4401 || ev.code === 4403) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        set({ user: null });
        return;
      }
      if (get().user) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => get().connectWS(), 3000);
      }
    };
    ws.onerror = () => {};
    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const { type, data } = msg;
      if (type === "snapshot" && data?.agents) {
        set((s) => ({
          agents: s.agents.map((a) => {
            const u = data.agents.find((x: any) => x.id === a.id);
            return u ? { ...a, status: u.status, current_task_id: u.current_task_id } : a;
          }),
        }));
      } else if (type === "agent_status" && data?.id) {
        get().applyAgentStatus(data.id, data.status, data.current_task_id ?? null);
        const agent = get().agents.find((item) => item.id === data.id);
        get().pushLiveEvent({
          source: "agent",
          id: data.id,
          task_id: data.current_task_id ?? null,
          agent_id: data.id,
          event_type: "status",
          level: data.status === "error" ? "warning" : "info",
          message: `${agent?.name || "Agen"} → ${data.status}`,
          created_at: new Date().toISOString(),
          agent_name: agent?.name,
          agent_avatar: agent?.avatar,
        });
      } else if (type === "activity" && data) {
        set((s) => ({ activities: [data, ...s.activities].slice(0, 200) }));
        get().pushLiveEvent({
          source: "activity",
          id: data.id,
          task_id: data.task_id ?? null,
          agent_id: data.actor_agent_id ?? null,
          event_type: data.category || "activity",
          level: data.level || "info",
          message: data.message || "",
          created_at: data.created_at,
          agent_name: data.agent_name,
        });
        if (data.level === "error") get().pushNotif("error", data.message);
      } else if (type === "task_event" && data) {
        set((s) => ({ revision: s.revision + 1 }));
        const level =
          data.type === "error" || data.type === "failed"
            ? "error"
            : data.type === "completed" || data.type === "approved"
            ? "success"
            : ["retry", "cancelled", "rejected"].includes(data.type)
            ? "warning"
            : "info";
        get().pushLiveEvent({
          source: "task",
          id: data.id,
          task_id: data.task_id ?? null,
          agent_id: data.agent_id ?? null,
          event_type: data.type || "task",
          level,
          message: data.message || "",
          tokens: data.tokens ?? null,
          duration_ms: data.duration_ms ?? null,
          created_at: data.created_at,
          agent_name: data.agent_name,
        });
      } else if (type === "task.artifact_created" && data) {
        set((s) => ({ revision: s.revision + 1 }));
        get().pushLiveEvent({
          source: "artifact",
          id: data.id,
          task_id: data.task_id ?? null,
          agent_id: data.agent_id ?? null,
          event_type: "artifact_created",
          level: "success",
          message: `Artefak ${data.filename || "hasil"} v${data.version || 1} tersimpan.`,
          created_at: data.created_at,
        });
        get().pushNotif("info", `Artefak baru: ${data.filename || "hasil tugas"}`);
      } else if (type === "message" && data) {
        set((s) => ({ revision: s.revision + 1 }));
        get().pushLiveEvent({
          source: "message",
          id: data.id,
          task_id: data.task_id ?? null,
          agent_id: data.from_agent_id ?? null,
          event_type: data.role || "message",
          level: "info",
          message: data.content || "",
          created_at: data.created_at,
          agent_name: data.from_name,
        });
      } else if (type === "notification" && data) {
        get().receiveNotification(data);
      }
    };
  },

  disconnectWS: () => {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (pingTimer) clearInterval(pingTimer);
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    set({ wsConnected: false });
  },

  pushLiveEvent: (event) =>
    set((s) => {
      const key = event.key || `${event.source}-${event.id}-${event.created_at}`;
      if (s.liveEvents.some((item) => item.key === key)) return s;
      return { liveEvents: [{ ...event, key }, ...s.liveEvents].slice(0, 250) };
    }),

  pushNotif: (kind, message) => {
    const id = ++notifSeq;
    const inboxItem: InboxNotif = {
      id: `${Date.now()}-${id}`,
      kind,
      message,
      created_at: new Date().toISOString(),
      read: false,
    };
    set((s) => {
      const inbox = [inboxItem, ...s.inbox].slice(0, 100);
      persistInbox(inbox);
      return {
        notifications: [...s.notifications, { id, kind, message }].slice(-5),
        inbox,
        inboxUnread: s.inboxUnread + 1,
      };
    });
    setTimeout(() => get().dismiss(id), 6000);
    if (kind === "success" || kind === "error") {
      notifyDesktop(kind, message);
      beep();
    }
  },

  dismiss: (id) => set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),

  markInboxRead: (id?: number | string) => {
    if (id !== undefined) {
      api.markNotificationRead(Number(id)).catch(() => {});
      set((s) => {
        const inbox = s.inbox.map((item) =>
          item.id === String(id) ? { ...item, read: true } : item
        );
        persistInbox(inbox);
        return { inbox, inboxUnread: inbox.filter((x) => !x.read).length };
      });
      return;
    }
    api.markAllNotificationsRead().catch(() => {});
    set((s) => {
      const inbox = s.inbox.map((item) => ({ ...item, read: true }));
      persistInbox(inbox);
      return { inbox, inboxUnread: 0 };
    });
  },

  clearInbox: () => {
    api.clearAllNotifications().catch(() => {});
    set(() => {
      persistInbox([]);
      return { inbox: [], inboxUnread: 0 };
    });
  },

  applyAgentStatus: (id, status, current_task_id) =>
    set((s) => ({
      agents: s.agents.map((a) => (a.id === id ? { ...a, status: status as any, current_task_id } : a)),
    })),
}));

window.addEventListener("zavro:unauthorized", () => {
  useStore.getState().disconnectWS();
  useStore.setState({ user: null });
});

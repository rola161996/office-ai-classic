import type { LiveEvent, TaskArtifact, TaskDetailData } from "./types";

const jsonHeaders = { "Content-Type": "application/json" };

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { credentials: "include", ...options });
  if (res.status === 401) {
    window.dispatchEvent(new Event("zavro:unauthorized"));
    throw new Error("Belum login.");
  }
  const ct = res.headers.get("content-type") || "";
  const body = ct.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const raw = body && (body.detail ?? body.message);
    let detail: string;
    if (Array.isArray(raw)) {
      detail = raw.map((d: any) => d?.msg || JSON.stringify(d)).join("; ");
    } else if (raw && typeof raw === "object") {
      detail = JSON.stringify(raw);
    } else {
      detail = raw || res.statusText || `HTTP ${res.status}`;
    }
    throw new Error(detail);
  }
  return body as T;
}

export const api = {
  login: (username: string, password: string) =>
    request<{ ok: boolean; user: any }>("/api/auth/login", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  me: () => request<{ user: any }>("/api/auth/me"),
  changePassword: (old_password: string, new_password: string) =>
    request("/api/auth/change-password", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ old_password, new_password }),
    }),

  agents: () => request<any[]>("/api/agents"),
  agent: (id: number) => request<any>(`/api/agents/${id}`),
  departments: () => request<any[]>("/api/departments"),
  createAgent: (data: any) => request("/api/agents", { method: "POST", headers: jsonHeaders, body: JSON.stringify(data) }),
  updateAgent: (id: number, data: any) =>
    request(`/api/agents/${id}`, { method: "PUT", headers: jsonHeaders, body: JSON.stringify(data) }),
  toggleAgent: (id: number) => request(`/api/agents/${id}/toggle`, { method: "POST" }),
  deleteAgent: (id: number) => request<any>(`/api/agents/${id}`, { method: "DELETE" }),

  tasks: (
    params: {
      status?: string;
      priority?: string;
      assigned_agent_id?: number;
      created_from?: string;
      created_to?: string;
      sort?: "newest" | "oldest" | "priority" | "status";
      q?: string;
      limit?: number;
      offset?: number;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.priority) qs.set("priority", params.priority);
    if (params.assigned_agent_id != null) qs.set("assigned_agent_id", String(params.assigned_agent_id));
    if (params.created_from) qs.set("created_from", params.created_from);
    if (params.created_to) qs.set("created_to", params.created_to);
    if (params.sort) qs.set("sort", params.sort);
    if (params.q) qs.set("q", params.q);
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString();
    return request<any[]>(`/api/tasks${suffix ? `?${suffix}` : ""}`);
  },
  task: (id: number) => request<TaskDetailData>(`/api/tasks/${id}`),
  taskArtifacts: (id: number) => request<TaskArtifact[]>(`/api/tasks/${id}/artifacts`),
  taskComments: (id: number) => request<any[]>(`/api/tasks/${id}/comments`),
  addTaskComment: (id: number, body: string) =>
    request<any>(`/api/tasks/${id}/comments`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ body }),
    }),
  addTaskInstruction: (id: number, instruction: string, apply_to_description = true) =>
    request<any>(`/api/tasks/${id}/instructions`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ instruction, apply_to_description }),
    }),
  updateTask: (id: number, data: any) =>
    request<any>(`/api/tasks/${id}`, { method: "PATCH", headers: jsonHeaders, body: JSON.stringify(data) }),
  assignTask: (id: number, agent_id: number) =>
    request<any>(`/api/tasks/${id}/assign`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ agent_id }),
    }),
  deleteTask: (id: number) => request<any>(`/api/tasks/${id}`, { method: "DELETE" }),
  artifactUrl: (id: number) => `/api/tasks/${id}/artifact`,
  artifactDownloadUrl: (artifactId: number) => `/api/artifacts/${artifactId}/download`,
  artifactPreviewUrl: (artifactId: number) => `/api/artifacts/${artifactId}/preview`,
  artifacts: (params: { task_id?: number; agent_id?: number; mime?: string; q?: string; limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.task_id != null) qs.set("task_id", String(params.task_id));
    if (params.agent_id != null) qs.set("agent_id", String(params.agent_id));
    if (params.mime) qs.set("mime", params.mime);
    if (params.q) qs.set("q", params.q);
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString();
    return request<TaskArtifact[]>(`/api/artifacts${suffix ? `?${suffix}` : ""}`);
  },
  createTask: (data: any) => request<any>("/api/tasks", { method: "POST", headers: jsonHeaders, body: JSON.stringify(data) }),
  retryTask: (id: number) => request(`/api/tasks/${id}/retry`, { method: "POST" }),
  cancelTask: (id: number) => request(`/api/tasks/${id}/cancel`, { method: "POST" }),
  decideApproval: (id: number, approve: boolean) =>
    request(`/api/tasks/${id}/approval`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ approve }) }),

  providers: () => request<any[]>("/api/providers"),
  createProvider: (data: any) => request("/api/providers", { method: "POST", headers: jsonHeaders, body: JSON.stringify(data) }),
  updateProvider: (id: number, data: any) =>
    request(`/api/providers/${id}`, { method: "PUT", headers: jsonHeaders, body: JSON.stringify(data) }),
  deleteProvider: (id: number) => request(`/api/providers/${id}`, { method: "DELETE" }),
  testProvider: (id: number) => request<any>(`/api/providers/${id}/test`, { method: "POST" }),
  refreshProvider: (id: number) => request<any>(`/api/providers/${id}/refresh`, { method: "POST" }),
  models: (params: { provider_id?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.provider_id != null) qs.set("provider_id", String(params.provider_id));
    const suffix = qs.toString();
    return request<any[]>(`/api/models${suffix ? `?${suffix}` : ""}`);
  },
  pullModel: (provider_id: number, name: string) =>
    request<any>("/api/models/pull", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ provider_id, name }) }),
  pullStatus: (provider_id: number, name: string) =>
    request<any>(`/api/models/pull-status?provider_id=${provider_id}&name=${encodeURIComponent(name)}`),
  deleteModel: (provider_id: number, name: string) =>
    request(`/api/models/${provider_id}/${encodeURIComponent(name)}`, { method: "DELETE" }),
  setDefaultModel: (model: string) =>
    request("/api/models/default", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ model }) }),
  aiUsage: () => request<any>("/api/ai/usage"),

  overview: () => request<any>("/api/overview"),
  logs: (params?: string) => request<any[]>(`/api/logs${params ? `?${params}` : ""}`),
  events: (
    params: {
      source?: string;
      level?: string;
      task_id?: number;
      agent_id?: number;
      q?: string;
      limit?: number;
      offset?: number;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.source) qs.set("source", params.source);
    if (params.level) qs.set("level", params.level);
    if (params.task_id != null) qs.set("task_id", String(params.task_id));
    if (params.agent_id != null) qs.set("agent_id", String(params.agent_id));
    if (params.q) qs.set("q", params.q);
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString();
    return request<LiveEvent[]>(`/api/events${suffix ? `?${suffix}` : ""}`);
  },
  activeTasks: () => request<any[]>("/api/tasks/active"),
  notifications: (
    params: {
      category?: string;
      level?: string;
      unread?: boolean;
      limit?: number;
      offset?: number;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set("category", params.category);
    if (params.level) qs.set("level", params.level);
    if (params.unread) qs.set("unread", "1");
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString();
    return request<{ items: any[]; total: number; unread: number; limit: number; offset: number }>(
      `/api/notifications${suffix ? `?${suffix}` : ""}`
    );
  },
  markNotificationRead: (id: number) =>
    request<any>(`/api/notifications/${id}/read`, { method: "POST" }),
  markAllNotificationsRead: () => request<any>("/api/notifications/read-all", { method: "POST" }),
  clearAllNotifications: () => request<any>("/api/notifications", { method: "DELETE" }),
  getNotificationPrefs: () => request<Record<string, any>>("/api/notifications/preferences"),
  putNotificationPrefs: (prefs: Record<string, any>) =>
    request<any>("/api/notifications/preferences", {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({ prefs }),
    }),
  messages: (taskId?: number) => request<any[]>(`/api/messages${taskId ? `?task_id=${taskId}` : ""}`),
  settings: () => request<Record<string, string>>("/api/settings"),
  updateSettings: (values: Record<string, any>) =>
    request("/api/settings", { method: "PUT", headers: jsonHeaders, body: JSON.stringify({ values }) }),
  setFreeMode: (enabled: boolean, acknowledge_paid = false) =>
    request("/api/settings/free-mode", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ enabled, acknowledge_paid }),
    }),
  resources: () => request<any>("/api/system/resources"),
  metrics: () => request<any>("/api/metrics"),
  readiness: () => request<any>("/api/health/ready"),
  health: () => request<any>("/api/health"),
  exportReports: async (report: string, format: string = "csv") => {
    const res = await fetch(`/api/export/reports?report=${encodeURIComponent(report)}&format=${encodeURIComponent(format)}`, {
      method: "GET",
      credentials: "include",
    });
    if (res.status === 401) {
      window.dispatchEvent(new Event("zavro:unauthorized"));
      throw new Error("Belum login.");
    }
    if (!res.ok) {
      const ct = res.headers.get("content-type") || "";
      const body = ct.includes("application/json") ? await res.json() : await res.text();
      throw new Error((body && (body.detail || body.message)) || res.statusText);
    }
    const disposition = res.headers.get("content-disposition") || "";
    const match = /filename=\"?([^\";]+)\"?/.exec(disposition);
    return { blob: await res.blob(), filename: match?.[1] || `zavro-report-${report}.${format}` };
  },
  downloadBackup: async () => {
    const res = await fetch("/api/settings/backup", { method: "POST", credentials: "include" });
    if (res.status === 401) {
      window.dispatchEvent(new Event("zavro:unauthorized"));
      throw new Error("Belum login.");
    }
    if (!res.ok) {
      const ct = res.headers.get("content-type") || "";
      const body = ct.includes("application/json") ? await res.json() : await res.text();
      throw new Error((body && (body.detail || body.message)) || res.statusText);
    }
    const disposition = res.headers.get("content-disposition") || "";
    const match = /filename=\"?([^\";]+)\"?/.exec(disposition);
    return { blob: await res.blob(), filename: match?.[1] || "zavro-backup.zip" };
  },
  prompts: (params: { category?: string; q?: string; favorite?: boolean; limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set("category", params.category);
    if (params.q) qs.set("q", params.q);
    if (params.favorite) qs.set("favorite", "1");
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString();
    return request<{ items: any[]; total: number; limit: number; offset: number }>(
      `/api/ai/prompts${suffix ? `?${suffix}` : ""}`
    );
  },
  getPrompt: (id: number) => request<any>(`/api/ai/prompts/${id}`),
  createPrompt: (data: any) =>
    request<any>("/api/ai/prompts", { method: "POST", headers: jsonHeaders, body: JSON.stringify(data) }),
  updatePrompt: (id: number, data: any) =>
    request<any>(`/api/ai/prompts/${id}`, { method: "PUT", headers: jsonHeaders, body: JSON.stringify(data) }),
  deletePrompt: (id: number) => request<any>(`/api/ai/prompts/${id}`, { method: "DELETE" }),
  quotas: () => request<{ items: any[] }>("/api/ai/quotas"),
  updateQuota: (providerId: number, data: any) =>
    request<any>(`/api/ai/quotas/${providerId}`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify(data),
    }),
  alerts: () => request<{ items: any[] }>("/api/ai/alerts"),
  backupHistory: () => request<{ items: any[] }>("/api/backup/history"),
  verifyBackup: (filename: string) =>
    request<any>("/api/backup/verify", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ filename }),
    }),
  restoreBackup: (filename: string, acknowledge = false) =>
    request<any>("/api/backup/restore", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ filename, acknowledge }),
    }),
  users: () => request<{ items: any[] }>("/api/users"),
  createUser: (data: any) =>
    request<any>("/api/users", { method: "POST", headers: jsonHeaders, body: JSON.stringify(data) }),
  updateUser: (id: number, data: any) =>
    request<any>(`/api/users/${id}`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify(data),
    }),
  deleteUser: (id: number) => request<any>(`/api/users/${id}`, { method: "DELETE" }),
  auditLogs: () => request<{ items: any[] }>("/api/audit/logs"),
  // Attachment methods
  listAttachments: async (taskId: number) => {
    const data = await request<any>(`/api/tasks/${taskId}/attachments`);
    return Array.isArray(data) ? data : (data?.items ?? []);
  },
  uploadAttachment: async (taskId: number, file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`/api/tasks/${taskId}/attachments`, {
      method: "POST",
      credentials: "include",
      body: formData,
    });
    if (res.status === 401) {
      window.dispatchEvent(new Event("zavro:unauthorized"));
      throw new Error("Belum login.");
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(body || res.statusText);
    }
    return res.json();
  },
  downloadAttachment: async (taskId: number, attachmentId: number) => {
    const res = await fetch(`/api/tasks/${taskId}/attachments/${attachmentId}`, {
      method: "GET",
      credentials: "include",
    });
    if (res.status === 401) {
      window.dispatchEvent(new Event("zavro:unauthorized"));
      throw new Error("Belum login.");
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(body || res.statusText);
    }
    const disposition = res.headers.get("content-disposition") || "";
    const match = /filename=\"?([^\";]+)\"?/.exec(disposition);
    return { blob: await res.blob(), filename: match?.[1] || `attachment_${attachmentId}` };
  },
  deleteAttachment: (taskId: number, attachmentId: number) =>
    request<any>(`/api/tasks/${taskId}/attachments/${attachmentId}`, { method: "DELETE" }),
};

export type AgentStatus =
  | "idle"
  | "thinking"
  | "working"
  | "meeting"
  | "waiting"
  | "completed"
  | "error"
  | "inactive";

export interface User {
  id: number;
  username: string;
  role: string;
}

export interface Department {
  id: number;
  key: string;
  name: string;
  color: string;
  emoji: string;
  desk_x: number;
  desk_y: number;
}

export interface Agent {
  id: number;
  name: string;
  slug: string;
  department_id: number;
  job_title: string;
  avatar: string;
  personality: string;
  system_prompt: string;
  capabilities: string;
  provider_id: number | null;
  model: string | null;
  memory_config: string;
  status: AgentStatus;
  current_task_id: number | null;
  is_active: number;
  created_at: string;
  dept_name?: string;
  dept_key?: string;
  dept_color?: string;
  dept_emoji?: string;
  desk_x?: number;
  desk_y?: number;
  provider_name?: string;
  provider_type?: string;
  active_tasks?: number;
}

export interface Task {
  id: number;
  title: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: string;
  stage?: string;
  delegation_mode?: "auto" | "single" | "all";
  requested_by: string;
  assigned_agent_id: number | null;
  created_by_agent_id: number | null;
  parent_task_id: number | null;
  result: string | null;
  artifact_path: string | null;
  error: string | null;
  retry_count: number;
  max_retries: number;
  token_usage: number;
  duration_ms: number | null;
  approval_required: number;
  approval_status: string | null;
  deadline: string | null;
  deleted_at: string | null;
  verification_status: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  agent_name?: string;
  agent_avatar?: string;
  agent_role?: string;
  dept_key?: string;
  dept_color?: string;
}

export interface TaskComment {
  id: number;
  task_id: number;
  author_type: string;
  author_agent_id: number | null;
  author_user: string | null;
  body: string;
  created_at: string;
  author_agent_name?: string | null;
  author_agent_avatar?: string | null;
}

export interface TaskArtifact {
  id: number;
  task_id: number;
  agent_id: number | null;
  filename: string;
  stored_path: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  version: number;
  created_at: string;
  task_title?: string | null;
  task_status?: string | null;
  agent_name?: string | null;
  agent_avatar?: string | null;
}

export interface TaskCollaborator {
  agent_id: number;
  name: string;
  slug: string;
  avatar: string;
  job_title: string;
  role: string;
  assigned_at: string;
}

export interface TaskDetailData {
  task: Task;
  events: TaskEvent[];
  messages: Message[];
  comments: TaskComment[];
  artifacts: TaskArtifact[];
  collaborators: TaskCollaborator[];
  children: Task[];
  parent: { id: number; title: string; status: string } | null;
  approval: any | null;
  counts: { comments: number; artifacts: number; collaborators: number };
}

export interface TaskEvent {
  id: number;
  task_id: number;
  agent_id: number | null;
  type: string;
  message: string;
  tokens: number | null;
  duration_ms: number | null;
  created_at: string;
  agent_name?: string;
}

export interface Message {
  id: number;
  task_id: number | null;
  from_agent_id: number | null;
  to_agent_id: number | null;
  role: string;
  content: string;
  created_at: string;
  from_name?: string;
  to_name?: string;
  from_avatar?: string;
  to_avatar?: string;
  task_title?: string;
}

export interface ActivityLog {
  id: number;
  level: string;
  category: string;
  actor_agent_id: number | null;
  task_id: number | null;
  message: string;
  created_at: string;
  agent_name?: string;
}

export interface LiveEvent {
  source: "task" | "activity" | "message" | "artifact" | "agent" | string;
  id: number;
  task_id: number | null;
  agent_id: number | null;
  event_type: string;
  level: string;
  message: string;
  tokens?: number | null;
  duration_ms?: number | null;
  created_at: string;
  task_title?: string | null;
  agent_name?: string | null;
  agent_avatar?: string | null;
  key?: string;
}

export interface Notification {
  id: number;
  category: string;
  level: string;
  title: string;
  message: string;
  task_id: number | null;
  agent_id: number | null;
  dedupe_key: string | null;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPrefsIn {
  prefs: Record<string, any>;
}

export interface Provider {
  id: number;
  name: string;
  type: string;
  base_url: string;
  is_paid: number;
  enabled: number;
  is_default: number;
  has_api_key: boolean;
  created_at: string;
}

export interface ModelInfo {
  id: number;
  provider_id: number;
  name: string;
  display_name: string | null;
  capabilities: string | null;
  is_default: number;
  is_fallback: number;
  installed: number;
  size_mb: number | null;
  modified_at: string | null;
  provider_name?: string;
  provider_type?: string;
  provider_is_paid?: number;
}

export interface Overview {
  agents: { total: number; active: number; idle: number; busy: number };
  tasks: {
    completed: number;
    failed: number;
    queued: number;
    running: number;
    delegated: number;
    workload: number;
  };
  tokens: number;
  free_mode: boolean;
  max_workers: number;
  recent_tasks: Task[];
  recent_logs: ActivityLog[];
}

export interface Resources {
  cpu_count: number;
  load: { "1m": number; "5m": number; "15m": number };
  memory: { total_mb: number; available_mb: number; used_mb: number };
  disk: { total_gb: number; free_gb: number };
  db_size_mb: number;
}

export interface AgentProfileData {
  agent: Agent;
  tasks: Task[];
  logs: ActivityLog[];
  messages: Message[];
  stats: { completed: number; failed: number; tokens: number; avg_duration_ms: number };
}

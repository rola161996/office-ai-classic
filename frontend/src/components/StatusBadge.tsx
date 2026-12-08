const MAP: Record<string, { label: string; emoji: string; cls: string; dot: string }> = {
  idle: { label: "Idle", emoji: "☕", cls: "text-slate-300 border-slate-500/40 bg-slate-500/10", dot: "bg-slate-400" },
  thinking: { label: "Berpikir", emoji: "💭", cls: "text-sky-200 border-sky-500/40 bg-sky-500/10", dot: "bg-sky-400" },
  working: { label: "Bekerja", emoji: "🛠️", cls: "text-emerald-200 border-emerald-500/40 bg-emerald-500/10", dot: "bg-emerald-400" },
  meeting: { label: "Rapat", emoji: "🗣️", cls: "text-violet-200 border-violet-500/40 bg-violet-500/10", dot: "bg-violet-400" },
  waiting: { label: "Menunggu", emoji: "⏳", cls: "text-amber-200 border-amber-500/40 bg-amber-500/10", dot: "bg-amber-400" },
  completed: { label: "Selesai", emoji: "✅", cls: "text-emerald-200 border-emerald-500/50 bg-emerald-500/15", dot: "bg-emerald-400" },
  error: { label: "Error", emoji: "⚠️", cls: "text-rose-200 border-rose-500/50 bg-rose-500/15", dot: "bg-rose-400" },
  inactive: { label: "Nonaktif", emoji: "⛔", cls: "text-slate-500 border-slate-600/50 bg-slate-700/10", dot: "bg-slate-600" },
};

export default function StatusBadge({ status, small }: { status: string; small?: boolean }) {
  const m = MAP[status] || MAP.idle;
  return (
    <span className={`chip ${m.cls} ${small ? "text-[10px]" : ""}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot} ${status === "working" || status === "thinking" ? "animate-pulse" : ""}`} />
      {m.emoji} {m.label}
    </span>
  );
}

export function statusMeta(status: string) {
  return MAP[status] || MAP.idle;
}

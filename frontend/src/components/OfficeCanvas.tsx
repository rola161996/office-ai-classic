import { useEffect, useRef } from "react";
import type { Agent } from "../types";
import { statusMeta } from "./StatusBadge";

const W = 1200;
const H = 760;
const MEET = { x: 600, y: 398 };

type Anim = { x: number; y: number };

function hexA(hex: string | undefined, a: number): string {
  const c = (hex || "#64748b").replace("#", "");
  const n = c.length === 3 ? c.split("").map((x) => x + x).join("") : c;
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawDesk(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, working: boolean) {
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(x, y + 20, 52, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  // top
  ctx.fillStyle = "#26344f";
  ctx.strokeStyle = "#3a4d73";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x - 46, y - 6);
  ctx.lineTo(x, y - 24);
  ctx.lineTo(x + 46, y - 6);
  ctx.lineTo(x, y + 12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // front side
  ctx.fillStyle = "#1c2740";
  ctx.beginPath();
  ctx.moveTo(x - 46, y - 6);
  ctx.lineTo(x, y + 12);
  ctx.lineTo(x, y + 30);
  ctx.lineTo(x - 46, y + 12);
  ctx.closePath();
  ctx.fill();
  // right side
  ctx.fillStyle = "#16203a";
  ctx.beginPath();
  ctx.moveTo(x + 46, y - 6);
  ctx.lineTo(x, y + 12);
  ctx.lineTo(x, y + 30);
  ctx.lineTo(x + 46, y + 12);
  ctx.closePath();
  ctx.fill();
  // monitor
  ctx.fillStyle = working ? hexA(color, 0.9) : "#0b1220";
  ctx.strokeStyle = working ? color : "#334766";
  roundRect(ctx, x - 14, y - 20, 28, 18, 3);
  ctx.fill();
  ctx.stroke();
  if (working) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  // keyboard
  ctx.fillStyle = "#0e1626";
  roundRect(ctx, x - 12, y - 3, 24, 7, 2);
  ctx.fill();
  ctx.restore();
}

function drawCharacter(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  x: number,
  y: number,
  t: number
) {
  const meta = statusMeta(agent.status);
  const color = agent.dept_color || "#64748b";
  const moving = !!(agent as any).__moving;
  const isWorking = agent.status === "working";
  const isThinking = agent.status === "thinking";
  const isMeeting = agent.status === "meeting";
  const isError = agent.status === "error";
  const isDone = agent.status === "completed";

  const bob = moving
    ? Math.abs(Math.sin(t / 120)) * 4
    : isWorking
    ? Math.sin(t / 140) * 2
    : isThinking
    ? Math.sin(t / 420) * 1.5
    : Math.sin(t / 900) * 1.2;

  const shake = isError ? Math.sin(t / 55) * 2.5 : 0;
  const cx = x + shake;
  const cy = y - bob;

  ctx.save();
  // selected ring
  if ((agent as any).__selected) {
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, y + 20, 26, 10, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // shadow
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(cx, y + 20, 16, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // body
  ctx.fillStyle = isError ? "#7f1d1d" : color;
  roundRect(ctx, cx - 11, cy - 2, 22, 24, 7);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // head
  ctx.fillStyle = "#f4cda3";
  ctx.beginPath();
  ctx.arc(cx, cy - 12, 9, 0, Math.PI * 2);
  ctx.fill();
  // avatar emoji
  ctx.font = "15px 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(agent.avatar || "🧑", cx, cy - 12);

  // legs (walk animation)
  if (moving) {
    const swing = Math.sin(t / 80) * 4;
    ctx.strokeStyle = "#0b1220";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy + 22);
    ctx.lineTo(cx - 5 + swing, cy + 32);
    ctx.moveTo(cx + 5, cy + 22);
    ctx.lineTo(cx + 5 - swing, cy + 32);
    ctx.stroke();
  }

  // name label
  ctx.font = "11px ui-monospace, Menlo, monospace";
  const name = agent.name;
  const tw = ctx.measureText(name).width + 14;
  ctx.fillStyle = "rgba(8,13,26,0.85)";
  roundRect(ctx, cx - tw / 2, cy - 44, tw, 16, 8);
  ctx.fill();
  ctx.strokeStyle = hexA(color, 0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#e2e8f0";
  ctx.fillText(name, cx, cy - 36);

  // status bubble
  ctx.font = "12px 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
  ctx.fillStyle = "rgba(8,13,26,0.9)";
  ctx.beginPath();
  ctx.arc(cx + 20, cy - 26, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText(meta.emoji, cx + 20, cy - 25);

  // thinking dots
  if (isThinking) {
    for (let i = 0; i < 3; i++) {
      const a = (Math.sin(t / 200 - i * 0.6) + 1) / 2;
      ctx.fillStyle = `rgba(125,211,252,${0.3 + a * 0.7})`;
      ctx.beginPath();
      ctx.arc(cx + 26 + i * 7, cy - 40 - i * 3, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // working spark
  if (isWorking) {
    ctx.fillStyle = hexA(color, 0.9);
    for (let i = 0; i < 2; i++) {
      const a = (Math.sin(t / 100 + i) + 1) / 2;
      ctx.globalAlpha = 0.3 + a * 0.7;
      ctx.beginPath();
      ctx.arc(cx - 10 + i * 20, cy + 4, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (isMeeting) {
    ctx.fillStyle = "rgba(196,181,253,0.95)";
    ctx.font = "11px ui-monospace, monospace";
    ctx.fillText("...", cx + 24, cy - 40);
  }
  if (isDone) {
    ctx.font = "14px 'Segoe UI Emoji', sans-serif";
    ctx.fillText("✅", cx + 22, cy - 44 - Math.sin(t / 300) * 3);
  }

  ctx.restore();
}

export default function OfficeCanvas({
  agents,
  onSelect,
  selectedId,
}: {
  agents: Agent[];
  onSelect: (id: number) => void;
  selectedId?: number | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const agentsRef = useRef<Agent[]>(agents);
  const animRef = useRef<Record<number, Anim>>({});
  const hitRef = useRef<{ id: number; x: number; y: number }[]>([]);
  const onSelectRef = useRef(onSelect);
  const selectedRef = useRef<number | null | undefined>(selectedId);
  agentsRef.current = agents;
  onSelectRef.current = onSelect;
  selectedRef.current = selectedId;

  useEffect(() => {
    for (const a of agents) {
      if (!animRef.current[a.id]) {
        animRef.current[a.id] = { x: a.desk_x ?? MEET.x, y: a.desk_y ?? MEET.y };
      }
    }
  }, [agents]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    let raf = 0;
    let running = true;

    const resize = () => {
      const w = Math.max(320, wrap.clientWidth);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${Math.round((w * H) / W)}px`;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round((w * H * dpr) / W);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    const start = performance.now();

    const draw = (ms: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const t = ms;
      const sx = canvas.width / W;
      const sy = canvas.height / H;
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // background
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, "#0a1122");
      bg.addColorStop(1, "#0c1526");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // floor
      ctx.fillStyle = "#0f1a2e";
      ctx.strokeStyle = "#1d2c47";
      ctx.lineWidth = 2;
      roundRect(ctx, 24, 110, W - 48, H - 140, 22);
      ctx.fill();
      ctx.stroke();

      // grid
      ctx.strokeStyle = "rgba(56,89,140,0.16)";
      ctx.lineWidth = 1;
      for (let gx = 60; gx < W - 40; gx += 60) {
        ctx.beginPath();
        ctx.moveTo(gx, 120);
        ctx.lineTo(gx, H - 40);
        ctx.stroke();
      }
      for (let gy = 150; gy < H - 40; gy += 60) {
        ctx.beginPath();
        ctx.moveTo(34, gy);
        ctx.lineTo(W - 34, gy);
        ctx.stroke();
      }

      // top wall
      ctx.fillStyle = "#0b1526";
      roundRect(ctx, 24, 74, W - 48, 46, 14);
      ctx.fill();
      ctx.strokeStyle = "#1e2f4c";
      ctx.stroke();
      ctx.fillStyle = "#334155";
      ctx.font = "12px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("🏢  ZAVRO AI OFFICE  ·  LANTAI OPERASIONAL", 48, 98);

      // department zones + desks
      const list = agentsRef.current;
      for (const a of list) {
        const x = a.desk_x ?? 600;
        const y = a.desk_y ?? 400;
        ctx.fillStyle = hexA(a.dept_color, 0.07);
        ctx.beginPath();
        ctx.ellipse(x, y + 6, 88, 52, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = hexA(a.dept_color, 0.25);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        drawDesk(ctx, x, y, a.dept_color || "#64748b", a.status === "working");
        // dept label
        ctx.fillStyle = hexA(a.dept_color, 0.85);
        ctx.font = "10px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`${a.dept_emoji || ""} ${(a.dept_name || "").toUpperCase()}`, x, y + 44);
      }

      // meeting area
      ctx.fillStyle = "rgba(139,92,246,0.07)";
      ctx.beginPath();
      ctx.ellipse(MEET.x, MEET.y + 10, 175, 108, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(139,92,246,0.3)";
      ctx.setLineDash([7, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
      // table
      ctx.fillStyle = "#241a3a";
      ctx.strokeStyle = "#6d4fa8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(MEET.x, MEET.y, 74, 40, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#8b5cf6";
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillText("RUANG RAPAT", MEET.x, MEET.y + 4);

      // update positions
      const hits: { id: number; x: number; y: number }[] = [];
      const positions: { a: Agent; x: number; y: number }[] = [];
      list.forEach((a, idx) => {
        let tx = a.desk_x ?? 600;
        let ty = a.desk_y ?? 400;
        if (a.status === "meeting") {
          const ang = (idx / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 2;
          tx = MEET.x + Math.cos(ang) * 118;
          ty = MEET.y + Math.sin(ang) * 68 + 8;
        }
        ty += 18;
        const cur = animRef.current[a.id] || { x: tx, y: ty };
        const dx = tx - cur.x;
        const dy = ty - cur.y;
        const dist = Math.hypot(dx, dy);
        cur.x += dx * 0.1;
        cur.y += dy * 0.1;
        animRef.current[a.id] = cur;
        (a as any).__moving = dist > 6;
        (a as any).__selected = a.id === selectedRef.current;
        hits.push({ id: a.id, x: cur.x, y: cur.y - 10 });
        positions.push({ a, x: cur.x, y: cur.y });
      });
      hitRef.current = hits;

      // sort by y for depth
      positions.sort((p1, p2) => p1.y - p2.y);
      for (const p of positions) {
        drawCharacter(ctx, p.a, p.x, p.y, t);
      }
    };

    const frame = (now: number) => {
      if (!running) return;
      draw(now - start);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const vy = ((e.clientY - rect.top) / rect.height) * H;
    let best: { id: number } | null = null;
    let bd = 62 * 62;
    for (const h of hitRef.current) {
      const d = (h.x - vx) ** 2 + (h.y - vy) ** 2;
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    if (best) onSelectRef.current(best.id);
  };

  return (
    <div ref={wrapRef} className="w-full">
      <canvas ref={canvasRef} onClick={handleClick} className="w-full cursor-pointer rounded-xl border border-edge" />
    </div>
  );
}

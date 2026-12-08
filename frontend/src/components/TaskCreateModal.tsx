import { useState } from "react";
import { api } from "../api";
import type { Agent } from "../types";
import FileUploader from "./FileUploader";

export default function TaskCreateModal({
  agents,
  onClose,
  onCreated,
  defaultAgentId,
}: {
  agents: Agent[];
  onClose: () => void;
  onCreated: (msg: string) => void;
  defaultAgentId?: number;
}) {
  const ceo = agents.find((a) => a.slug === "ceo");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("normal");
  const [assignee, setAssignee] = useState<number>(defaultAgentId || ceo?.id || agents[0]?.id || 0);
  const [delegation, setDelegation] = useState<"auto" | "single" | "all">("auto");
  const [approval, setApproval] = useState<"auto" | "yes" | "no">("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [taskCreated, setTaskCreated] = useState<number | null>(null);
  const [showUploader, setShowUploader] = useState(false);
  const selectedAgent = agents.find((a) => a.id === assignee);
  const isCeo = selectedAgent?.slug === "ceo";

  const submit = async () => {
    if (!title.trim()) {
      setError("Judul wajib diisi.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await api.createTask({
        title,
        description,
        priority,
        delegation_mode: isCeo ? delegation : "auto",
        assigned_agent_id: assignee,
        approval_required: approval === "auto" ? null : approval === "yes",
      });
      const taskId = res.id;
      setTaskCreated(taskId);
      setShowUploader(true);
      return;
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/70 p-3 md:p-8" onClick={onClose}>
      <div className="card w-full max-w-lg p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Tugas Baru</h3>
          <button className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="label">Judul</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="mis. Riset tren AI agent 2026" />
          </div>
          <div>
            <label className="label">Deskripsi / Instruksi</label>
            <textarea
              className="input min-h-[110px]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Jelaskan hasil yang diinginkan, konteks, dan batasan."
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Prioritas</label>
              <select className="input" value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="low">low</option>
                <option value="normal">normal</option>
                <option value="high">high</option>
                <option value="urgent">urgent</option>
              </select>
            </div>
            <div>
              <label className="label">Penugasan</label>
              <select className="input" value={assignee} onChange={(e) => setAssignee(Number(e.target.value))}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {a.job_title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Mode Delegasi (CEO)</label>
            <select
              className="input"
              value={delegation}
              onChange={(e) => setDelegation(e.target.value as any)}
              disabled={!isCeo}
            >
              <option value="auto">Otomatis (1-3 relevan / kerjakan sendiri)</option>
              <option value="single">Satu karyawan paling relevan</option>
              <option value="all">Semua karyawan yang relevan</option>
            </select>
            {!isCeo && <p className="mt-1 text-[11px] text-slate-500">Hanya berlaku bila tugas ditugaskan ke CEO.</p>}
            {isCeo && delegation === "all" && (
              <p className="mt-1 text-[11px] text-amber-300">
                Semua karyawan relevan akan menerima subtask. Eksekusi berjalan bergantian dan bisa lebih lama.
              </p>
            )}
          </div>
          <div>
            <label className="label">Persetujuan</label>
            <select className="input" value={approval} onChange={(e) => setApproval(e.target.value as any)}>
              <option value="auto">Otomatis (deteksi tindakan berisiko)</option>
              <option value="yes">Wajib persetujuan manusia</option>
              <option value="no">Jalankan langsung</option>
            </select>
          </div>
          {taskCreated && showUploader ? (
            <div>
              <label className="label">Lampiran referensi</label>
              <FileUploader
                taskId={taskCreated}
                onUploadComplete={() => {}}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Unggah berkas referensi untuk tugas ini. Selesai lalu tutup modal.
              </p>
            </div>
          ) : (
            <div>
              <label className="label">Lampiran (opsional)</label>
              <p className="text-[11px] text-slate-500">
                Unggah berkas referensi setelah tugas dibuat di halaman detail tugas, atau langsung di bawah
                setelah "Buat Tugas".
              </p>
            </div>
          )}
          <p className="text-[11px] text-slate-500">
            Menugaskan ke CEO/Orchestrator memakai mode delegasi di atas. Anda juga bisa menugaskan langsung ke
            karyawan mana pun (multifungsi).
          </p>
          {error && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>}
          <div className="flex justify-end gap-2 pt-1">
            {taskCreated && showUploader ? (
              <button className="btn-primary" onClick={onClose}>
                Selesai &amp; Tutup
              </button>
            ) : (
              <>
                <button className="btn" onClick={onClose}>
                  Batal
                </button>
                <button className="btn-primary" onClick={submit} disabled={busy}>
                  {busy ? "Mengirim..." : "Buat Tugas"}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
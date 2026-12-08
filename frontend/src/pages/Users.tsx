import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../store";

export default function Users() {
  const pushNotif = useStore((s) => s.pushNotif);
  const [users, setUsers] = useState<any[]>([]);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<any>({ username: "", password: "", role: "operator", is_active: 1 });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const r = await api.users();
      setUsers(Array.isArray(r?.items) ? r.items : []);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setForm({ username: "", password: "", role: "operator", is_active: 1 });
    setCreating(true);
  };

  const openEdit = (u: any) => {
    setEditingId(u.id);
    setForm({ username: u.username, password: "", role: u.role, is_active: u.is_active });
    setCreating(true);
  };

  const save = async () => {
    if (!form.username || !form.password) {
      alert("Username dan password wajib diisi.");
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        await api.updateUser(editingId, { password: form.password, role: form.role, is_active: form.is_active });
      } else {
        await api.createUser({ username: form.username, password: form.password, role: form.role, is_active: form.is_active });
      }
      setCreating(false);
      setBusy(false);
      await load();
      pushNotif("success", "User berhasil disimpan.");
    } catch (e: any) {
      alert(e.message || "Gagal menyimpan user.");
      setBusy(false);
    }
  };

  const remove = async (u: any) => {
    if (!window.confirm(`Hapus user '${u.username}'?`)) return;
    try {
      await api.deleteUser(u.id);
      await load();
      pushNotif("info", "User dihapus.");
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-white">User Management</h1>
          <p className="text-xs text-slate-500">
            Kelola akun pengguna, role (owner/administrator/operator/viewer), dan status aktif.
          </p>
        </div>
        <button className="btn-primary btn-sm" onClick={openCreate}>
          + User
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-[10px] uppercase text-slate-500">
            <tr>
              <th className="py-1">Username</th>
              <th className="py-1">Role</th>
              <th className="py-1">Status</th>
              <th className="py-1">Dibuat</th>
              <th className="py-1">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u: any) => (
              <tr key={u.id} className="table-row">
                <td className="py-1 text-xs text-slate-200">{u.username}</td>
                <td className="py-1 text-xs text-slate-400">{u.role}</td>
                <td className="py-1 text-xs text-center">
                  <span className={`chip ${u.is_active ? "text-emerald-300" : "text-slate-600"}`}>
                    {u.is_active ? "Aktif" : "Nonaktif"}
                  </span>
                </td>
                <td className="py-1 text-xs text-slate-400">{u.created_at}</td>
                <td className="py-1 text-xs">
                  <button className="btn btn-sm" onClick={() => openEdit(u)}>
                    Ubah
                  </button>{" "}
                  <button className="btn btn-sm btn-danger" onClick={() => remove(u)}>
                    Hapus
                  </button>
                </td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 text-center text-xs text-slate-500">
                  Belum ada user.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {creating && (
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-bold text-white">
            {editingId ? "Ubah User" : "User Baru"}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Username</label>
              <input
                className="input"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Password</label>
              <input
                className="input"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Role</label>
              <select
                className="input"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                <option value="owner">Owner</option>
                <option value="administrator">Administrator</option>
                <option value="operator">Operator</option>
                <option value="viewer">Viewer</option>
              </select>
            </div>
            <div>
              <label className="label">Status</label>
              <select
                className="input"
                value={String(form.is_active)}
                onChange={(e) => setForm({ ...form, is_active: parseInt(e.target.value, 10) })}
              >
                <option value="1">Aktif</option>
                <option value="0">Nonaktif</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button className="btn" onClick={() => setCreating(false)}>
                Batal
              </button>
              <button className="btn-primary" onClick={save} disabled={busy}>
                {busy ? "Menyimpan..." : "Simpan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
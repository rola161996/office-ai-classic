import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Office from "./pages/Office";
import Overview from "./pages/Overview";
import Monitor from "./pages/Monitor";
import Tasks from "./pages/Tasks";
import TaskDetailPage from "./pages/TaskDetailPage";
import Artifacts from "./pages/Artifacts";
import Employees from "./pages/Employees";
import Comms from "./pages/Comms";
import AIConfig from "./pages/AIConfig";
import Backup from "./pages/Backup";
import Health from "./pages/Health";
import Logs from "./pages/Logs";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Users from "./pages/Users";
import { useStore } from "./store";

export default function App() {
  const bootstrap = useStore((s) => s.bootstrap);
  const authChecked = useStore((s) => s.authChecked);
  const user = useStore((s) => s.user);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  if (!authChecked) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        <div className="animate-pulse">Memuat Zavro AI Office...</div>
      </div>
    );
  }

  if (!user) return <Login />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Office />} />
        <Route path="/overview" element={<Overview />} />
        <Route path="/monitor" element={<Monitor />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/tasks/:id" element={<TaskDetailPage />} />
        <Route path="/artifacts" element={<Artifacts />} />
        <Route path="/employees" element={<Employees />} />
        <Route path="/comms" element={<Comms />} />
        <Route path="/ai" element={<AIConfig />} />
        <Route path="/logs" element={<Logs />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/backup" element={<Backup />} />
        <Route path="/health" element={<Health />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/users" element={<Users />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

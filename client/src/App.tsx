import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './state/AuthContext';
import { LiveProvider } from './state/LiveContext';
import { ToastProvider } from './state/ToastContext';
import { SiteProvider } from './state/SiteContext';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { BotConsole } from './pages/BotConsole';
import { Presets } from './pages/Presets';
import { Plugins } from './pages/Plugins';
import { Admin } from './pages/Admin';
import { Hosting } from './pages/Hosting';
import { Settings } from './pages/Settings';

function Shell() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-muted">
        <Loader2 size={20} className="animate-spin" aria-label="Loading" />
      </div>
    );
  }

  if (!user) return <Login />;

  return (
    <LiveProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="bots/:id" element={<BotConsole />} />
          <Route path="plugins" element={<Plugins />} />
          <Route path="admin" element={<Admin />} />
          <Route path="presets" element={<Presets />} />
          <Route path="hosting" element={<Hosting />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </LiveProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <SiteProvider>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </SiteProvider>
    </ToastProvider>
  );
}

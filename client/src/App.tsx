import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './state/AuthContext';
import { LiveProvider } from './state/LiveContext';
import { ToastProvider } from './state/ToastContext';
import { SiteProvider } from './state/SiteContext';
import { CapabilityProvider, useCapabilities } from './state/CapabilityContext';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { BotConsole } from './pages/BotConsole';
import { Presets } from './pages/Presets';
import { Plugins } from './pages/Plugins';
import { Admin } from './pages/Admin';
import { Hosting } from './pages/Hosting';
import { Settings } from './pages/Settings';

/**
 * Admin routes are behind the server. Rendering the panel for a normal user
 * showed an empty screen and a row of 403s in the console — technically safe,
 * practically a bug report. Send them home instead.
 */
function AdminOnly() {
  const caps = useCapabilities();
  return caps.isAdmin ? <Admin /> : <Navigate to="/" replace />;
}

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
    <CapabilityProvider>
      <LiveProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Dashboard />} />
            <Route path="bots/:id" element={<BotConsole />} />
            <Route path="plugins" element={<Plugins />} />
            <Route path="admin" element={<AdminOnly />} />
            <Route path="presets" element={<Presets />} />
            <Route path="hosting" element={<Hosting />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </LiveProvider>
    </CapabilityProvider>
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

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Database,
  Download,
  HardDrive,
  MonitorSmartphone,
  Moon,
  Power,
  Server,
  Sun,
  UserRound
} from 'lucide-react';
import { PageHeader } from '../components/AppShell';
import { Button, Card, Field, SectionTitle, Toggle, inputClass } from '../components/ui';
import { useAuth } from '../state/AuthContext';
import { useCapabilities } from '../state/CapabilityContext';
import { useToast } from '../state/ToastContext';
import { API_BASE, api } from '../lib/api';
import type { ServerStatus } from '../lib/types';

export function Settings() {
  const { user, setUser, logout, billingEnabled } = useAuth();
  const caps = useCapabilities();
  const toast = useToast();

  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [installable, setInstallable] = useState<boolean>(false);

  useEffect(() => {
    api
      .status()
      .then(setStatus)
      .catch(() => setStatus(null));
    api
      .settings()
      .then(({ settings: values }) => setSettings(values))
      .catch(() => {});
    setInstallable(Boolean(window.matchMedia('(display-mode: standalone)').matches));
  }, []);

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem('afk.theme', next);
  };

  const persistSetting = async (key: string, value: string) => {
    setSettings((current) => ({ ...current, [key]: value }));
    try {
      await api.saveSettings({ [key]: value });
    } catch (error) {
      toast.push((error as Error).message, 'error');
    }
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingProfile(true);
    try {
      const body: { displayName?: string; currentPassword?: string; newPassword?: string } = {};
      if (displayName.trim() && displayName.trim() !== user?.displayName) body.displayName = displayName.trim();
      if (newPassword) {
        body.currentPassword = currentPassword;
        body.newPassword = newPassword;
      }
      if (!Object.keys(body).length) {
        toast.push('Nothing changed.', 'info');
        return;
      }
      const { user: updated } = await api.updateMe(body);
      if (updated) setUser(updated);
      setCurrentPassword('');
      setNewPassword('');
      toast.push('Account updated.', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const autoStart = settings['desktop.autoStart'] === 'true';

  return (
    <>
      <PageHeader title="Settings" subtitle="This device, your account, and where data is stored." />

      <div className="space-y-4">
        <Card className="p-4">
          <SectionTitle title="Storage" hint="Nothing to configure: the app picks the right database for you." />
          <div className="flex items-start gap-3 rounded-lg border border-line px-3 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-ink-soft">
              {status?.database.mode === 'cloud' ? <Database size={16} /> : <HardDrive size={16} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-ink">
                {status?.database.mode === 'cloud'
                  ? `${status.database.relational} with ${status.database.history}`
                  : 'SQLite on this device'}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
                {status?.database.note ?? 'Reading database mode…'}
              </p>
              {status?.database.fallback ? (
                <p className="mt-1 text-[12px] text-wait">
                  Cloud storage was requested but unavailable, so the local file is being used.
                </p>
              ) : null}
            </div>
            <span className="shrink-0 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
              {status?.database.mode === 'cloud' ? 'Cloud' : 'Local'}
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-[12.5px] md:grid-cols-3">
            <div>
              <dt className="text-muted">API server</dt>
              <dd className="mt-0.5 truncate font-mono text-[12px] text-ink">{API_BASE || location.origin}</dd>
            </div>
            <div>
              <dt className="text-muted">Bot isolation</dt>
              <dd className="mt-0.5 text-ink">{status?.runtime.isolation ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">Billing</dt>
              <dd className="mt-0.5 text-ink">
                {billingEnabled ? 'Selling plans by hand' : 'Everyone gets the same access'}
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="p-4">
          <SectionTitle title="Appearance" />
          <div className="grid gap-2 sm:grid-cols-2">
            {(['light', 'dark'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => applyTheme(value)}
                aria-pressed={theme === value}
                className={`flex min-h-[52px] items-center gap-2.5 rounded-lg border px-3 text-[13px] font-medium transition ${
                  theme === value ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-soft hover:border-line-strong'
                }`}
              >
                {value === 'light' ? <Sun size={16} /> : <Moon size={16} />}
                {value === 'light' ? 'Light' : 'Dark'}
                {theme === value ? <span className="ml-auto text-[11px]">Selected</span> : null}
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-4">
          <SectionTitle title="Desktop app" hint="These options apply when the app is installed on your computer." />
          <div className="divide-y divide-line">
            <Toggle
              checked={autoStart}
              onChange={(value) => void persistSetting('desktop.autoStart', String(value))}
              label="Start AFK Studio when the computer starts"
              description="Your saved bots reconnect automatically in the background."
            />
            <Toggle
              checked={settings['desktop.tray'] === 'true'}
              onChange={(value) => void persistSetting('desktop.tray', String(value))}
              label="Keep running in the system tray"
              description="Closing the window keeps the bots online."
            />
            <Toggle
              checked={settings['desktop.notify'] !== 'false'}
              onChange={(value) => void persistSetting('desktop.notify', String(value))}
              label="Notify me when a bot is kicked"
              description="A quiet system notification, never a popup."
            />
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted">
            <MonitorSmartphone size={13} /> Install the web app from your browser menu for the same console on a phone.
          </p>
        </Card>

        <Card className="p-4">
          <SectionTitle
            title="Alerts"
            hint={
              caps.canUsePaidFeatures
                ? 'Get a Discord message when a bot is kicked.'
                : 'Discord alerts are part of Pro.'
            }
            action={
              caps.showBilling && !caps.canUsePaidFeatures ? (
                <a href="#/hosting" className="text-[12.5px] font-medium text-brand hover:underline">
                  See Pro
                </a>
              ) : null
            }
          />
          <Field
            label="Discord webhook"
            htmlFor="discord-webhook"
            hint="Channel settings, Integrations, Webhooks, Copy URL. Leave empty to use the server default."
          >
            <input
              id="discord-webhook"
              className={`${inputClass} font-mono text-[12px]`}
              value={settings['alerts.discordWebhook'] ?? ''}
              onChange={(event) => void persistSetting('alerts.discordWebhook', event.target.value)}
              placeholder="https://discord.com/api/webhooks/…"
              disabled={!caps.canUsePaidFeatures}
              spellCheck={false}
            />
          </Field>
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
            <BellRing size={13} /> Sent at most once every 5 minutes per bot, so a restarting server cannot flood your channel.
          </p>
        </Card>

        {/* The console door, on a phone. The sidebar has it too, but the mobile
            shell has no sidebar and five icons is already the whole bar. This is
            the only place a client would ever see a trace of it — and only if
            they are the administrator. */}
        {caps.isAdmin ? (
          <Card className="p-4">
            <SectionTitle
              title="Server console"
              hint="Accounts, quotas, email, sponsors and the health of this installation."
            />
            <a
              href="#/admin"
              className="flex min-h-[44px] items-center justify-between rounded-lg border border-line px-3 text-sm font-medium text-ink hover:border-line-strong"
            >
              Open the console
              <ArrowRight size={15} className="text-muted" />
            </a>
          </Card>
        ) : null}

        <Card className="p-4">
          <SectionTitle title="Account" />
          <form onSubmit={saveProfile} className="space-y-3">
            <Field label="Display name" htmlFor="display-name">
              <input
                id="display-name"
                className={inputClass}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={60}
              />
            </Field>
            <Field label="Email" htmlFor="account-email" hint="Used to sign in. Contact support to change it.">
              <input id="account-email" className={inputClass} value={user?.email ?? ''} disabled />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Current password" htmlFor="current-password">
                <input
                  id="current-password"
                  type="password"
                  className={inputClass}
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                />
              </Field>
              <Field label="New password" htmlFor="new-password">
                <input
                  id="new-password"
                  type="password"
                  className={inputClass}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" loading={savingProfile} icon={<UserRound size={15} />}>
                Save changes
              </Button>
              <Button type="button" variant="ghost" onClick={logout} icon={<Power size={15} />}>
                Sign out
              </Button>
            </div>
          </form>
        </Card>

        <Card className="p-4">
          <SectionTitle title="About" />
          <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
            <div>
              <dt className="text-muted">App version</dt>
              <dd className="mt-0.5 text-ink">
                {/* The server's own version, not a constant. This said 1.0.0
                    through several releases because nothing connected it to the
                    build, which is a quiet way to make every bug report wrong. */}
                AFK Studio {status?.version ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Installed</dt>
              <dd className="mt-0.5 text-ink">{installable ? 'Yes, running as an app' : 'In a browser tab'}</dd>
            </div>
            <div>
              <dt className="text-muted">Server uptime</dt>
              <dd className="mt-0.5 text-ink">{status ? `${Math.round(status.uptimeSeconds / 60)} min` : '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">Node runtime</dt>
              <dd className="mt-0.5 text-ink">{status?.runtime.node ?? '—'}</dd>
            </div>
          </dl>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted">
            <Download size={13} />
            Desktop installers for Windows, macOS and Linux are built from the desktop folder. Your bots and chat history
            move with you.
          </div>
        </Card>
      </div>
    </>
  );
}

export { Server };

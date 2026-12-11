import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../ui';
import { Notice, Panel, Stat, formatWhen } from './shared';
import { adminApi, type AdminAuditEntry, type AdminOverview as Overview } from '../../lib/api';
import { useAuth } from '../../state/AuthContext';

/**
 * Overview: what this installation is doing right now, plus the two things an
 * admin has to act on (default password, email not set up).
 */
export function AdminOverview({ onGoTo }: { onGoTo(tab: string): void }) {
  const { user } = useAuth();
  const [data, setData] = useState<{
    overview: Overview;
    usingDefaultPassword: boolean;
    appName: string;
    recent: AdminAuditEntry[];
  } | null>(null);
  const [checks, setChecks] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const [overview, diagnostics] = await Promise.all([adminApi.overview(), adminApi.diagnostics()]);
      setData(overview);
      setChecks(diagnostics.checks);
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (error) {
    return (
      <Notice tone="stop" title="Could not load the overview">
        {error}
      </Notice>
    );
  }

  if (!data) {
    return <p className="py-8 text-center text-[13px] text-muted">Loading…</p>;
  }

  const o = data.overview;
  const uptime =
    o.runtime.uptimeSeconds > 86_400
      ? `${Math.round(o.runtime.uptimeSeconds / 86_400)} d`
      : o.runtime.uptimeSeconds > 3600
        ? `${Math.round(o.runtime.uptimeSeconds / 3600)} h`
        : `${Math.round(o.runtime.uptimeSeconds / 60)} min`;

  return (
    <div className="space-y-4">
      {data.usingDefaultPassword ? (
        <Notice
          tone="stop"
          title="You are signed in with the default password"
          action={
            <Button size="sm" variant="secondary" onClick={() => onGoTo('account')}>
              Change it
            </Button>
          }
        >
          Anyone who reaches this server can sign in as <span className="font-medium">admin / admin</span>. Change the
          password and, ideally, the sign-in email before you invite players.
        </Notice>
      ) : null}

      {!o.email.configured ? (
        <Notice
          tone="warn"
          title="Email is not set up"
          action={
            <Button size="sm" variant="secondary" onClick={() => onGoTo('email')}>
              Set up SMTP
            </Button>
          }
        >
          Password resets, sponsorship enquiries and new-account notices are quiet without it. The app works either
          way.
        </Notice>
      ) : null}

      <div className="flex items-center justify-between">
        <p className="text-[12.5px] text-muted">
          {user?.displayName} · signed in as {user?.email}
        </p>
        <Button size="sm" variant="ghost" onClick={() => void load()} loading={busy} icon={<RefreshCw size={13} />}>
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Accounts" value={o.users.total} hint={`${o.users.pro} Pro · ${o.users.paused} paused`} />
        <Stat
          label="New this week"
          value={o.users.newThisWeek}
          hint={`${o.users.newToday} today`}
          tone={o.users.newToday > 0 ? 'live' : 'default'}
        />
        <Stat label="Bots" value={o.bots.total} hint={`${o.bots.cloud} cloud · ${o.bots.local} on PC`} />
        <Stat
          label="In game now"
          value={o.bots.online}
          hint={`${o.bots.running} process${o.bots.running === 1 ? '' : 'es'} running`}
          tone={o.bots.online > 0 ? 'live' : 'default'}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Plugins" value={o.plugins.installed} hint={`${o.plugins.bindings} bot binding(s)`} />
        <Stat label="Cloud minutes today" value={o.usage.cloudMinutesToday} hint="Across all free accounts" />
        <Stat
          label="Email"
          value={o.email.configured ? 'On' : 'Off'}
          hint={o.email.configured ? (o.email.fromEmail ?? '') : 'No SMTP server configured'}
          tone={o.email.configured ? 'live' : 'wait'}
        />
        <Stat
          label="Sponsor units"
          value={o.ads.units}
          hint={o.ads.enabled ? 'Ads are on' : 'Ads are off'}
          tone={o.ads.enabled ? 'live' : 'default'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="This process" hint="Values are live, not cached.">
          <dl className="space-y-2 text-[12.5px]">
            {[
              ['Uptime', uptime],
              ['Memory', `${o.runtime.memoryMb} MB`],
              ['Node', o.runtime.node],
              ['Platform', o.runtime.platform],
              ['Database', o.runtime.mode === 'cloud' ? 'PostgreSQL (cloud)' : 'SQLite (local)'],
              ['Bot isolation', o.runtime.isolation]
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>

        <Panel title="Checks" hint="A quick look before assuming something is broken.">
          <ul className="space-y-2">
            {(checks ?? []).map((check) => (
              <li key={check.name} className="flex items-start gap-2 text-[12.5px]">
                <span
                  className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${check.ok ? 'bg-live' : 'bg-wait'}`}
                  aria-hidden
                />
                <span>
                  <span className="font-medium text-ink">{check.name}</span>
                  <span className="block text-[11.5px] leading-snug text-muted">{check.detail}</span>
                </span>
              </li>
            ))}
            {!checks ? <li className="text-[12.5px] text-muted">Running checks…</li> : null}
          </ul>
        </Panel>
      </div>

      <Panel
        title="Recent admin activity"
        hint="Every change that affects other people is recorded."
        action={
          <Button size="sm" variant="ghost" onClick={() => onGoTo('audit')}>
            Full log
          </Button>
        }
      >
        {data.recent.length === 0 ? (
          <p className="text-[12.5px] text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.recent.map((entry) => (
              <li key={entry.id} className="flex items-baseline justify-between gap-3 py-1.5 text-[12.5px]">
                <span className="min-w-0">
                  <span className="font-medium text-ink">{describeAction(entry.action)}</span>
                  {entry.target ? <span className="text-muted"> · {entry.target}</span> : null}
                  {entry.detail ? <span className="block truncate text-[11.5px] text-muted">{entry.detail}</span> : null}
                </span>
                <span className="shrink-0 text-[11px] text-muted">{formatWhen(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export function describeAction(action: string): string {
  const map: Record<string, string> = {
    'admin.bootstrap': 'Administrator created',
    'admin.password': 'Admin password changed',
    'admin.email': 'Admin email changed',
    'admin.profile': 'Admin profile updated',
    'user.create': 'Account created',
    'user.update': 'Account updated',
    'user.delete': 'Account deleted',
    'user.sessions': 'Sessions reset',
    'email.settings': 'Email settings saved',
    'email.verify': 'Email connection tested',
    'email.test': 'Test email sent',
    'ads.update': 'Sponsor settings saved',
    'ads.enquiry': 'Sponsorship enquiry',
    'site.settings': 'Installation settings saved',
    'license.issue': 'Pro key issued',
    'license.revoke': 'Pro key cancelled',
    'plan.grant': 'Pro granted by hand',
    'maintenance.prune': 'Maintenance run'
  };
  return map[action] ?? action.replace(/[._]/g, ' ');
}

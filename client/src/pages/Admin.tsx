import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Gauge, KeyRound, LayoutDashboard, Mail, Megaphone, Package, Settings2, ShieldAlert, Users2 } from 'lucide-react';
import { PageHeader } from '../components/AppShell';
import { AdminOverview } from '../components/admin/AdminOverview';
import { AdminUsers } from '../components/admin/AdminUsers';
import { AdminProduct } from '../components/admin/AdminProduct';
import { AdminEmail } from '../components/admin/AdminEmail';
import { AdminAds } from '../components/admin/AdminAds';
import { AdminSettings } from '../components/admin/AdminSettings';
import { AdminAccount } from '../components/admin/AdminAccount';
import { AdminAudit } from '../components/admin/AdminAudit';
import { useAuth } from '../state/AuthContext';
import { useSite } from '../state/SiteContext';
import { useCapabilities } from '../state/CapabilityContext';

/**
 * Admin panel.
 *
 * One page, seven tabs, all rendered on the client and all enforced on the
 * server: the tab list is a convenience, `requireAdmin` is the gate.
 *
 * The tab lives in the URL (`?tab=email`) so a reload keeps you where you were
 * and a link can point at one screen.
 */
const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Accounts', icon: Users2 },
  { id: 'product', label: 'Product', icon: Package },
  { id: 'email', label: 'Email', icon: Mail },
  { id: 'ads', label: 'Sponsors', icon: Megaphone },
  { id: 'settings', label: 'Settings', icon: Settings2 },
  { id: 'account', label: 'Your account', icon: KeyRound },
  { id: 'audit', label: 'Activity', icon: Gauge }
] as const;

type TabId = (typeof TABS)[number]['id'];

export function Admin() {
  const { user } = useAuth();
  const { site } = useSite();
  const caps = useCapabilities();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const initial = useMemo<TabId>(
    () => (TABS.some((tab) => tab.id === requested) ? (requested as TabId) : 'overview'),
    [requested]
  );
  const [tab, setTab] = useState<TabId>(initial);

  const goTo = (next: string) => {
    setTab(next as TabId);
    setParams({ tab: next }, { replace: true });
  };

  if (!user?.isAdmin) {
    return (
      <div className="pt-6">
        <PageHeader title="Server console" subtitle="This area is for the person who runs this server." />
        <div className="card p-6 text-[13px] leading-relaxed text-muted">
          Your account does not have admin access. If you think it should, ask the person who set up{' '}
          {site.appName}.
          <div className="mt-4">
            <a href="#/" className="font-medium text-brand hover:underline">
              Back to my bots
            </a>
          </div>
        </div>
      </div>
    );
  }

  // What this account may actually touch. Each tab is listed here so the panel
  // reads as "these are your powers", not "here is everything, some of it magic".
  const powers = [
    caps.canManageUsers && 'accounts and roles',
    caps.canManageServer && 'installation settings',
    caps.canManageSponsors && 'sponsors',
    caps.canConfigureEmail && 'email',
    caps.canReadAudit && 'the activity log'
  ].filter(Boolean) as string[];

  return (
    <>
      <PageHeader
        title="Server console"
        subtitle={`${site.appName} · signed in as ${caps.roleLabel.toLowerCase()}. You manage ${powers.join(', ')}.`}
        action={
          <a
            href="#/"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[12.5px] font-medium text-ink-soft hover:border-line-strong hover:text-ink"
          >
            <ArrowLeft size={14} /> Back to my bots
          </a>
        }
      />
      {site.defaultAdminPassword ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-stop/30 bg-stop-soft px-3 py-2.5 text-[12.5px] leading-snug text-stop">
          <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium">Still on the installer's password. </span>
            The install log on this machine shows it in plain text. Change it under{' '}
            <button type="button" onClick={() => goTo('account')} className="font-medium underline underline-offset-2">
              Your account
            </button>
            .
          </span>
        </div>
      ) : null}

      <nav aria-label="Admin sections" className="mb-4 -mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-1 px-1">
          {TABS.map((item) => {
            const active = item.id === tab;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => goTo(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition-colors ${
                    active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink'
                  }`}
                >
                  <item.icon size={14} strokeWidth={1.9} aria-hidden />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === 'overview' ? <AdminOverview onGoTo={goTo} /> : null}
      {tab === 'users' ? <AdminUsers /> : null}
      {tab === 'product' ? <AdminProduct /> : null}
      {tab === 'email' ? <AdminEmail /> : null}
      {tab === 'ads' ? <AdminAds /> : null}
      {tab === 'settings' ? <AdminSettings /> : null}
      {tab === 'account' ? <AdminAccount /> : null}
      {tab === 'audit' ? <AdminAudit /> : null}
    </>
  );
}

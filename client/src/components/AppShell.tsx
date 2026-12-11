import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Wrench,
  Boxes,
  CircleUserRound,
  Gauge,
  Menu,
  Moon,
  Puzzle,
  Server,
  ShieldAlert,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Table2,
  X
} from 'lucide-react';
import { useAuth } from '../state/AuthContext';
import { useLive } from '../state/LiveContext';
import { AdSlot } from './AdSlot';
import { SponsorSlot } from './SponsorSlot';
import { useSite } from '../state/SiteContext';
import { planLabel } from '../lib/format';
import { useCapabilities } from '../state/CapabilityContext';

/**
 * The client's product.
 *
 * Four places to be, all of them about your own bots. This list is the same for
 * every account, administrators included: running the installation is a
 * different job, and it lives in a different shell (`AdminConsole`) reached from
 * the account row, not from this list. An administrator who wants to play
 * Minecraft uses this screen exactly like anyone else.
 *
 * Hosting sits here rather than in the admin console because it is where a
 * client answers "how do I keep this bot online", and because on a hosted
 * install it is also where a plan is bought. On a single-tier install the page
 * still exists; it just has nothing to sell and says so.
 */
const NAV = [
  { to: '/', label: 'My bots', icon: Boxes, end: true },
  { to: '/plugins', label: 'Plugins', icon: Puzzle },
  { to: '/presets', label: 'AFK presets', icon: Table2 },
  { to: '/hosting', label: 'Hosting', icon: Server },
  { to: '/settings', label: 'Settings', icon: SettingsIcon }
];

/** The admin console is a link, not a tab, and it is visible to nobody else. */
const ADMIN_ENTRY = { to: '/admin', label: 'Server console', icon: Gauge };

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const stored = localStorage.getItem('afk.theme');
    if (stored === 'dark' || stored === 'light') return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101012' : '#fafafa');
    localStorage.setItem('afk.theme', theme);
  }, [theme]);

  return { theme, toggle: () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')) };
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { connected } = useLive();
  const { site } = useSite();
  const caps = useCapabilities();
  const nav = NAV;
  const mobileNav = nav;
  const { theme, toggle } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  // The bottom bar already says which tab is open; the sticky header repeats it
  // on mobile so the page title is never out of view.
  const mobileTitle = location.pathname.startsWith('/bots/')
    ? 'Bot console'
    : [...NAV, ADMIN_ENTRY].find((item) =>
        'end' in item && item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
      )?.label ?? 'AFK Studio';

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[80] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface md:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-line px-5">
          <Logo />
          <div className="leading-tight">
            <p className="text-[15px] font-semibold tracking-tight text-ink">{site.appName}</p>
            <p className="text-[11.5px] text-muted">Minecraft keep-alive</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Main">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-surface-2 text-ink'
                    : 'text-ink-soft hover:bg-surface-2 hover:text-ink'
                }`
              }
            >
              <item.icon size={18} strokeWidth={1.9} aria-hidden />
              {item.label}
            </NavLink>
          ))}
        </nav>

        {site.adsEnabled || site.advertiseWith ? (
          <div className="px-3 pb-3">
            <SponsorSlot variant="sidebar" />
          </div>
        ) : caps.showSponsors && !caps.isPaid ? (
          <div className="px-3 pb-3">
            <AdSlot
              title="Gaming sponsor slot"
              body="Fixed height, in the sidebar only. Pro removes it."
              cta="Upgrade instead"
              href="#/hosting"
            />
          </div>
        ) : null}

        {/* The other product. Not a tab, not a permission badge on a client
            screen: a door to a different place, and only on an admin's copy of
            the shell. A client's sidebar has no trace of it. */}
        {caps.isAdmin ? (
          <div className="px-3 pb-1">
            <NavLink
              to={ADMIN_ENTRY.to}
              className={({ isActive }) =>
                `flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  isActive ? 'bg-surface-2 text-ink' : 'text-ink-soft hover:bg-surface-2 hover:text-ink'
                }`
              }
            >
              <ADMIN_ENTRY.icon size={18} strokeWidth={1.9} aria-hidden />
              {ADMIN_ENTRY.label}
            </NavLink>
          </div>
        ) : null}
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[13px] font-semibold text-ink-soft">
              {user?.displayName?.[0]?.toUpperCase() ?? 'A'}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-medium text-ink">{user?.displayName}</p>
              <p className="flex items-center gap-1 text-[11.5px] text-muted">
                {caps.isAdmin ? <ShieldCheck size={12} className="text-live" aria-hidden /> : null}
                {caps.showBilling ? `${planLabel(user?.plan ?? 'free')} plan` : caps.roleLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={toggle}
              className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/');
              }}
              className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink"
              aria-label="Sign out"
            >
              <CircleUserRound size={16} />
            </button>
          </div>
          <p className="mt-2 flex items-center gap-1.5 px-1.5 text-[11px] text-muted">
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-live' : 'bg-wait'}`} />
            {connected ? 'Live updates on' : 'Live updates reconnecting'}
          </p>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface px-4 md:hidden">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight">{mobileTitle}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggle}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-muted"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-muted"
            aria-label="Open menu"
          >
            <Menu size={20} />
          </button>
        </div>
      </header>

      {menuOpen ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button
            type="button"
            className="absolute inset-0 bg-ink/30"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          />
          <div className="absolute inset-y-0 right-0 flex w-72 flex-col border-l border-line bg-surface p-4">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-sm font-medium text-ink">{user?.displayName}</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-lg text-muted"
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>
            <nav className="space-y-1">
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium ${
                      isActive ? 'bg-surface-2 text-ink' : 'text-ink-soft'
                    }`
                  }
                >
                  <item.icon size={18} aria-hidden />
                  {item.label}
                </NavLink>
              ))}
            </nav>
            <div className="mt-auto space-y-2">
              {site.adsEnabled || site.advertiseWith ? (
                <SponsorSlot variant="sidebar" />
              ) : caps.showSponsors && !caps.isPaid ? (
                <AdSlot variant="inline" />
              ) : null}
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/');
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-ink-soft"
              >
                <CircleUserRound size={18} /> Sign out
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <main id="main" className="mx-auto w-full max-w-[1180px] px-4 pb-28 md:pb-12 md:pl-[17.5rem] md:pr-6">
        {site.defaultAdminPassword && caps.isAdmin ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-stop/30 bg-stop-soft px-3 py-2.5 text-[12.5px] leading-snug text-stop">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              <span className="font-medium">This account still uses the installer's password. </span>
              Anyone who read the install log knows it.{' '}
              <NavLink to="/admin?tab=account" className="font-medium underline underline-offset-2">
                Change it now
              </NavLink>
            </span>
          </div>
        ) : null}
        {site.maintenance.active && !user?.isAdmin ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-wait/30 bg-wait-soft px-3 py-2.5 text-[12.5px] leading-snug text-wait">
            <Wrench size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              <span className="font-medium">Maintenance notice. </span>
              {site.maintenance.message}
            </span>
          </div>
        ) : null}
        <Outlet />
      </main>

      {/* Mobile bottom navigation: the client's five, 44px targets, one line
          each. The column count comes from the list rather than a fixed
          `grid-cols-4`, which used to drop the fifth tab off the bar. The admin
          console is deliberately not a tab here: a fifth icon on a phone is a
          worse client app, and the console is a place you visit, not a place you
          live. Admins reach it from Settings. */}
      <nav
        className="safe-bottom fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-surface md:hidden"
        style={{ gridTemplateColumns: `repeat(${mobileNav.length}, minmax(0, 1fr))` }}
        aria-label="Main"
      >
        {mobileNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isActive ? 'text-brand' : 'text-muted'
              }`
            }
          >
            <item.icon size={20} strokeWidth={1.9} aria-hidden />
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Logo() {
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink" aria-hidden>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
        <rect x="4" y="7" width="16" height="11" rx="2.5" />
        <path d="M9 12h.01M15 12h.01M9.5 15.5h5" />
        <path d="M12 7V4.5" />
      </svg>
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  action
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-5 md:py-6">
      <div>
        <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-ink md:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-[13.5px] text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export { Gauge };

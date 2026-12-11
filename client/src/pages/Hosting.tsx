import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  Check,
  Cloud,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  Loader2,
  Server,
  ShieldCheck,
  Wifi
} from 'lucide-react';
import { PageHeader } from '../components/AppShell';
import { UpgradeModal } from '../components/UpgradeModal';
import { useCapabilities } from '../state/CapabilityContext';
import { Button, Card, SectionTitle } from '../components/ui';
import { AdSlot } from '../components/AdSlot';
import { useAuth } from '../state/AuthContext';
import { useToast } from '../state/ToastContext';
import { api } from '../lib/api';
import type { PlanCard, Quota, ServerStatus } from '../lib/types';
import { formatMinutes } from '../lib/format';

export function Hosting() {
  const { billingEnabled, refresh } = useAuth();
  const caps = useCapabilities();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [plans, setPlans] = useState<PlanCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  useEffect(() => {
    Promise.all([api.status().catch(() => null), api.plans().catch(() => ({ plans: [], billingEnabled: false })), api.listBots().catch(() => null)])
      .then(([serverStatus, planInfo, bots]) => {
        setStatus(serverStatus);
        setPlans(planInfo.plans);
        if (bots) setQuota(bots.quota);
      })
      .finally(() => setLoading(false));
  }, []);

  // Returning from a successful key redemption.
  useEffect(() => {
    if (params.get('upgraded') === '1') {
      void refresh();
      toast.push('Welcome to Pro. Sponsor cards are gone.', 'success');
      params.delete('upgraded');
      setParams(params, { replace: true });
    }
    if (params.get('upgraded') === '0') {
      toast.push('Checkout was cancelled. Nothing was charged.', 'info');
      params.delete('upgraded');
      setParams(params, { replace: true });
    }
  }, [params, setParams, refresh, toast]);

  const minutesLimit = quota?.minutesLimit ?? null;
  const used = quota?.minutesUsedToday ?? 0;
  const pct = minutesLimit ? Math.min(100, Math.round((used / minutesLimit) * 100)) : 0;

  return (
    <>
      <PageHeader
        title="Hosting & plan"
        subtitle={
          caps.showBilling
            ? 'Where your bots run, how much cloud time is left, and what Pro adds.'
            : 'Where your bots run and how much cloud time is left.'
        }
        action={
          !caps.showBilling ? null : caps.isPaid ? (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-live/25 bg-live-soft px-3 text-[12.5px] font-medium text-live">
              <ShieldCheck size={14} /> Pro active
            </span>
          ) : (
            <Button variant="primary" onClick={() => setUpgradeOpen(true)}>
              Upgrade to Pro
            </Button>
          )
        }
      />

      {loading ? (
        <div className="flex h-40 items-center justify-center text-muted">
          <Loader2 size={18} className="animate-spin" aria-label="Loading hosting status" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <HardDrive size={16} /> Run on my PC
                </h2>
                <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                  Free
                </span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                Bots run from this computer with a local database. Unlimited bots, no account limits, nothing to set up.
                They stop when the computer sleeps or shuts down.
              </p>
              <ul className="mt-3 space-y-1.5 text-[12.5px] text-ink-soft">
                {['Unlimited bots', 'Chat console on phone and desktop'].map((item) => (
                  <li key={item} className="flex items-center gap-2">
                    <Check size={13} className="text-live" /> {item}
                  </li>
                ))}
                <li className="flex items-center gap-2">
                  <Check size={13} className="text-live" /> Stays online only while the device is on
                </li>
              </ul>
              <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted">
                <Cpu size={13} /> {status?.runtime.platform ?? 'this device'} · {status?.runtime.botsRunning ?? 0} bots running
              </p>
            </Card>

            <Card className="p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <Cloud size={16} /> Keep online 24/7
                </h2>
                <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                  {caps.showBilling ? (caps.isPaid ? 'Pro' : '1 free slot') : 'Included'}
                </span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                The same bots run on our servers, so they stay in game when your PC or phone is off.
              </p>

              {quota ? (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="text-muted">Cloud time today</span>
                    <span className="font-medium text-ink">
                      {quota.unlimited ? 'Unlimited' : `${formatMinutes(used)} / ${formatMinutes(minutesLimit ?? 0)}`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className={`h-full rounded-full transition-all ${pct >= 100 ? 'bg-stop' : pct > 75 ? 'bg-wait' : 'bg-live'}`}
                      style={{ width: `${quota.unlimited ? 6 : Math.max(2, pct)}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-muted">
                    {quota.unlimited
                      ? 'Pro includes unlimited cloud time.'
                      : `Resets at midnight UTC. Cloud bots used: ${quota.cloudBotsUsed} of ${quota.cloudBotSlots}.`}
                  </p>
                </div>
              ) : null}

              <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted">
                <Wifi size={13} className={status?.hosting.mode === 'cloud' ? 'text-live' : 'text-wait'} />
                {status?.hosting.mode === 'cloud'
                  ? 'Connected to the cloud server'
                  : 'This app is running in local mode, so 24/7 hosting needs a cloud server'}
              </div>
            </Card>
          </div>

          <Card className="p-4">
            <SectionTitle title="Server health" hint="What this app is doing right now." />
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric icon={<Activity size={14} />} label="Uptime" value={status ? formatUptime(status.uptimeSeconds) : '—'} />
              <Metric icon={<Server size={14} />} label="Bots running" value={String(status?.runtime.botsRunning ?? 0)} />
              <Metric icon={<Cpu size={14} />} label="Memory" value={status ? `${status.runtime.memoryMb} MB` : '—'} />
              <Metric icon={<Database size={14} />} label="Database" value={status?.database.relational ?? '—'} />
            </dl>
            <div className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                <Database size={13} /> {status?.database.mode === 'cloud' ? 'Cloud database' : 'Local database'}
                {status?.database.mode === 'cloud' ? (
                  <span className="text-muted">
                    · {status?.database.relational} + {status?.database.history}
                  </span>
                ) : null}
              </p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{status?.database.note}</p>
              {status?.database.fallback ? (
                <p className="mt-1 text-[12px] text-wait">
                  Cloud mode was requested but could not connect, so local storage is in use.
                </p>
              ) : null}
            </div>
          </Card>

          {caps.showSponsors && !caps.isPaid ? (
            <AdSlot
              variant="inline"
              title="Sponsor slot"
              body="This one card supports the free cloud hours."
              cta="Go Pro, remove it"
              href="#/hosting"
            />
          ) : null}

          {caps.showBilling ? (
          <Card className="p-4">
            <SectionTitle
              title="Plans"
              hint="Paid plans are handled by whoever runs this server. Ask them for a key."
            />
            <div className="grid gap-3 md:grid-cols-2">
              {plans.map((plan) => {
                const current = (plan.id === 'pro' && caps.isPaid) || (plan.id === 'free' && !caps.isPaid);
                return (
                  <div key={plan.id} className={`rounded-xl border p-4 ${plan.id === 'pro' ? 'border-brand/40' : 'border-line'}`}>
                    <div className="flex items-center justify-between">
                      <h3 className="text-[14px] font-semibold text-ink">{plan.name}</h3>
                      {current ? (
                        <span className="rounded-full border border-live/25 bg-live-soft px-2 py-0.5 text-[11px] font-medium text-live">
                          Current plan
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-[22px] font-semibold tracking-tight text-ink">
                      {plan.priceLabel} <span className="text-[12px] font-normal text-muted">{plan.period}</span>
                    </p>
                    <ul className="mt-2.5 space-y-1.5">
                      {plan.features.map((feature) => (
                        <li key={feature} className="flex gap-2 text-[12.5px] leading-snug text-ink-soft">
                          <Check size={13} className="mt-0.5 shrink-0 text-live" /> {feature}
                        </li>
                      ))}
                    </ul>
                    {plan.id === 'pro' && !caps.isPaid ? (
                      <Button variant="primary" className="mt-3 w-full" onClick={() => setUpgradeOpen(true)}>
                        Get Pro
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
          ) : null}

          {caps.showBilling ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3.5 py-3 text-[12.5px] text-muted">
              <KeyRound size={14} className="mt-0.5 shrink-0" />
              <p>
                Bought Pro from the desktop app? Open the plan dialog and enter your license key. Keys look like
                AFK-7K2M-9QX4-PL8T and work on up to three devices.
              </p>
            </div>
          ) : null}
        </div>
      )}

      <UpgradeModal
        open={upgradeOpen}
        demoAllowed={caps.canUseDemoUpgrade}
        plans={plans}
        billingEnabled={billingEnabled}
        onClose={() => setUpgradeOpen(false)}
        onActivated={() => void refresh()}
      />
    </>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <dt className="flex items-center gap-1.5 text-[11.5px] text-muted">
        {icon}
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-[13.5px] font-medium text-ink">{value}</dd>
    </div>
  );
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

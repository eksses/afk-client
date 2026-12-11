import { useEffect, useState } from 'react';
import { Check, CircleCheck, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api';
import type { PlanCard } from '../lib/types';
import { useAuth } from '../state/AuthContext';
import { useToast } from '../state/ToastContext';
import { Button, inputClass } from './ui';

interface Props {
  open: boolean;
  plans: PlanCard[];
  billingEnabled: boolean;
  /** Server-side permission for the free-upgrade demo path. Off by default. */
  demoAllowed?: boolean;
  onClose(): void;
  onActivated(): void;
}

/**
 * Plan comparison and upgrade. One dialog, no fake urgency, no countdowns.
 *
 * With no payment provider this installation has one tier and this dialog has
 * nothing to sell, so it does not render at all. The old behaviour — a "demo"
 * button that activated Pro for free — turned the paid plan into the default one
 * on every self-hosted server. That path now requires AFK_ALLOW_DEMO=1 on the
 * server, and the button only appears when the server says it is allowed.
 */
export function UpgradeModal({ open, plans, billingEnabled, demoAllowed = false, onClose, onActivated }: Props) {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState<'checkout' | 'license' | 'demo' | null>(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setBusy(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Nothing for sale: do not show a price list with no way to buy any of it.
  if (!open || (!billingEnabled && !demoAllowed)) return null;

  const startCheckout = async () => {
    setBusy('checkout');
    setError(null);
    try {
      const result = await api.checkout('stripe');
      if (result.demo) {
        // No Stripe keys on this server: finish locally.
        const activated = await api.demoActivate();
        setUser(activated.user);
        toast.push(`Pro is on. Your license key is ${activated.licenseKey}`, 'success');
        onActivated();
        onClose();
        return;
      }
      window.location.href = result.url;
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const activate = async () => {
    setBusy('license');
    setError(null);
    try {
      const result = await api.activateLicense(key.trim());
      setUser(result.user);
      toast.push('Pro is on. Sponsor cards are gone.', 'success');
      onActivated();
      onClose();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const activateDemo = async () => {
    setBusy('demo');
    setError(null);
    try {
      const result = await api.demoActivate();
      setUser(result.user);
      toast.push(`Pro is on for this account. Key: ${result.licenseKey}`, 'success');
      onActivated();
      onClose();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center md:items-center" role="dialog" aria-modal="true" aria-labelledby="upgrade-title">
      <button type="button" className="absolute inset-0 bg-ink/35" aria-label="Close" onClick={onClose} />
      <div className="relative z-10 max-h-[92dvh] w-full max-w-[720px] overflow-y-auto rounded-t-xl border border-line bg-surface p-5 md:rounded-xl md:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="upgrade-title" className="text-lg font-semibold tracking-tight text-ink">
              Plans
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Local bots are always free. Pro is for keeping many bots online without sponsor cards.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            aria-label="Close plans"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {plans.map((plan) => {
            const isCurrent = (plan.id === 'pro' && user?.isPro) || (plan.id === 'free' && !user?.isPro);
            return (
              <div
                key={plan.id}
                className={`flex flex-col rounded-xl border p-4 ${
                  plan.id === 'pro' ? 'border-brand/40 bg-brand-soft/40' : 'border-line'
                }`}
              >
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                    {plan.id === 'pro' ? <ShieldCheck size={15} className="text-brand" /> : null}
                    {plan.name}
                  </h3>
                  {isCurrent ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-live/25 bg-live-soft px-2 py-0.5 text-[11px] font-medium text-live">
                      <CircleCheck size={11} /> Current
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 flex items-baseline gap-1">
                  <span className="text-[26px] font-semibold tracking-tight text-ink">{plan.priceLabel}</span>
                  <span className="text-[12px] text-muted">{plan.period}</span>
                </p>
                <p className="mt-1 text-[12.5px] leading-snug text-muted">{plan.tagline}</p>
                <ul className="mt-3 space-y-1.5">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2 text-[12.5px] leading-snug text-ink-soft">
                      <Check size={13} className="mt-0.5 shrink-0 text-live" />
                      {feature}
                    </li>
                  ))}
                </ul>
                {plan.id === 'pro' && !user?.isPro ? (
                  <div className="mt-auto pt-4">
                    <Button variant="primary" className="w-full" loading={busy === 'checkout'} onClick={startCheckout}>
                      {billingEnabled ? 'Continue to checkout' : 'Turn on Pro (demo)'}
                    </Button>
                  </div>
                ) : isCurrent ? (
                  <p className="mt-auto pt-4 text-[12px] text-muted">
                    {plan.id === 'pro' ? 'Thanks for supporting the servers.' : 'Upgrade any time from this screen.'}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="mt-5 rounded-lg border border-line p-4">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
            <KeyRound size={14} /> Already bought a key?
          </h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Desktop purchases come with a key like AFK-7K2M-9QX4-PL8T. Enter it here to unlock Pro on this account.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              className={`${inputClass} font-mono uppercase`}
              value={key}
              onChange={(event) => setKey(event.target.value.toUpperCase())}
              placeholder="AFK-XXXX-XXXX-XXXX"
              aria-label="License key"
              maxLength={18}
            />
            <Button onClick={activate} loading={busy === 'license'} disabled={key.trim().length < 8} className="sm:w-auto">
              Activate
            </Button>
          </div>
        </div>

        {error ? <p className="mt-3 text-[12.5px] text-stop">{error}</p> : null}

        {!billingEnabled && demoAllowed ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
            <p className="flex items-center gap-1.5 text-[12px] text-muted">
              {busy === 'demo' ? <Loader2 size={13} className="animate-spin" /> : null}
              Demo server: this switches Pro on without a payment, for testing only.
            </p>
            <Button size="sm" variant="secondary" onClick={activateDemo} loading={busy === 'demo'} disabled={user?.isPro}>
              Enable Pro for testing
            </Button>
          </div>
        ) : null}

        <p className="mt-3 text-center text-[11.5px] text-muted">
          Cancel any time. Refunds within 14 days, no questions asked.
        </p>
      </div>
    </div>
  );
}

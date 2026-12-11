import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CircleSlash, Loader2, ShoppingBag, Users } from 'lucide-react';
import { adminApi, api } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import { Button, Field, inputClass } from '../ui';
import { Notice, Panel } from './shared';

/**
 * What this installation *is*.
 *
 * The product decision an owner makes once: do I give this away, sell it, or
 * both? Everything downstream — whether a plan exists, what the free tier is,
 * whether a self-hosted copy behaves like the hosted one — follows from that.
 *
 * The point of this screen is that the same codebase can be:
 *
 *   - some company's server, hosting bots for other people and charging for it;
 *   - someone's own server, one tier, nothing to sell;
 *   - a builder's own product, sold to other people who then decide for
 *     themselves.
 *
 * The free tier is deliberately editable and deliberately real: a free account
 * gets local bots and a slice of cloud time, and that is what makes the free
 * product worth signing up for rather than a trial in disguise.
 */
interface SiteSettings {
  appName: string;
  allowSignups: boolean;
  freeCloudMinutesPerDay: number;
  freeCloudBotSlots: number;
  maxLocalBots: number;
}

export function AdminProduct() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [mode, setMode] = useState<'hosted' | 'single-tier'>('single-tier');
  const [free, setFree] = useState<{ cloudBotSlots: number; cloudHoursPerDay: number; localBots: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [settings, publicSite] = await Promise.all([adminApi.settings(), api.site().catch(() => null)]);
      const s = settings.settings as unknown as SiteSettings;
      setSite({
        appName: s.appName,
        allowSignups: s.allowSignups,
        freeCloudMinutesPerDay: s.freeCloudMinutesPerDay,
        freeCloudBotSlots: s.freeCloudBotSlots,
        maxLocalBots: s.maxLocalBots
      });
      if (publicSite) {
        setMode(publicSite.installation ?? (publicSite.billingEnabled ? 'hosted' : 'single-tier'));
        setFree(publicSite.freeTier ?? null);
      }
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: Partial<SiteSettings>) => {
    setSaving(true);
    try {
      const result = await adminApi.saveSettings(patch as unknown as Record<string, string>);
      setSite((current) => ({ ...(current as SiteSettings), ...(result.settings as unknown as SiteSettings) }));
      toast.push('Saved. New limits apply to the next bot start.', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !site) {
    return (
      <div className="flex h-32 items-center justify-center text-muted">
        <Loader2 size={16} className="animate-spin" aria-label="Loading" />
      </div>
    );
  }

  const selling = mode === 'hosted';

  return (
    <div className="space-y-4">
      <Panel
        title="What this server is"
        hint="One decision, and everything else follows from it."
      >
        <div className="space-y-2">
          <div
            className={`flex items-start gap-3 rounded-lg border p-3 ${
              selling ? 'border-brand/40 bg-brand-soft' : 'border-line'
            }`}
          >
            {selling ? <ShoppingBag size={16} className="mt-0.5 shrink-0 text-brand" /> : <CircleSlash size={16} className="mt-0.5 shrink-0 text-muted" />}
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-ink">
                {selling ? 'This server sells plans' : 'This server gives everything away'}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
                {selling
                  ? 'A free tier and a paid tier. The free numbers below are enforced, and Pro is sold through Stripe.'
                  : 'Every account gets every feature. No plan is shown anywhere, and the free-tier numbers below are not applied — there is nothing to upgrade to.'}
              </p>
            </div>
          </div>

          <p className="text-[12.5px] leading-relaxed text-muted">
            {selling
              ? 'To stop selling, remove STRIPE_SECRET_KEY and STRIPE_PRICE_PRO_MONTHLY from the server environment and restart.'
              : 'To start selling, set STRIPE_SECRET_KEY and STRIPE_PRICE_PRO_MONTHLY and restart. The paid tier then appears on every client, including this one.'}
          </p>
        </div>
      </Panel>

      <Panel
        title="The free tier"
        hint={
          selling
            ? 'What a new account gets before paying. Make it good enough to use, small enough to want more.'
            : 'Shown to visitors as what they get. Not enforced while this server gives everything away.'
        }
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cloud bots" htmlFor="free-slots" hint="24/7 bots free accounts may keep.">
            <input
              id="free-slots"
              type="number"
              min={0}
              max={50}
              className={inputClass}
              value={site.freeCloudBotSlots}
              onChange={(event) => setSite({ ...site, freeCloudBotSlots: Number(event.target.value) })}
            />
          </Field>
          <Field label="Cloud hours a day" htmlFor="free-hours" hint="Per account, resets at midnight UTC.">
            <input
              id="free-hours"
              type="number"
              min={0}
              max={24}
              className={inputClass}
              value={Math.round(site.freeCloudMinutesPerDay / 60)}
              onChange={(event) =>
                setSite({ ...site, freeCloudMinutesPerDay: Math.round(Number(event.target.value) * 60) })
              }
            />
          </Field>
          <Field label="Bots per account" htmlFor="free-local" hint="Bots on the user's own computer.">
            <input
              id="free-local"
              type="number"
              min={1}
              max={500}
              className={inputClass}
              value={site.maxLocalBots}
              onChange={(event) => setSite({ ...site, maxLocalBots: Number(event.target.value) })}
            />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            loading={saving}
            onClick={() =>
              void save({
                freeCloudBotSlots: site.freeCloudBotSlots,
                freeCloudMinutesPerDay: site.freeCloudMinutesPerDay,
                maxLocalBots: site.maxLocalBots
              })
            }
          >
            Save the free tier
          </Button>
          {free ? (
            <span className="text-[12px] text-muted">
              Live now: {free.cloudBotSlots} cloud bot{free.cloudBotSlots === 1 ? '' : 's'}, {free.cloudHoursPerDay}h a
              day, {free.localBots} bots on your own computer.
            </span>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Who can join"
        hint="An open server grows itself; a closed one stays quiet. Both are valid."
      >
        <label className="flex items-start gap-3 rounded-lg border border-line p-3">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={site.allowSignups}
            onChange={(event) => void save({ allowSignups: event.target.checked })}
          />
          <span>
            <span className="block text-[13px] font-medium text-ink">Anyone can create an account</span>
            <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">
              Off means accounts exist only when an administrator creates them, on the Accounts tab.
            </span>
          </span>
        </label>
      </Panel>

      {!selling ? (
        <Notice tone="info" title="Running your own copy of this product">
          The same codebase is what a hosted operator runs. If you want to sell access to your own server, the keys
          live in the environment file — not in this panel, so a database backup can never contain them.
        </Notice>
      ) : null}

      <Panel title="Accounts" hint="The other half of the product decision.">
        <div className="flex flex-wrap items-center gap-2">
          <Users size={15} className="text-muted" />
          <p className="text-[12.5px] text-muted">
            Promote people to administrator on the Accounts tab. An administrator runs this server; they do not get
            anyone else's bots.
          </p>
        </div>
        <div className="mt-3 flex items-center gap-1.5 text-[12px] text-live">
          <CheckCircle2 size={13} />
          Quotas and plans are enforced by the server, not by the interface.
        </div>
      </Panel>
    </div>
  );
}

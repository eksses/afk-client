import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CircleSlash, Copy, KeyRound, Loader2, ShoppingBag, Trash2, Users } from 'lucide-react';
import { adminApi, api, type LicenseKeyRow } from '../../lib/api';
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
 * Money here is manual: a transfer, a message, a handshake, and a key written
 * into the register below. There is no payment provider to configure, which is
 * why this screen *is* the billing configuration.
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
  selling: boolean;
}

export function AdminProduct() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [mode, setMode] = useState<'hosted' | 'single-tier'>('single-tier');
  const [keys, setKeys] = useState<LicenseKeyRow[]>([]);
  const [note, setNote] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [free, setFree] = useState<{ cloudBotSlots: number; cloudHoursPerDay: number; localBots: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [settings, publicSite, licenseList] = await Promise.all([
        adminApi.settings(),
        api.site().catch(() => null),
        adminApi.licenses().catch(() => ({ keys: [] as LicenseKeyRow[] }))
      ]);
      setKeys(licenseList.keys);
      const s = settings.settings as unknown as SiteSettings;
      setSite({
        appName: s.appName,
        allowSignups: s.allowSignups,
        freeCloudMinutesPerDay: s.freeCloudMinutesPerDay,
        freeCloudBotSlots: s.freeCloudBotSlots,
        maxLocalBots: s.maxLocalBots,
        selling: s.selling ?? false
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

  const issue = async () => {
    setIssuing(true);
    try {
      const created = await adminApi.issueLicense(note.trim() || undefined);
      setFreshKey(created.key.key);
      setKeys((current) => [created.key, ...current]);
      setNote('');
      toast.push('Key issued. Send it to the person who paid.', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setIssuing(false);
    }
  };

  const revoke = async (key: string) => {
    try {
      await adminApi.revokeLicense(key);
      setKeys((current) =>
        current.map((row) => (row.key === key ? { ...row, revokedAt: new Date().toISOString() } : row))
      );
      toast.push('Key revoked. Any plan it granted is back to free.', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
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
                  ? 'A free tier and a paid tier. The free numbers below are enforced, and Pro is granted by a key you issue after the money reaches you.'
                  : 'Every account gets every feature. No plan is shown anywhere, and the free-tier numbers below are not applied — there is nothing to upgrade to.'}
              </p>
            </div>
          </div>

          <label className="flex items-start gap-3 rounded-lg border border-line p-3">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={selling}
              onChange={(event) => void save({ selling: event.target.checked })}
            />
            <span>
              <span className="block text-[13px] font-medium text-ink">Sell plans on this server</span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">
                Takes effect immediately, on every connected client. Money is handled by you, outside the app: you
                take the payment, then issue a key below. No restart, no payment provider, nothing to configure.
              </span>
            </span>
          </label>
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
          The same codebase is what a hosted operator runs. Everything here works on your own server too, with one
          difference: you take the payment, and the key you hand over is the proof of it.
        </Notice>
      ) : null}

      <Panel
        title="Who has paid"
        hint="Every key this server ever issued. Give one out only after the money reaches you."
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            className={`${inputClass} flex-1`}
            placeholder="What was it? e.g. bKash 12 Dec, ref 4471"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={120}
          />
          <Button variant="primary" loading={issuing} onClick={() => void issue()}>
            <KeyRound size={14} className="mr-1.5" />
            Issue a key
          </Button>
        </div>
        {freshKey ? (
          <div className="mt-3 rounded-lg border border-live/40 bg-live/5 p-3">
            <p className="text-[12px] font-medium text-ink">This is the key. It is shown once.</p>
            <div className="mt-1.5 flex items-center gap-2">
              <code className="flex-1 select-all font-mono text-[13.5px] tracking-wide text-ink">{freshKey}</code>
              <Button
                variant="ghost"
                onClick={() => {
                  void navigator.clipboard?.writeText(freshKey);
                  toast.push('Copied.', 'success');
                }}
              >
                <Copy size={14} />
              </Button>
            </div>
            <p className="mt-1.5 text-[12px] leading-snug text-muted">
              Send it to the person who paid. They enter it once under Upgrade; it cannot be used a second time.
            </p>
          </div>
        ) : null}

        {keys.length === 0 ? (
          <p className="mt-3 text-[12.5px] text-muted">
            No keys yet. Nothing on this server is paid for until you issue one.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Key</th>
                  <th className="py-1.5 pr-3 font-medium">Note</th>
                  <th className="py-1.5 pr-3 font-medium">Used by</th>
                  <th className="py-1.5 pr-3 font-medium">Issued</th>
                  <th className="py-1.5 font-medium" />
                </tr>
              </thead>
              <tbody>
                {keys.map((row) => {
                  const dead = Boolean(row.revokedAt);
                  return (
                    <tr key={row.key} className="border-t border-line">
                      <td className="py-2 pr-3 font-mono text-[12px] text-ink">{row.key}</td>
                      <td className="py-2 pr-3 text-muted">{row.note || '—'}</td>
                      <td className="py-2 pr-3">
                        {row.redeemedBy ? (
                          <span className="text-ink">yes</span>
                        ) : (
                          <span className="text-muted">not yet</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-muted">{new Date(row.issuedAt).toLocaleDateString()}</td>
                      <td className="py-2 text-right">
                        {dead ? (
                          <span className="inline-flex items-center gap-1 text-[12px] text-muted">
                            <CircleSlash size={13} /> Revoked
                          </span>
                        ) : (
                          <Button variant="ghost" onClick={() => void revoke(row.key)}>
                            <Trash2 size={14} />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[12px] leading-snug text-muted">
          Revoking a key puts whoever used it back on the free plan. To give someone a plan with no key at all — a
          friend, or a payment made another way — use their account on the Accounts tab.
        </p>
      </Panel>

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

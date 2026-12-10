import { useEffect, useState } from 'react';
import { Wrench } from 'lucide-react';
import { Button, Field, Toggle, inputClass } from '../ui';
import { Notice, Panel, Saving } from './shared';
import { adminApi, type SiteSettingsForm } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import { useSite } from '../../state/SiteContext';

/**
 * Installation settings: the product name, signups, maintenance, the free-tier
 * limits and the maintenance tools. These are read live by the API, so a change
 * applies on the next request rather than after a restart.
 */
export function AdminSettings() {
  const toast = useToast();
  const { refresh } = useSite();
  const [form, setForm] = useState<SiteSettingsForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [pruning, setPruning] = useState(false);

  useEffect(() => {
    adminApi
      .settings()
      .then(({ settings }) => setForm(settings))
      .catch((cause) => toast.push((cause as Error).message, 'error'));
  }, [toast]);

  if (!form) return <p className="py-8 text-center text-[13px] text-muted">Loading settings…</p>;

  const set = <K extends keyof SiteSettingsForm>(key: K, value: SiteSettingsForm[K]) =>
    setForm({ ...form, [key]: value });

  const save = async (next: SiteSettingsForm = form, message = 'Settings saved.') => {
    setSaving(true);
    try {
      const result = await adminApi.saveSettings(next);
      setForm(result.settings);
      await refresh();
      toast.push(message, 'success');
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Panel title="This installation" hint="Shown in the sidebar, the browser tab and outgoing email." action={<Saving active={saving} />}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Product name" htmlFor="site-name">
            <input
              id="site-name"
              className={inputClass}
              value={form.appName}
              onChange={(event) => set('appName', event.target.value)}
              maxLength={60}
            />
          </Field>
          <Field
            label="Support email"
            hint="Shown to people who cannot sign in, and copied on new-account notices."
            htmlFor="site-support"
          >
            <input
              id="site-support"
              className={inputClass}
              value={form.supportEmail}
              onChange={(event) => set('supportEmail', event.target.value)}
              inputMode="email"
              placeholder="help@example.com"
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Login screen note" hint="A line under the sign-in form. Leave blank to hide it." htmlFor="site-login-note">
              <input
                id="site-login-note"
                className={inputClass}
                value={form.loginNote}
                onChange={(event) => set('loginNote', event.target.value)}
                maxLength={160}
                placeholder="Private server for the Friday night group."
              />
            </Field>
          </div>
        </div>
        <div className="mt-3">
          <Button size="sm" onClick={() => void save()} loading={saving}>
            Save
          </Button>
        </div>
      </Panel>

      <Panel title="Access" hint="Control who can create an account on this server.">
        <div className="space-y-1.5">
          <Toggle
            checked={form.allowSignups}
            onChange={(next) => set('allowSignups', next)}
            label="Let people create their own account"
            description="Off means only accounts you create in the Accounts tab can sign in."
          />
          <div className="pt-1.5">
            <Field label="Plan for new accounts" htmlFor="site-plan">
              <select
                id="site-plan"
                className={`${inputClass} w-48`}
                value={form.defaultPlan}
                onChange={(event) => set('defaultPlan', event.target.value as 'free' | 'pro')}
              >
                <option value="free">Free</option>
                <option value="pro">Pro (all features)</option>
              </select>
            </Field>
          </div>
        </div>
        <div className="mt-3">
          <Button size="sm" onClick={() => void save()} loading={saving}>
            Save access
          </Button>
        </div>
      </Panel>

      <Panel title="Free tier limits" hint="Applied the next time a bot starts. Pro accounts are never limited.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cloud minutes per day" hint="0 turns cloud bots off for free accounts." htmlFor="limit-minutes">
            <input
              id="limit-minutes"
              className={inputClass}
              type="number"
              min={0}
              max={1440}
              step={30}
              value={form.freeCloudMinutesPerDay}
              onChange={(event) => set('freeCloudMinutesPerDay', Number(event.target.value))}
            />
          </Field>
          <Field label="Cloud bots per account" htmlFor="limit-slots">
            <input
              id="limit-slots"
              className={inputClass}
              type="number"
              min={0}
              max={50}
              value={form.freeCloudBotSlots}
              onChange={(event) => set('freeCloudBotSlots', Number(event.target.value))}
            />
          </Field>
          <Field label="Bots per account" htmlFor="limit-bots">
            <input
              id="limit-bots"
              className={inputClass}
              type="number"
              min={1}
              max={500}
              value={form.maxLocalBots}
              onChange={(event) => set('maxLocalBots', Number(event.target.value))}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button size="sm" onClick={() => void save()} loading={saving}>
            Save limits
          </Button>
        </div>
      </Panel>

      <Panel title="Maintenance" hint="A banner for everyone except admins. Bots already running keep running.">
        <Toggle
          checked={form.maintenanceMode}
          onChange={(next) => set('maintenanceMode', next)}
          label="Show a maintenance notice"
          description="Admins keep full access, so you can turn it back off."
        />
        <div className="mt-2">
          <Field label="Message" htmlFor="maintenance-message">
            <input
              id="maintenance-message"
              className={inputClass}
              value={form.maintenanceMessage}
              onChange={(event) => set('maintenanceMessage', event.target.value)}
              maxLength={200}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button size="sm" onClick={() => void save()} loading={saving}>
            Save maintenance notice
          </Button>
        </div>
      </Panel>

      <Panel title="Housekeeping" hint="Safe to run at any time. Nothing in game is interrupted.">
        <p className="text-[12.5px] leading-relaxed text-muted">
          Removes plugin bindings and usage rows whose account or bot no longer exists. Useful after a big cleanup of
          accounts.
        </p>
        <div className="mt-3">
          <Button
            size="sm"
            variant="secondary"
            loading={pruning}
            icon={<Wrench size={14} />}
            onClick={async () => {
              setPruning(true);
              try {
                await adminApi.prune();
                toast.push('Orphan rows removed.', 'success');
              } catch (cause) {
                toast.push((cause as Error).message, 'error');
              } finally {
                setPruning(false);
              }
            }}
          >
            Clean up leftovers
          </Button>
        </div>
      </Panel>

      <Notice tone="info">
        These settings live in the database, not in environment variables, so they survive a redeploy. The environment
        still wins for anything it sets at boot, such as the port and the JWT secret.
      </Notice>
    </div>
  );
}

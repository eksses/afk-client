import { useEffect, useState } from 'react';
import { Mail, MailCheck, Send } from 'lucide-react';
import { Button, Field, Toggle, inputClass } from '../ui';
import { Notice, Panel, Saving } from './shared';
import { adminApi, type SmtpForm } from '../../lib/api';
import { useToast } from '../../state/ToastContext';

/**
 * Outgoing email.
 *
 * Host, port, security, credentials and the from-address, saved as you press
 * Save. The password is write-only: the API returns `hasPassword`, never the
 * value, so an admin can replace it but not read it back.
 *
 * Two checks are offered because SMTP mistakes are boring and common:
 * "Test connection" logs in and disconnects, "Send a test" delivers a message.
 */
export function AdminEmail() {
  const toast = useToast();
  const [form, setForm] = useState<SmtpForm | null>(null);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    adminApi
      .email()
      .then(({ settings }) => setForm(settings))
      .catch((cause) => toast.push((cause as Error).message, 'error'));
  }, [toast]);

  if (!form) return <p className="py-8 text-center text-[13px] text-muted">Loading email settings…</p>;

  const set = <K extends keyof SmtpForm>(key: K, value: SmtpForm[K]) => setForm({ ...form, [key]: value });

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      const { settings } = await adminApi.saveEmail({
        ...form,
        password: password || undefined,
        clearPassword
      });
      setForm(settings);
      setPassword('');
      setClearPassword(false);
      toast.push('Email settings saved.', 'success');
    } catch (cause) {
      const message = (cause as Error).message;
      setResult({ ok: false, text: message });
      toast.push(message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const verify = async () => {
    setChecking(true);
    setResult(null);
    try {
      const response = await adminApi.verifyEmail();
      setResult(
        response.ok
          ? { ok: true, text: 'Connected and signed in. Settings look right.' }
          : { ok: false, text: response.error ?? 'Could not connect.' }
      );
    } catch (cause) {
      setResult({ ok: false, text: (cause as Error).message });
    } finally {
      setChecking(false);
    }
  };

  const sendTest = async () => {
    setSending(true);
    setResult(null);
    try {
      const response = await adminApi.testEmail(testTo.trim() || form.fromEmail);
      setResult(
        response.ok
          ? { ok: true, text: `Test message sent to ${testTo.trim() || form.fromEmail}.` }
          : { ok: false, text: response.error ?? 'Sending failed.' }
      );
    } catch (cause) {
      setResult({ ok: false, text: (cause as Error).message });
    } finally {
      setSending(false);
    }
  };

  const presets = [
    { name: 'Gmail', host: 'smtp.gmail.com', port: 587, secure: false, note: 'Use an app password, not your account password.' },
    { name: 'Outlook', host: 'smtp-mail.outlook.com', port: 587, secure: false, note: 'Sign-in needs an app password on most accounts.' },
    { name: 'Fastmail', host: 'smtp.fastmail.com', port: 465, secure: true, note: 'Secure connection on 465.' },
    { name: 'Mailgun', host: 'smtp.mailgun.org', port: 587, secure: false, note: 'Use the SMTP credentials from the domain page.' }
  ];

  return (
    <div className="space-y-4">
      <Panel
        title="Outgoing email"
        hint="Used for sponsorship enquiries, new-account notices and admin alerts. Everything else works without it."
        action={<Saving active={saving} />}
      >
        <div className="mb-3">
          <Toggle
            checked={form.enabled}
            onChange={(next) => set('enabled', next)}
            label="Send email from this server"
            description="Off means messages are stored in the admin panel only and nothing leaves the machine."
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Mail server" hint="The SMTP hostname your provider gives you." htmlFor="smtp-host">
            <input
              id="smtp-host"
              className={inputClass}
              value={form.host}
              onChange={(event) => set('host', event.target.value)}
              placeholder="smtp.mailprovider.com"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Port" htmlFor="smtp-port">
              <input
                id="smtp-port"
                className={inputClass}
                type="number"
                min={1}
                max={65535}
                value={form.port}
                onChange={(event) => set('port', Number(event.target.value))}
              />
            </Field>
            <Field label="Security" htmlFor="smtp-secure">
              <select
                id="smtp-secure"
                className={inputClass}
                value={form.secure ? 'ssl' : form.requireTls ? 'starttls' : 'plain'}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm({ ...form, secure: value === 'ssl', requireTls: value === 'starttls' });
                }}
              >
                <option value="plain">Auto (587)</option>
                <option value="starttls">Require TLS</option>
                <option value="ssl">SSL/TLS (465)</option>
              </select>
            </Field>
          </div>
          <Field label="Username" hint="Often the full email address." htmlFor="smtp-user">
            <input
              id="smtp-user"
              className={inputClass}
              value={form.username}
              onChange={(event) => set('username', event.target.value)}
              autoComplete="off"
              placeholder="mailer@example.com"
            />
          </Field>
          <Field
            label="Password"
            hint={form.hasPassword ? 'A password is saved. Type a new one to replace it.' : 'Not saved yet.'}
            htmlFor="smtp-pass"
          >
            <input
              id="smtp-pass"
              className={inputClass}
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (clearPassword) setClearPassword(false);
              }}
              autoComplete="new-password"
              placeholder={form.hasPassword ? '••••••••' : 'app password'}
            />
            {form.hasPassword ? (
              <label className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted">
                <input
                  type="checkbox"
                  checked={clearPassword}
                  onChange={(event) => {
                    setClearPassword(event.target.checked);
                    if (event.target.checked) setPassword('');
                  }}
                  className="h-3.5 w-3.5"
                />
                Remove the saved password
              </label>
            ) : null}
          </Field>
          <Field label="From name" hint="Shown in the recipient's inbox." htmlFor="smtp-fromname">
            <input
              id="smtp-fromname"
              className={inputClass}
              value={form.fromName}
              onChange={(event) => set('fromName', event.target.value)}
              placeholder="AFK Studio"
            />
          </Field>
          <Field label="From address" hint="Must be allowed by your provider." htmlFor="smtp-fromemail">
            <input
              id="smtp-fromemail"
              className={inputClass}
              value={form.fromEmail}
              onChange={(event) => set('fromEmail', event.target.value)}
              inputMode="email"
              placeholder="hello@example.com"
            />
          </Field>
          <Field label="Reply-to" hint="Optional. Where replies should go." htmlFor="smtp-reply">
            <input
              id="smtp-reply"
              className={inputClass}
              value={form.replyTo}
              onChange={(event) => set('replyTo', event.target.value)}
              inputMode="email"
              placeholder="support@example.com"
            />
          </Field>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void save()} loading={saving} icon={<Mail size={14} />}>
            Save email settings
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void verify()} loading={checking} icon={<MailCheck size={14} />}>
            Test connection
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <div className="w-64">
            <Field label="Send a test to" htmlFor="smtp-test">
              <input
                id="smtp-test"
                className={inputClass}
                value={testTo}
                onChange={(event) => setTestTo(event.target.value)}
                inputMode="email"
                placeholder={form.fromEmail || 'you@example.com'}
              />
            </Field>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void sendTest()}
            loading={sending}
            disabled={!form.enabled || !form.host || !form.fromEmail}
            icon={<Send size={14} />}
          >
            Send test email
          </Button>
        </div>

        {result ? (
          <div className="mt-3">
            <Notice tone={result.ok ? 'ok' : 'stop'}>{result.text}</Notice>
          </div>
        ) : null}
      </Panel>

      <Panel title="Common servers" hint="Pick one to fill the server details. Credentials still come from the provider.">
        <div className="grid gap-2 sm:grid-cols-2">
          {presets.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() =>
                setForm({ ...form, host: preset.host, port: preset.port, secure: preset.secure, requireTls: false })
              }
              className="rounded-lg border border-line px-3 py-2 text-left hover:border-line-strong"
            >
              <p className="text-[12.5px] font-medium text-ink">{preset.name}</p>
              <p className="text-[11.5px] text-muted">
                {preset.host}:{preset.port} · {preset.note}
              </p>
            </button>
          ))}
        </div>
      </Panel>

      <Notice tone="info">
        Provider passwords are stored encrypted. If you use Gmail or Outlook, create an app password in the account's
        security settings — normal passwords are refused.
      </Notice>
    </div>
  );
}

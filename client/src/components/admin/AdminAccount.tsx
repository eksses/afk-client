import { useEffect, useState } from 'react';
import { KeyRound, Mail, UserRound } from 'lucide-react';
import { Button, Field, inputClass } from '../ui';
import { Notice, Panel, Saving, formatWhen } from './shared';
import { adminApi } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import { useAuth } from '../../state/AuthContext';

/**
 * The signed-in admin's own account.
 *
 * This is where the bootstrap `admin / admin` gets replaced. Changing the
 * password also clears the "default credentials" flag, which is what removes
 * the red banner from the overview.
 */
export function AdminAccount() {
  const toast = useToast();
  const { user, refresh } = useAuth();
  const [me, setMe] = useState<{
    email: string;
    username: string | null;
    displayName: string;
    createdAt: string;
    lastLoginAt: string | null;
    usingDefaultPassword: boolean;
  } | null>(null);

  const [profile, setProfile] = useState({ displayName: '', username: '' });
  const [pw, setPw] = useState({ current: '', next: '', repeat: '' });
  const [emailForm, setEmailForm] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const result = await adminApi.me();
      setMe(result);
      setProfile({ displayName: result.displayName, username: result.username ?? '' });
      setEmailForm((current) => ({ ...current, email: result.email }));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!me) return <p className="py-8 text-center text-[13px] text-muted">Loading your account…</p>;

  const changePassword = async () => {
    setError(null);
    if (pw.next.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (pw.next !== pw.repeat) {
      setError('The two new passwords do not match.');
      return;
    }
    setBusy('password');
    try {
      await adminApi.changePassword({ currentPassword: pw.current, newPassword: pw.next });
      toast.push('Password changed. Use it the next time you sign in.', 'success');
      setPw({ current: '', next: '', repeat: '' });
      await load();
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const changeEmail = async () => {
    setError(null);
    setBusy('email');
    try {
      await adminApi.changeEmail({ email: emailForm.email.trim(), password: emailForm.password });
      toast.push('Sign-in email updated.', 'success');
      setEmailForm({ ...emailForm, password: '' });
      await load();
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const changeProfile = async () => {
    setError(null);
    setBusy('profile');
    try {
      await adminApi.updateMe({
        displayName: profile.displayName.trim(),
        username: profile.username.trim() || undefined
      });
      toast.push('Profile updated.', 'success');
      await load();
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {me.usingDefaultPassword ? (
        <Notice tone="stop" title="This account still uses the default password">
          Change it below. Until you do, anyone who can reach this server can sign in as admin.
        </Notice>
      ) : null}
      {error ? <Notice tone="stop">{error}</Notice> : null}

      <Panel title="Your admin account" hint="Only your own sign-in details change here.">
        <dl className="grid gap-2 text-[12.5px] sm:grid-cols-2">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Sign-in name</dt>
            <dd className="font-medium text-ink">{me.username ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Email</dt>
            <dd className="truncate font-medium text-ink">{me.email}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Account created</dt>
            <dd className="text-ink">{new Date(me.createdAt).toLocaleDateString()}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Last signed in</dt>
            <dd className="text-ink">{formatWhen(me.lastLoginAt)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-[11.5px] text-muted">
          Signed in as {user?.displayName}. Other admins can be added from the Accounts tab.
        </p>
      </Panel>

      <Panel title="Change password" hint="At least 8 characters. Symbols and length both help.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Current password" htmlFor="pw-current">
            <input
              id="pw-current"
              className={inputClass}
              type="password"
              value={pw.current}
              onChange={(event) => setPw({ ...pw, current: event.target.value })}
              autoComplete="current-password"
            />
          </Field>
          <Field label="New password" htmlFor="pw-next">
            <input
              id="pw-next"
              className={inputClass}
              type="password"
              value={pw.next}
              onChange={(event) => setPw({ ...pw, next: event.target.value })}
              autoComplete="new-password"
            />
          </Field>
          <Field label="Repeat new password" htmlFor="pw-repeat">
            <input
              id="pw-repeat"
              className={inputClass}
              type="password"
              value={pw.repeat}
              onChange={(event) => setPw({ ...pw, repeat: event.target.value })}
              autoComplete="new-password"
            />
          </Field>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => void changePassword()}
            loading={busy === 'password'}
            disabled={!pw.current || pw.next.length < 8}
            icon={<KeyRound size={14} />}
          >
            Change password
          </Button>
          <Saving active={busy === 'password'} />
        </div>
      </Panel>

      <Panel title="Sign-in email" hint="Needed if you ever use password resets from your mail provider.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Email" htmlFor="admin-email">
            <input
              id="admin-email"
              className={inputClass}
              value={emailForm.email}
              onChange={(event) => setEmailForm({ ...emailForm, email: event.target.value })}
              inputMode="email"
            />
          </Field>
          <Field label="Your password" hint="Required, so a stray click cannot change it." htmlFor="admin-email-pw">
            <input
              id="admin-email-pw"
              className={inputClass}
              type="password"
              value={emailForm.password}
              onChange={(event) => setEmailForm({ ...emailForm, password: event.target.value })}
              autoComplete="current-password"
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void changeEmail()}
            loading={busy === 'email'}
            disabled={!emailForm.password || emailForm.email === me.email}
            icon={<Mail size={14} />}
          >
            Update email
          </Button>
        </div>
      </Panel>

      <Panel title="Display name and sign-in name" hint="The name is only cosmetic. The sign-in name replaces typing your email.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Display name" htmlFor="admin-name">
            <input
              id="admin-name"
              className={inputClass}
              value={profile.displayName}
              onChange={(event) => setProfile({ ...profile, displayName: event.target.value })}
              maxLength={60}
            />
          </Field>
          <Field label="Sign-in name" hint="Letters, numbers, dot, dash or underscore." htmlFor="admin-username">
            <input
              id="admin-username"
              className={inputClass}
              value={profile.username}
              onChange={(event) => setProfile({ ...profile, username: event.target.value })}
              maxLength={30}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void changeProfile()}
            loading={busy === 'profile'}
            icon={<UserRound size={14} />}
          >
            Save profile
          </Button>
        </div>
      </Panel>
    </div>
  );
}

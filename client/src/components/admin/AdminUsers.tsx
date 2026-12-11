import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Shield, ShieldOff, Trash2, UserX } from 'lucide-react';
import { Button, Field, inputClass } from '../ui';
import { Notice, Panel, formatWhen } from './shared';
import { adminApi, type AdminUserRow } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import { useAuth } from '../../state/AuthContext';
import { useCapabilities } from '../../state/CapabilityContext';

/**
 * Accounts.
 *
 * Admins can create, promote, pause, reset and delete accounts. The API
 * refuses the three dangerous self-locks (pause yourself, drop the last admin,
 * delete yourself), and the buttons here are disabled to match.
 */
export function AdminUsers() {
  const toast = useToast();
  const { user } = useAuth();
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [plan, setPlan] = useState<'all' | 'free' | 'pro'>('all');
  const caps = useCapabilities();
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ email: '', username: '', displayName: '', password: '', plan: 'free' as 'free' | 'pro', isAdmin: false });
  const [confirmDelete, setConfirmDelete] = useState<AdminUserRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await adminApi.users({ search, plan, limit: 100 });
      setRows(result.users);
      setTotal(result.total);
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, [search, plan]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const grant = async (row: AdminUserRow) => {
    setBusyId(row.id);
    try {
      await adminApi.grantPro(row.id, 'Granted from the Accounts tab');
      await load();
      toast.push(`${row.displayName} has Pro.`, 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const patch = async (row: AdminUserRow, body: Parameters<typeof adminApi.updateUser>[1], message: string) => {
    setBusyId(row.id);
    try {
      await adminApi.updateUser(row.id, body);
      toast.push(message, 'success');
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const resetPassword = async (row: AdminUserRow) => {
    const next = window.prompt(`New password for ${row.email} (at least 8 characters):`);
    if (!next) return;
    if (next.length < 8) {
      toast.push('Use at least 8 characters.', 'error');
      return;
    }
    await patch(row, { password: next }, `Password reset for ${row.displayName}.`);
  };

  const create = async () => {
    setCreating(true);
    try {
      await adminApi.createUser({
        email: draft.email.trim(),
        username: draft.username.trim() || undefined,
        displayName: draft.displayName.trim(),
        password: draft.password,
        plan: draft.plan,
        isAdmin: draft.isAdmin
      });
      toast.push('Account created.', 'success');
      setDraft({ email: '', username: '', displayName: '', password: '', plan: 'free', isAdmin: false });
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      {error ? <Notice tone="stop">{error}</Notice> : null}

      <Panel
        title={`Accounts (${total})`}
        hint="Pausing an account stops its bots and blocks sign-in. Deleting removes its bots and chat history too."
        action={
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Email, name or username"
                aria-label="Search accounts"
                className={`${inputClass} h-9 w-56 pl-8 text-[12.5px]`}
              />
            </div>
            {caps.showBilling ? (
              <select
                value={plan}
                onChange={(event) => setPlan(event.target.value as 'all' | 'free' | 'pro')}
                aria-label="Filter by plan"
                className={`${inputClass} h-9 w-28 text-[12.5px]`}
              >
                <option value="all">All plans</option>
                <option value="free">Free</option>
                <option value="pro">Pro</option>
              </select>
            ) : null}
          </div>
        }
      >
        {loading && rows.length === 0 ? (
          <p className="py-6 text-center text-[12.5px] text-muted">Loading accounts…</p>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-[12.5px] text-muted">No accounts match that search.</p>
        ) : (
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-[12.5px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-1 py-2 font-medium">Account</th>
                  <th className="px-1 py-2 font-medium">Plan</th>
                  <th className="px-1 py-2 font-medium">Bots</th>
                  <th className="px-1 py-2 font-medium">Last seen</th>
                  <th className="px-1 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => {
                  const isSelf = row.id === user?.id;
                  return (
                    <tr key={row.id} className={row.isActive ? '' : 'bg-surface-2/60'}>
                      <td className="px-1 py-2.5">
                        <p className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                          {row.displayName}
                          {row.isAdmin ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-brand/25 bg-brand-soft px-1.5 text-[10px] font-medium text-brand">
                              <Shield size={9} /> Admin
                            </span>
                          ) : null}
                          {!row.isActive ? (
                            <span className="rounded-full border border-wait/25 bg-wait-soft px-1.5 text-[10px] font-medium text-wait">
                              Paused
                            </span>
                          ) : null}
                          {isSelf ? <span className="text-[10px] text-muted">(you)</span> : null}
                        </p>
                        <p className="text-[11.5px] text-muted">{row.email}</p>
                      </td>
                      <td className="px-1 py-2.5">
                        <select
                          value={row.plan}
                          disabled={busyId === row.id}
                          onChange={(event) => {
                            // A plan set by hand is a manual sale with no key:
                            // record it as a grant so it shows in the audit log.
                            const next = event.target.value as 'free' | 'pro';
                            if (next === 'pro') {
                              void grant(row);
                              return;
                            }
                            void patch(row, { plan: next }, `${row.displayName} is now ${next}.`);
                          }}
                          aria-label={`Plan for ${row.displayName}`}
                          className="h-8 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink"
                        >
                          <option value="free">Free</option>
                          <option value="pro">Pro</option>
                        </select>
                      </td>
                      <td className="px-1 py-2.5 text-muted">
                        {row.bots} {row.running > 0 ? <span className="text-live">({row.running} live)</span> : null}
                      </td>
                      <td className="px-1 py-2.5 text-muted">
                        {row.lastLoginAt ? formatWhen(row.lastLoginAt) : 'never signed in'}
                      </td>
                      <td className="px-1 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => void resetPassword(row)}
                            disabled={busyId === row.id}
                            className="rounded-md px-2 py-1 text-[11.5px] font-medium text-muted hover:bg-surface-2 hover:text-ink"
                          >
                            Reset password
                          </button>
                          <button
                            type="button"
                            title={row.isAdmin ? 'Remove admin access' : 'Make admin'}
                            aria-label={row.isAdmin ? 'Remove admin access' : 'Make admin'}
                            disabled={busyId === row.id || isSelf}
                            onClick={() =>
                              void patch(
                                row,
                                { isAdmin: !row.isAdmin },
                                row.isAdmin ? 'Admin access removed.' : `${row.displayName} is now an admin.`
                              )
                            }
                            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40"
                          >
                            {row.isAdmin ? <ShieldOff size={14} /> : <Shield size={14} />}
                          </button>
                          <button
                            type="button"
                            title={row.isActive ? 'Pause account' : 'Let the account back in'}
                            aria-label={row.isActive ? 'Pause account' : 'Let the account back in'}
                            disabled={busyId === row.id || isSelf}
                            onClick={() =>
                              void patch(
                                row,
                                { isActive: !row.isActive },
                                row.isActive ? 'Account paused.' : 'Account can sign in again.'
                              )
                            }
                            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40"
                          >
                            <UserX size={14} className={row.isActive ? '' : 'text-wait'} />
                          </button>
                          <button
                            type="button"
                            title="Delete account"
                            aria-label={`Delete ${row.displayName}`}
                            disabled={busyId === row.id || isSelf}
                            onClick={() => setConfirmDelete(row)}
                            className="rounded-md p-1.5 text-muted hover:bg-stop-soft hover:text-stop disabled:opacity-40"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Create an account" hint="Useful when signups are closed, or to set someone up directly.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Email" htmlFor="new-email">
            <input
              id="new-email"
              className={inputClass}
              value={draft.email}
              onChange={(event) => setDraft({ ...draft, email: event.target.value })}
              inputMode="email"
              placeholder="player@example.com"
            />
          </Field>
          <Field label="Username" hint="Optional. Defaults to the part before the @" htmlFor="new-username">
            <input
              id="new-username"
              className={inputClass}
              value={draft.username}
              onChange={(event) => setDraft({ ...draft, username: event.target.value })}
              placeholder="player"
            />
          </Field>
          <Field label="Display name" htmlFor="new-name">
            <input
              id="new-name"
              className={inputClass}
              value={draft.displayName}
              onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
              placeholder="Player One"
            />
          </Field>
          <Field label="Temporary password" hint="At least 8 characters." htmlFor="new-password">
            <input
              id="new-password"
              className={inputClass}
              type="text"
              value={draft.password}
              onChange={(event) => setDraft({ ...draft, password: event.target.value })}
              placeholder="share this with them"
            />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {/* A plan picker on an installation with one tier is a lie in a
              dropdown. It only appears when there is something to grant. */}
          {caps.showBilling ? (
            <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
              <select
                value={draft.plan}
                onChange={(event) => setDraft({ ...draft, plan: event.target.value as 'free' | 'pro' })}
                className="h-9 rounded-md border border-line bg-surface px-2 text-[12.5px]"
              >
                <option value="free">Free plan</option>
                <option value="pro">Pro plan</option>
              </select>
            </label>
          ) : null}
          <label className="flex items-center gap-2 text-[12.5px] text-ink-soft">
            <input
              type="checkbox"
              checked={draft.isAdmin}
              onChange={(event) => setDraft({ ...draft, isAdmin: event.target.checked })}
              className="h-4 w-4"
            />
            Give admin access
          </label>
          <Button
            size="sm"
            onClick={() => void create()}
            loading={creating}
            disabled={!draft.email || !draft.displayName || draft.password.length < 8}
            icon={<Plus size={14} />}
          >
            Create account
          </Button>
        </div>
      </Panel>

      {confirmDelete ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-4">
            <h3 className="text-[14px] font-semibold text-ink">Delete {confirmDelete.displayName}?</h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              This removes the account, its {confirmDelete.bots} bot(s) and their chat history. It cannot be undone.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Button
                variant="danger"
                size="sm"
                onClick={async () => {
                  const row = confirmDelete;
                  setConfirmDelete(null);
                  setBusyId(row.id);
                  try {
                    await adminApi.deleteUser(row.id);
                    toast.push(`${row.displayName} removed.`, 'success');
                    await load();
                  } catch (cause) {
                    toast.push((cause as Error).message, 'error');
                  } finally {
                    setBusyId(null);
                  }
                }}
                icon={<Trash2 size={14} />}
              >
                Delete account
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                Keep it
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

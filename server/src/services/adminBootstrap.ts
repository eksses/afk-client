import { hashPassword, newId } from '../lib/tokens.js';
import { config } from '../config.js';
import type { Database } from '../db/index.js';

/**
 * First-boot admin account.
 *
 * A fresh installation has exactly one administrator: `admin` / `admin`, as
 * asked. That is deliberately weak, so the panel nags until the password (and
 * ideally the email) has been changed — the flag below drives that banner.
 *
 * Existing installations are left alone: if any admin already exists, nothing
 * is created and nothing is reset.
 */

export const DEFAULT_ADMIN_FLAG = 'admin.defaultCredentials';
const BOOTSTRAP_DONE = 'admin.bootstrapAt';

export interface AdminBootstrapResult {
  created: boolean;
  usingDefaultCredentials: boolean;
  email: string;
  username?: string;
}

export async function ensureAdminAccount(db: Database): Promise<AdminBootstrapResult> {
  const store = db.store;
  const admins = await store.users.countAdmins();

  if (admins > 0) {
    // An existing install is left alone: no account is created, no password is
    // reset. The flag is read, not recomputed, so a changed password stays
    // changed across restarts.
    const flag = await store.admin?.settings.get(DEFAULT_ADMIN_FLAG);
    return { created: false, usingDefaultCredentials: flag === '1', email: config.admin.email };
  }

  const username = config.admin.email.includes('@')
    ? config.admin.email.split('@')[0]!
    : config.admin.email;
  const email = config.admin.email.includes('@') ? config.admin.email : `${config.admin.email}@local`;
  const password = config.admin.password;

  const existing = (await store.users.findByUsername(username)) ?? (await store.users.findByEmail(email));

  let user;
  if (existing) {
    // An account with that name exists (e.g. a renamed install): promote it.
    await store.users.setAdmin(existing.id, true);
    await store.users.setActive(existing.id, true);
    await store.users.setUsername(existing.id, username);
    user = existing;
  } else {
    user = await store.users.create({
      id: newId(),
      email,
      username,
      displayName: config.admin.displayName,
      passwordHash: hashPassword(password)
    });
    await store.users.setAdmin(user.id, true);
  }

  // The bootstrap password is a known password: it was typed into an installer,
  // may sit in a shell history, and `admin`/`admin` was the old default. A fresh
  // install should nag until it has been changed, whether the installer generated
  // the password or a person chose it.
  await store.admin?.settings.set(DEFAULT_ADMIN_FLAG, '1');
  await store.admin?.settings.set(BOOTSTRAP_DONE, new Date().toISOString());
  await store.admin?.audit.append({
    id: newId(),
    actorId: 'system',
    actorEmail: 'system',
    action: 'admin.bootstrap',
    target: user.email,
    detail: 'First administrator created on boot'
  });

  return { created: true, usingDefaultCredentials: true, email: user.email, username };
}

/** True while the bootstrap password is still in use. */
export async function usesDefaultCredentials(db: Database): Promise<boolean> {
  const flag = await db.store.admin?.settings.get(DEFAULT_ADMIN_FLAG);
  return flag === '1';
}

export async function clearDefaultCredentialsFlag(db: Database): Promise<void> {
  await db.store.admin?.settings.remove(DEFAULT_ADMIN_FLAG);
}

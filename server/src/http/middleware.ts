import type { Context, MiddlewareHandler } from 'hono';
import { getServices } from './context.js';
import { verifyToken } from '../lib/tokens.js';
import type { IDataStore } from '../db/repositories.js';
import type { Plan, PublicUser, UserRecord } from '../types.js';

export interface AppEnv {
  Variables: {
    store: IDataStore;
    user: UserRecord;
    plan: Plan;
  };
}

/**
 * The account, as the account itself may see it.
 *
 * Deliberately narrow: no password hash, no active flag, no internal counters.
 * `isAdmin` is included because the clients genuinely branch on it to decide
 * whether a console exists — it is not an entitlement, it is "which product am
 * I looking at". `lastLoginAt` is the account's own fact about itself and is
 * useful in Settings ("last signed in"), so it stays.
 *
 * Anything a *different* account's row would need — the active flag, admin
 * notes, plan history — is only ever returned by the admin endpoints.
 */
export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    plan: user.plan,
    isPro: user.plan === 'pro',
    createdAt: user.createdAt,
    isAdmin: user.isAdmin,
    lastLoginAt: user.lastLoginAt
  };
}

export function bearerToken(c: Context): string | null {
  const header = c.req.header('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

/** Admin-only. Runs after requireUser(), so `user` is already resolved. */
export function requireAdmin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user || !user.isAdmin) return c.json({ error: 'Admins only.' }, 403);
    await next();
  };
}

/**
 * Session auth. Browsers send a Bearer token from the login screen;
 * the desktop app and BYO-server setups may use the same header.
 */
/**
 * Resolves the caller when there is a valid session, and says nothing when there
 * is not. For public endpoints that show slightly more to a signed-in account —
 * `/api/site` carries an admin-only nag flag, and a visitor must not see it, but
 * the tab must still load for them.
 *
 * A bad or expired token is treated as anonymous rather than as an error: this
 * never rejects, so it cannot turn a public page into a 401.
 */
export function optionalUser(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = bearerToken(c);
    if (token) {
      const payload = verifyToken(token);
      if (payload) {
        const user = await getServices().db.store.users.findById(payload.sub);
        if (user?.isActive) {
          c.set('user', user);
          c.set('plan', user.plan);
        }
      }
    }
    await next();
  };
}

export function requireUser(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    // Resolved per request so route modules can be imported before boot finishes.
    const { store } = getServices().db;
    const token = bearerToken(c);
    if (!token) return c.json({ error: 'Please sign in again.' }, 401);

    const payload = verifyToken(token);
    if (!payload) return c.json({ error: 'Your session expired. Please sign in again.' }, 401);

    const user = await store.users.findById(payload.sub);
    if (!user) return c.json({ error: 'Account not found.' }, 401);
    if (!user.isActive) {
      return c.json({ error: 'This account is paused. Contact the person who runs this server.' }, 403);
    }

    c.set('user', user);
    c.set('plan', user.plan);
    await next();
  };
}

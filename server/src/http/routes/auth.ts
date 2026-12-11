import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../../config.js';
import { hashPassword, newId, signToken, verifyPassword } from '../../lib/tokens.js';
import { toPublicUser, requireUser, type AppEnv } from '../middleware.js';
import { clearDefaultCredentialsFlag } from '../../services/adminBootstrap.js';
import { entitlements } from '../../services/entitlements.js';
import { getServices } from '../context.js';
import { readSite } from '../../services/siteConfig.js';
import { sendMail } from '../../services/mailer.js';
import { readVersion } from '../../lib/version.js';
import { quotaFor } from '../../services/quota.js';

const credentials = z.object({
  email: z.string().email('Enter a valid email address.').max(200),
  password: z.string().min(8, 'Use at least 8 characters.').max(200)
});

/** Sign-in accepts either the email address or the username ("admin"). */
const loginPayload = z.object({
  email: z.string().min(1, 'Enter your email or username.').max(200),
  password: z.string().min(1, 'Enter your password.').max(200)
});

const signup = credentials.extend({
  displayName: z.string().min(1, 'Add a name.').max(60)
});

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/signup', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = signup.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { db } = getServices();
  const { store } = db;
  const site = await readSite(db);

  if (!site.allowSignups) {
    return c.json(
      {
        error: site.supportEmail
          ? `New accounts are closed on this server. Ask ${site.supportEmail} for access.`
          : 'New accounts are closed on this server.'
      },
      403
    );
  }

  const email = parsed.data.email.toLowerCase();
  if (await store.users.findByEmail(email)) {
    return c.json({ error: 'An account with that email already exists.' }, 409);
  }

  const user = await store.users.create({
    id: newId(),
    email,
    displayName: parsed.data.displayName.trim(),
    passwordHash: hashPassword(parsed.data.password)
  });

  if (site.defaultPlan === 'pro') await store.users.setPlan(user.id, 'pro', null);

  // A quiet heads-up to the admin, only when mail is configured. Never blocks.
  if (site.supportEmail) {
    void sendMail(db, {
      to: site.supportEmail,
      subject: `New account on ${site.appName}`,
      text: `${user.displayName} (${user.email}) created an account at ${new Date().toISOString()}.`
    }).catch(() => {});
  }

  return c.json({
    token: signToken({ sub: user.id, email: user.email, plan: user.plan }),
    user: toPublicUser(user)
  });
});

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginPayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
  const identifier = parsed.data.email.trim().toLowerCase();
  const user =
    (await store.users.findByEmail(identifier)) ??
    (identifier.includes('@') ? null : await store.users.findByUsername(identifier));
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return c.json({ error: 'That email and password do not match.' }, 401);
  }
  if (!user.isActive) {
    return c.json({ error: 'This account is paused. Contact the person who runs this server.' }, 403);
  }
  await store.users.touchLogin(user.id);

  return c.json({
    token: signToken({ sub: user.id, email: user.email, plan: user.plan }),
    user: toPublicUser(user)
  });
});

/**
 * The signed-in account, plus what it is allowed.
 *
 * `quota` travels with the account because the plan is decided server-side and
 * a client should never work it out from the plan name: on a single-tier install
 * everybody has the unlimited allowance whatever their plan field says, and on a
 * selling install a free account has the free one. The phone shows these numbers
 * directly instead of inventing its own.
 */
authRoutes.get('/me', requireUser(), async (c) => {
  const user = c.get('user');
  const { db } = getServices();
  const fresh = (await db.store.users.findById(user.id)) ?? user;
  const site = await readSite(db);
  const view = entitlements(site);
  const quota = await quotaFor(db.store, fresh.id, fresh.plan, site);
  return c.json({
    user: toPublicUser(fresh),
    selling: view.selling,
    quota,
    // Whether this server has a paid tier at all. A phone that shows an
    // "upgrade" affordance on an install where nothing can be bought is a
    // dead end with a nice colour.
    paidTier: view.selling
  });
});

authRoutes.patch('/me', requireUser(), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      displayName: z.string().min(1).max(60).optional(),
      currentPassword: z.string().optional(),
      newPassword: z.string().min(8, 'Use at least 8 characters.').max(200).optional()
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
  const user = c.get('user');

  if (parsed.data.displayName) await store.users.setDisplayName(user.id, parsed.data.displayName.trim());

  if (parsed.data.newPassword) {
    if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
      return c.json({ error: 'Your current password is not correct.' }, 400);
    }
    await store.users.setPassword(user.id, hashPassword(parsed.data.newPassword));
    // The nag in the shell is driven by this flag. Changing the password from
    // the ordinary Settings screen has to clear it too, or the banner stays up
    // for an admin who has already done what it asked.
    if (user.isAdmin) await clearDefaultCredentialsFlag(getServices().db);
  }

  const updated = await store.users.findById(user.id);
  return c.json({ user: updated ? toPublicUser(updated) : null });
});

/** Public: tells the login screen which mode this server runs in. */
/**
 * What this server is, answered before anyone signs in.
 *
 * The phone app uses this to decide whether to mention plans at all: on a
 * single-tier install there is nothing to buy and nothing to redeem, so the
 * subject never comes up. `selling` is the honest field for that; `billingEnabled`
 * stays because clients in the wild still read it.
 */
authRoutes.get('/server-info', async (c) => {
  const { db } = getServices();
  const site = await readSite(db);
  const view = entitlements(site);
  return c.json({
    mode: db.store.info.mode,
    db: db.store.info,
    selling: view.selling,
    billingEnabled: view.selling,
    version: readVersion(),
    appName: site.appName,
    allowSignups: site.allowSignups,
    loginNote: site.loginNote,
    supportEmail: site.supportEmail
  });
});

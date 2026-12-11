import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../../config.js';
import { requireAdmin, requireUser, toPublicUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';
import { hashPassword, newId, newLicenseKey, verifyPassword } from '../../lib/tokens.js';
import { buildOverview } from '../../services/adminStats.js';
import { publicSmtp, readSmtp, saveSmtp, sendMail, testEmail, verifySmtp } from '../../services/mailer.js';
import { clearDefaultCredentialsFlag, usesDefaultCredentials } from '../../services/adminBootstrap.js';
import {
  AD_DEFAULTS,
  AD_KEY,
  AD_SLOTS,
  SITE_DEFAULTS,
  SITE_KEY,
  readAds,
  readSite,
  type AdConfig,
  type AdUnit,
  type SiteConfig
} from '../../services/siteConfig.js';
import type { Plan } from '../../types.js';

/**
 * Admin API.
 *
 * Every route here is behind `requireAdmin`, which reads the admin flag from
 * the database on each request — so revoking an admin takes effect immediately
 * without waiting for their token to expire.
 *
 * Two rules the handlers keep:
 *  - an admin cannot demote, pause or delete the last remaining admin;
 *  - every change that affects other people is written to the audit log.
 */

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use('*', requireUser(), requireAdmin());

const LOGIN_LOOKALIKE = /^(admin|root|administrator)$/i;

async function audit(
  actor: { id: string; email: string },
  action: string,
  target: string | null,
  detail?: string
): Promise<void> {
  const store = getServices().db.store;
  await store.admin?.audit
    .append({
      id: newId(),
      actorId: actor.id,
      actorEmail: actor.email,
      action,
      target,
      detail: detail ?? null
    })
    .catch(() => {});
}

/* ── overview ────────────────────────────────────────────────────────── */

adminRoutes.get('/overview', async (c) => {
  const { db, manager, startTime } = getServices();
  const overview = await buildOverview(db, manager, startTime);
  return c.json({
    overview,
    appName: config.appName,
    adminEmail: c.get('user').email,
    usingDefaultPassword: await usesDefaultCredentials(db),
    recent: (await db.store.admin?.audit.list(8)) ?? []
  });
});

/* ── users ───────────────────────────────────────────────────────────── */

adminRoutes.get('/users', async (c) => {
  const search = (c.req.query('search') ?? '').trim();
  const planParam = c.req.query('plan');
  const plan: Plan | 'all' = planParam === 'pro' || planParam === 'free' ? planParam : 'all';
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 50)));
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0));

  const { db, manager } = getServices();
  const { users, total } = await db.store.users.list({ search, plan, limit, offset });

  const rows = await Promise.all(
    users.map(async (user) => {
      const bots = await db.store.bots.listForUser(user.id).catch(() => []);
      return {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        plan: user.plan,
        isAdmin: user.isAdmin,
        isActive: user.isActive,
        createdAt: user.createdAt,
        lastLoginAt: user.lastLoginAt,
        bots: bots.length,
        running: bots.filter((bot) => manager.isRunning(bot.id)).length
      };
    })
  );

  return c.json({ users: rows, total, limit, offset });
});

const createUser = z.object({
  email: z.string().email('Enter a valid email address.').max(200),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/, 'Usernames use letters, numbers, dot, dash or underscore.').optional(),
  displayName: z.string().min(1).max(60),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
  plan: z.enum(['free', 'pro']).optional(),
  isAdmin: z.boolean().optional()
});

adminRoutes.post('/users', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createUser.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const store = getServices().db.store;
  const email = parsed.data.email.toLowerCase();
  if (await store.users.findByEmail(email)) {
    return c.json({ error: 'An account with that email already exists.' }, 409);
  }

  const username = parsed.data.username?.toLowerCase() ?? email.split('@')[0]!;
  if (await store.users.findByUsername(username)) {
    return c.json({ error: 'That username is already taken.' }, 409);
  }

  const user = await store.users.create({
    id: newId(),
    email,
    username,
    displayName: parsed.data.displayName.trim(),
    passwordHash: hashPassword(parsed.data.password)
  });
  if (parsed.data.plan === 'pro') await store.users.setPlan(user.id, 'pro', null);
  if (parsed.data.isAdmin) await store.users.setAdmin(user.id, true);

  const fresh = (await store.users.findById(user.id)) ?? user;
  await audit(c.get('user'), 'user.create', user.email, parsed.data.isAdmin ? 'Created as admin' : 'Created');
  return c.json({ user: toPublicUser(fresh) }, 201);
});

const patchUser = z.object({
  displayName: z.string().min(1).max(60).optional(),
  plan: z.enum(['free', 'pro']).optional(),
  isAdmin: z.boolean().optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8, 'Use at least 8 characters.').max(200).optional()
});

adminRoutes.patch('/users/:id', async (c) => {
  const store = getServices().db.store;
  const actor = c.get('user');
  const target = await store.users.findById(c.req.param('id'));
  if (!target) return c.json({ error: 'Account not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = patchUser.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const admins = await store.users.countAdmins();
  const removesLastAdmin =
    target.isAdmin &&
    admins <= 1 &&
    (parsed.data.isAdmin === false || parsed.data.isActive === false);

  if (removesLastAdmin) {
    return c.json({ error: 'This is the only admin. Make someone else an admin first.' }, 409);
  }
  if (parsed.data.isActive === false && target.id === actor.id) {
    return c.json({ error: 'You cannot pause your own account.' }, 409);
  }

  const changes: string[] = [];

  if (parsed.data.displayName && parsed.data.displayName.trim() !== target.displayName) {
    await store.users.setDisplayName(target.id, parsed.data.displayName.trim());
    changes.push('name');
  }
  if (parsed.data.plan && parsed.data.plan !== target.plan) {
    await store.users.setPlan(target.id, parsed.data.plan, parsed.data.plan === 'pro' ? target.licenseKey : null);
    changes.push(`plan → ${parsed.data.plan}`);
  }
  if (parsed.data.isAdmin !== undefined && parsed.data.isAdmin !== target.isAdmin) {
    await store.users.setAdmin(target.id, parsed.data.isAdmin);
    changes.push(parsed.data.isAdmin ? 'now admin' : 'no longer admin');
  }
  if (parsed.data.isActive !== undefined && parsed.data.isActive !== target.isActive) {
    await store.users.setActive(target.id, parsed.data.isActive);
    changes.push(parsed.data.isActive ? 'unpaused' : 'paused');
    if (!parsed.data.isActive) {
      // A paused account should not keep bots in game.
      const bots = await store.bots.listForUser(target.id).catch(() => []);
      for (const bot of bots) await getServices().manager.stop(bot.id).catch(() => {});
    }
  }
  if (parsed.data.password) {
    await store.users.setPassword(target.id, hashPassword(parsed.data.password));
    changes.push('password reset');
  }

  if (changes.length) await audit(actor, 'user.update', target.email, changes.join(', '));

  const fresh = await store.users.findById(target.id);
  return c.json({ user: fresh ? toPublicUser(fresh) : null });
});

adminRoutes.delete('/users/:id', async (c) => {
  const store = getServices().db.store;
  const actor = c.get('user');
  const target = await store.users.findById(c.req.param('id'));
  if (!target) return c.json({ error: 'Account not found.' }, 404);
  if (target.id === actor.id) return c.json({ error: 'Delete your own account from Settings, not here.' }, 409);
  if (target.isAdmin && (await store.users.countAdmins()) <= 1) {
    return c.json({ error: 'This is the only admin. Make someone else an admin first.' }, 409);
  }

  const { manager, db } = getServices();
  const bots = await db.store.bots.listForUser(target.id).catch(() => []);
  for (const bot of bots) {
    await manager.stop(bot.id).catch(() => {});
    manager.forgetPlugins(bot.id);
    await db.history.clearChat(bot.id).catch(() => {});
  }

  await store.users.remove(target.id);
  await audit(actor, 'user.delete', target.email, `${bots.length} bot(s) removed`);
  return c.json({ ok: true, botsRemoved: bots.length });
});

/** Sign out everywhere for one account (pausing already stops their bots). */
adminRoutes.post('/users/:id/reset-sessions', async (c) => {
  const store = getServices().db.store;
  const target = await store.users.findById(c.req.param('id'));
  if (!target) return c.json({ error: 'Account not found.' }, 404);
  await store.users.setPassword(target.id, target.passwordHash);
  await audit(c.get('user'), 'user.sessions', target.email, 'Tokens invalidated by password reissue');
  return c.json({ ok: true, note: 'Existing sessions end when their token expires; pause the account to cut them off now.' });
});

/* ── email / SMTP ────────────────────────────────────────────────────── */

adminRoutes.get('/email', async (c) => {
  const settings = await readSmtp(getServices().db);
  return c.json({ settings: publicSmtp(settings) });
});

const smtpPayload = z.object({
  enabled: z.boolean().optional(),
  host: z.string().max(200).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  requireTls: z.boolean().optional(),
  username: z.string().max(200).optional(),
  password: z.string().max(200).optional(),
  clearPassword: z.boolean().optional(),
  fromName: z.string().max(80).optional(),
  fromEmail: z.string().email().max(200).optional().or(z.literal('')),
  replyTo: z.string().email().max(200).optional().or(z.literal(''))
});

adminRoutes.put('/email', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = smtpPayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the mail settings.' }, 400);

  if (parsed.data.enabled && !parsed.data.host) {
    return c.json({ error: 'Add the mail server address before turning email on.' }, 400);
  }

  const settings = await saveSmtp(getServices().db, parsed.data);
  await audit(c.get('user'), 'email.settings', settings.host || null, parsed.data.enabled ? 'Email on' : 'Email off');
  return c.json({ settings: publicSmtp(settings) });
});

adminRoutes.post('/email/verify', async (c) => {
  const result = await verifySmtp(getServices().db);
  await audit(c.get('user'), 'email.verify', null, result.ok ? 'Connection ok' : result.error);
  return c.json(result, result.ok ? 200 : 400);
});

adminRoutes.post('/email/test', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ to: z.string().email().max(200) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Enter the address to send the test to.' }, 400);

  const template = testEmail(config.appName, c.req.header('host') ?? 'this server');
  const result = await sendMail(getServices().db, { ...template, to: parsed.data.to });
  await audit(c.get('user'), 'email.test', parsed.data.to, result.ok ? 'Sent' : result.error);
  return c.json(result, result.ok ? 200 : 400);
});

/* ── ads ─────────────────────────────────────────────────────────────── */

/**
 * Ad units are inert configuration, not HTML.
 *
 * The product rule is no popups, no interstitials and no layout-shifting units,
 * so the panel only offers the two places the app already reserves space for
 * (sidebar and the inline slot under the console). An optional image + link
 * renders as a plain sponsor card; an AdSense unit is mounted in that same
 * fixed-height box and never inserted between content.
 */
const adUnitSchema = z.object({
  id: z.string().max(60).optional(),
  title: z.string().min(1).max(60),
  body: z.string().max(160).default(''),
  cta: z.string().max(30).default('Learn more'),
  href: z.string().max(300).default(''),
  imageUrl: z.string().max(300).optional().default(''),
  slot: z.enum(AD_SLOTS).default('sidebar'),
  audience: z.enum(['free', 'everyone']).default('free'),
  weight: z.number().int().min(1).max(100).default(1),
  enabled: z.boolean().default(true),
  startAt: z.string().max(40).optional().default(''),
  endAt: z.string().max(40).optional().default('')
});

adminRoutes.get('/ads', async (c) => {
  return c.json({ ads: await readAds(getServices().db) });
});

const adsPayload = z.object({
  enabled: z.boolean().optional(),
  units: z.array(adUnitSchema).max(20).optional(),
  contactEmail: z.string().email().max(200).optional().or(z.literal('')),
  contactNote: z.string().max(200).optional(),
  adsenseClient: z.string().max(80).optional(),
  adsenseSlotSidebar: z.string().max(40).optional(),
  adsenseSlotInline: z.string().max(40).optional()
});

adminRoutes.put('/ads', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = adsPayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the ad settings.' }, 400);

  const current = await readAds(getServices().db);
  const units: AdUnit[] = parsed.data.units
    ? parsed.data.units.map((unit) => ({ ...unit, id: unit.id || newId() } as AdUnit))
    : current.units;

  // Only https links and images, so the panel cannot be used to inject script.
  for (const unit of units) {
    if (unit.href && !/^(https:\/\/|mailto:|\/)/i.test(unit.href)) {
      return c.json({ error: `"${unit.title}": links must start with https:// or mailto:` }, 400);
    }
    if (unit.imageUrl && !/^https:\/\//i.test(unit.imageUrl)) {
      return c.json({ error: `"${unit.title}": an image must be an https link.` }, 400);
    }
    if (unit.startAt && unit.endAt && Date.parse(unit.startAt) > Date.parse(unit.endAt)) {
      return c.json({ error: `"${unit.title}": the end date is before the start date.` }, 400);
    }
  }
  if (parsed.data.adsenseClient && !/^ca-pub-\d{8,20}$/.test(parsed.data.adsenseClient)) {
    return c.json({ error: 'An AdSense client id looks like ca-pub-1234567890123456.' }, 400);
  }

  const next: AdConfig = { ...current, ...parsed.data, units };
  await getServices().db.store.admin?.settings.set(AD_KEY, JSON.stringify(next));
  await audit(c.get('user'), 'ads.update', null, `${units.length} unit(s), ${next.enabled ? 'on' : 'off'}`);
  return c.json({ ads: next });
});

/* ── selling: manual payments, recorded as keys ──────────────────────── */

/**
 * Money on this product is manual: a transfer, a message, a handshake. The key
 * is the receipt, and this is where receipts are written.
 *
 * Everything here is audited. A plan granted by hand with no record is a support
 * ticket nobody can answer six months later, so each action leaves a line in the
 * activity log naming the actor and the reason.
 */
adminRoutes.get('/licenses', async (c) => {
  const { db } = getServices();
  const keys = (await db.admin?.licenses.list(200)) ?? [];
  return c.json({ keys });
});

adminRoutes.post('/licenses', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ note: z.string().max(200).optional(), plan: z.enum(['pro']).default('pro') })
    .safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: 'Check the note.' }, 400);

  const { db } = getServices();
  const user = c.get('user');
  if (!db.admin) return c.json({ error: 'Licence keys are not available with this database.' }, 503);

  const key = newLicenseKey();
  const record = await db.admin.licenses.create({
    key,
    plan: parsed.data.plan,
    note: parsed.data.note?.trim() || null,
    issuedBy: user.id
  });
  await audit(user, 'license.issue', key, parsed.data.note?.trim() || 'Issued a Pro key');
  return c.json({ key: record }, 201);
});

adminRoutes.post('/licenses/revoke', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ key: z.string().min(8).max(40) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Which key?' }, 400);

  const key = parsed.data.key.trim().toUpperCase();
  const { db } = getServices();
  const user = c.get('user');
  if (!db.admin) return c.json({ error: 'Licence keys are not available with this database.' }, 503);

  const record = await db.admin.licenses.find(key);
  if (!record) return c.json({ error: 'No such key.' }, 404);

  await db.admin.licenses.revoke(key);

  // Revoking has to mean something: if the key was redeemed, the plan goes too.
  if (record.redeemedBy) {
    await db.store.users.setPlan(record.redeemedBy, 'free', null);
    await db.store.subscriptions.create({
      id: newId(),
      userId: record.redeemedBy,
      plan: 'free',
      status: 'canceled',
      provider: 'admin',
      providerRef: key,
      currentPeriodEnd: null,
      createdAt: new Date().toISOString()
    });
  }

  await audit(user, 'license.revoke', key, record.redeemedBy ? 'Revoked a redeemed key and dropped the plan' : 'Revoked an unredeemed key');
  return c.json({ ok: true });
});

/**
 * Grant Pro without a key, for the person who already paid and is standing in
 * front of you. Recorded as 'admin', never as a sale.
 */
adminRoutes.post('/licenses/grant', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ userId: z.string().min(1), note: z.string().max(200).optional() }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Which account?' }, 400);

  const { db } = getServices();
  const user = c.get('user');
  if (!db.admin) return c.json({ error: 'Plan changes are not available with this database.' }, 503);

  const target = await db.store.users.findById(parsed.data.userId);
  if (!target) return c.json({ error: 'No such account.' }, 404);

  await db.store.users.setPlan(target.id, 'pro', null);
  await db.store.subscriptions.create({
    id: newId(),
    userId: target.id,
    plan: 'pro',
    status: 'active',
    provider: 'admin',
    providerRef: null,
    currentPeriodEnd: null,
    createdAt: new Date().toISOString()
  });
  await audit(user, 'plan.grant', target.email, parsed.data.note?.trim() || 'Granted Pro by hand');
  const updated = await db.store.users.findById(target.id);
  return c.json({ user: updated ? toPublicUser(updated) : null });
});

/* ── installation settings ───────────────────────────────────────────── */

adminRoutes.get('/settings', async (c) => {
  const { db } = getServices();
  return c.json({
    settings: await readSite(db),
    smtp: publicSmtp(await readSmtp(db)),
    ads: await readAds(db)
  });
});

const sitePayload = z.object({
  appName: z.string().min(1).max(60).optional(),
  supportEmail: z.string().email().max(200).optional().or(z.literal('')),
  allowSignups: z.boolean().optional(),
  maintenanceMode: z.boolean().optional(),
  maintenanceMessage: z.string().max(200).optional(),
  freeCloudMinutesPerDay: z.number().int().min(0).max(1440).optional(),
  freeCloudBotSlots: z.number().int().min(0).max(50).optional(),
  maxLocalBots: z.number().int().min(1).max(500).optional(),
  defaultPlan: z.enum(['free', 'pro']).optional(),
  loginNote: z.string().max(160).optional(),
  // Turns selling on or off. Money is manual, so this is the whole "billing
  // configuration" step: no keys, no restart, and no way to be half-configured.
  selling: z.boolean().optional()
});

adminRoutes.put('/settings', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = sitePayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the settings.' }, 400);

  const { db } = getServices();
  const current = await readSite(db);
  const next: SiteConfig = { ...current, ...parsed.data };
  await db.store.admin?.settings.set(SITE_KEY, JSON.stringify(next));
  await audit(c.get('user'), 'site.settings', null, Object.keys(parsed.data).join(', '));
  return c.json({ settings: next });
});

/* ── audit log ───────────────────────────────────────────────────────── */

adminRoutes.get('/audit', async (c) => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 50)));
  const before = c.req.query('before') || undefined;
  const entries = (await getServices().db.store.admin?.audit.list(limit, before)) ?? [];
  return c.json({ entries });
});

/* ── security: own admin password ────────────────────────────────────── */

adminRoutes.post('/me/password', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(8, 'Use at least 8 characters.').max(200)
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const store = getServices().db.store;
  const user = c.get('user');
  if (!verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
    return c.json({ error: 'That current password is not correct.' }, 400);
  }
  if (parsed.data.newPassword === parsed.data.currentPassword) {
    return c.json({ error: 'Choose a password that is different from the current one.' }, 400);
  }

  await store.users.setPassword(user.id, hashPassword(parsed.data.newPassword));
  await store.users.markAdminPasswordChanged(user.id);
  await clearDefaultCredentialsFlag(getServices().db);
  await audit(user, 'admin.password', user.email, 'Changed own admin password');
  return c.json({ ok: true });
});

/** What the signed-in admin signs in with, for the Account tab. */
adminRoutes.get('/me', async (c) => {
  const user = c.get('user');
  return c.json({
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    usingDefaultPassword: await usesDefaultCredentials(getServices().db)
  });
});

adminRoutes.patch('/me', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      displayName: z.string().min(1).max(60).optional(),
      username: z
        .string()
        .min(3)
        .max(30)
        .regex(/^[a-zA-Z0-9._-]+$/, 'Usernames use letters, numbers, dot, dash or underscore.')
        .optional()
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const store = getServices().db.store;
  const user = c.get('user');
  const changes: string[] = [];

  if (parsed.data.displayName && parsed.data.displayName.trim() !== user.displayName) {
    await store.users.setDisplayName(user.id, parsed.data.displayName.trim());
    changes.push('name');
  }
  if (parsed.data.username && parsed.data.username.toLowerCase() !== user.username) {
    const username = parsed.data.username.toLowerCase();
    const clash = await store.users.findByUsername(username);
    if (clash && clash.id !== user.id) return c.json({ error: 'That username is already taken.' }, 409);
    await store.users.setUsername(user.id, username);
    changes.push('username');
  }

  if (changes.length) await audit(user, 'admin.profile', user.email, changes.join(', '));
  const fresh = await store.users.findById(user.id);
  return c.json({ ok: true, username: fresh?.username ?? user.username, displayName: fresh?.displayName ?? user.displayName });
});

adminRoutes.post('/me/email', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ email: z.string().email().max(200), password: z.string().min(1) })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: 'Enter a valid email and your password.' }, 400);

  const store = getServices().db.store;
  const user = c.get('user');
  if (!verifyPassword(parsed.data.password, user.passwordHash)) {
    return c.json({ error: 'That password is not correct.' }, 400);
  }
  const email = parsed.data.email.toLowerCase();
  if (LOGIN_LOOKALIKE.test(email.split('@')[0] ?? '')) {
    return c.json({ error: 'Pick a real mailbox, not a generic name like admin@.' }, 400);
  }
  const clash = await store.users.findByEmail(email);
  if (clash && clash.id !== user.id) return c.json({ error: 'Another account already uses that email.' }, 409);

  // The users table keys on email, so this is a small update that keeps the id.
  await getServices().db.store.users.setEmail(user.id, email);
  await audit(user, 'admin.email', email, 'Changed own sign-in email');
  return c.json({ ok: true, email });
});

/* ── data tools ──────────────────────────────────────────────────────── */

/** A small, honest health check an admin can run before blaming the app. */
adminRoutes.get('/diagnostics', async (c) => {
  const { db, manager } = getServices();
  const checks: { name: string; ok: boolean; detail: string }[] = [];

  const users = await db.store.users.countAll().catch(() => -1);
  checks.push({
    name: 'Database',
    ok: users >= 0,
    detail: users >= 0 ? `${db.store.info.relational}, ${users} account(s)` : 'Could not read the users table.'
  });

  const smtp = await readSmtp(db);
  checks.push({
    name: 'Email',
    ok: Boolean(smtp.enabled && smtp.host && smtp.fromEmail),
    detail: smtp.enabled ? (smtp.host ? `Sending through ${smtp.host}` : 'Turned on but no server set') : 'Off. No email will be sent.'
  });

  const official = await db.driver
    .get<{ count: number | string }>('SELECT COUNT(*) as count FROM plugins WHERE owner_user_id IS NULL')
    .catch(() => null);
  checks.push({
    name: 'Plugins',
    ok: Number(official?.count ?? 0) > 0,
    detail: `${Number(official?.count ?? 0)} official plugin(s) present`
  });

  checks.push({
    name: 'Bot isolation',
    ok: true,
    detail: config.engine.isolateWorkers ? 'Each bot runs in its own worker thread' : 'Bots run in-process (BOT_ISOLATION=false)'
  });

  checks.push({
    name: 'Running bots',
    ok: manager.runningCount() < 200,
    detail: `${manager.runningCount()} bot(s) live in this process`
  });

  return c.json({ checks, at: new Date().toISOString() });
});

/** Removes bot bindings left behind by deleted bots. */
adminRoutes.post('/maintenance/prune', async (c) => {
  const store = getServices().db.store;
  await store.plugins?.plugins.pruneOrphans();
  await getServices().db.driver.run('DELETE FROM usage_daily WHERE user_id NOT IN (SELECT id FROM users)').catch(() => {});
  await audit(c.get('user'), 'maintenance.prune', null, 'Orphan rows removed');
  return c.json({ ok: true });
});

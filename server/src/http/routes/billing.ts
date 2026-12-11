import { Hono } from 'hono';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { entitlements } from '../../services/entitlements.js';
import { newLicenseKey } from '../../lib/tokens.js';
import { getServices } from '../context.js';
import { readSite } from '../../services/siteConfig.js';
import { requireUser, toPublicUser, type AppEnv } from '../middleware.js';
import { quotaFor } from '../../services/quota.js';
import type { SubscriptionRecord } from '../../types.js';

export const billingRoutes = new Hono<AppEnv>();

/** Which plans exist and what they cost. The UI renders this table directly. */
billingRoutes.get('/plans', async (c) => {
  const site = await readSite(getServices().db);
  const selling = entitlements(site).selling;
  return c.json({
    billingEnabled: selling,
    // No payments configured means no paid tier, not a free one hiding behind a
    // button. The interface renders one card and drops the word "upgrade".
    singleTier: !selling,
    plans: [
      {
        id: 'free',
        name: 'Free',
        priceLabel: '$0',
        period: 'forever',
        tagline: 'Run bots on your own PC, plus one cloud bot.',
        features: [
          'Unlimited bots on your PC',
          '1 cloud bot with 6 hours a day',
          'Live chat console on phone and desktop',
          'All AFK presets and auto-login',
          'A small sponsor card in the sidebar'
        ]
      },
      {
        id: 'pro',
        name: 'Pro',
        priceLabel: '$4',
        period: 'per month',
        tagline: 'Keep every bot online 24/7, from any device.',
        features: [
          'Unlimited 24/7 cloud bots',
          'No sponsor cards anywhere',
          'SOCKS5 proxy per bot',
          'Priority reconnect after server restarts',
          'Discord alerts when a bot is kicked',
          'Cloud chat history kept for 30 days'
        ]
      }
    // A plan appears only if there is a way to obtain it: paid, or an operator
    // who explicitly allowed the demo upgrade. Otherwise the page lists a tier
    // nobody can have.
    ].filter((plan) => plan.id === 'free' || selling || config.billing.allowDemo)
  });
});

billingRoutes.get('/quota', requireUser(), async (c) => {
  const user = c.get('user');
  const quota = await quotaFor(getServices().db.store, user.id, user.plan, await readSite(getServices().db));
  return c.json({ quota });
});

/**
 * The free upgrade, kept for demo boxes only.
 *
 * It used to be the fallback whenever Stripe was not configured, which meant
 * every self-hosted install shipped an endpoint that hands out the paid plan on
 * request. Now it needs AFK_ALLOW_DEMO=1 and a server that is not selling plans.
 */
billingRoutes.post('/demo-activate', requireUser(), async (c) => {
  const site = await readSite(getServices().db);
  if (entitlements(site).selling) {
    return c.json({ error: 'This server sells plans, so Pro is granted with a key.' }, 403);
  }
  if (!config.billing.allowDemo) {
    return c.json({ error: 'This server has no paid plans.' }, 404);
  }
  const { store } = getServices().db;
  const user = c.get('user');
  const license = newLicenseKey();
  await store.users.setPlan(user.id, 'pro', license);
  const record: SubscriptionRecord = {
    id: randomUUID(),
    userId: user.id,
    plan: 'pro',
    status: 'active',
    provider: 'admin',
    providerRef: 'demo',
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    createdAt: new Date().toISOString()
  };
  await store.subscriptions.create(record);
  const updated = await store.users.findById(user.id);
  return c.json({ user: updated ? toPublicUser(updated) : null, licenseKey: license });
});

/**
 * Redeem a key that an administrator issued.
 *
 * This used to check only that the string was shaped like a key —
 * `AFK-XXXX-XXXX-XXXX` — and then grant Pro. The format is printed on the
 * upgrade screen, so anyone could type one and be Pro forever. Payment here is
 * manual, which means the key *is* the receipt: it must exist in
 * `license_keys`, be unclaimed, and not have been revoked.
 *
 * The three refusals say different things on purpose. "Not a key" and "already
 * used" are different problems, and the person holding a real key needs to know
 * which one they have.
 */
billingRoutes.post('/license/activate', requireUser(), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ key: z.string().min(8).max(40) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Enter the key you were given.' }, 400);

  const key = parsed.data.key.trim().toUpperCase();
  const { store, admin } = getServices().db;
  const user = c.get('user');

  if (!admin) return c.json({ error: 'Licence keys are not available on this server.' }, 404);

  const record = await admin.licenses.find(key);
  if (!record) {
    return c.json({ error: 'That key was not issued by this server. Check it, or ask for a new one.' }, 400);
  }
  if (record.revokedAt) {
    return c.json({ error: 'That key was cancelled. Ask for a replacement.' }, 400);
  }
  if (record.redeemedBy && record.redeemedBy !== user.id) {
    return c.json({ error: 'That key has already been used on another account.' }, 409);
  }
  // Already spent on this very account. Answer plainly instead of re-granting:
  // a key is the receipt for one sale, and it is not a way to keep re-upgrading
  // after a revoke put the account back on free.
  if (record.redeemedBy === user.id) {
    return c.json({ error: 'That key has already been used on this account.' }, 409);
  }

  const claimed = await admin.licenses.redeem(key, user.id);
  if (!claimed) {
    // Someone redeemed it between the read and the write.
    return c.json({ error: 'That key has already been used.' }, 409);
  }

  await store.users.setPlan(user.id, 'pro', key);
  await store.subscriptions.create({
    id: randomUUID(),
    userId: user.id,
    plan: 'pro',
    status: 'active',
    provider: 'license',
    providerRef: key,
    currentPeriodEnd: null,
    createdAt: new Date().toISOString()
  });

  const updated = await store.users.findById(user.id);
  return c.json({ user: updated ? toPublicUser(updated) : null });
});

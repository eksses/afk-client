import { Hono } from 'hono';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { newLicenseKey } from '../../lib/tokens.js';
import { getServices } from '../context.js';
import { readSite } from '../../services/siteConfig.js';
import { requireUser, toPublicUser, type AppEnv } from '../middleware.js';
import { quotaFor } from '../../services/quota.js';
import type { SubscriptionRecord } from '../../types.js';

export const billingRoutes = new Hono<AppEnv>();

/** Which plans exist and what they cost. The UI renders this table directly. */
billingRoutes.get('/plans', (c) => {
  return c.json({
    billingEnabled: config.billing.enabled,
    // No payments configured means no paid tier, not a free one hiding behind a
    // button. The interface renders one card and drops the word "upgrade".
    singleTier: !config.billing.enabled,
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
    ].filter((plan) => plan.id === 'free' || config.billing.enabled || config.billing.allowDemo)
  });
});

billingRoutes.get('/quota', requireUser(), async (c) => {
  const user = c.get('user');
  const quota = await quotaFor(getServices().db.store, user.id, user.plan, await readSite(getServices().db));
  return c.json({ quota });
});

/**
 * Starts an upgrade. With Stripe configured this returns a hosted checkout
 * URL; without keys it returns a demo URL so the flow stays testable.
 */
billingRoutes.post('/checkout', requireUser(), async (c) => {
  const user = c.get('user');
  const origin = config.publicOrigin ?? c.req.header('origin') ?? 'http://localhost:5173';
  const body = await c.req.json().catch(() => ({} as { plan?: string }));
  const provider = z
    .object({ provider: z.enum(['stripe', 'lemonsqueezy']).optional() })
    .parse(body ?? {}).provider ?? 'stripe';

  // Nothing can be bought here. Saying so is better than a demo checkout that
  // only looks like a payment.
  if (!config.billing.enabled && !config.billing.allowDemo) {
    return c.json({ error: 'This server does not sell plans. Every feature is already on.' }, 404);
  }

  if (config.stripe.secretKey && config.stripe.priceId) {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.stripe.secretKey}`,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': config.stripe.priceId,
        'line_items[0][quantity]': '1',
        customer_email: user.email,
        'metadata[userId]': user.id,
        success_url: `${origin}/hosting?upgraded=1`,
        cancel_url: `${origin}/hosting?upgraded=0`
      })
    });
    const json = (await response.json()) as { url?: string; error?: { message?: string } };
    if (!response.ok || !json.url) {
      return c.json({ error: json.error?.message ?? 'Stripe did not accept the request.' }, 502);
    }
    return c.json({ url: json.url, provider });
  }

  // No keys configured: hand back a local confirmation route.
  return c.json({
    url: `${origin}/hosting?demo_checkout=${provider}`,
    provider,
    demo: true
  });
});

/**
 * The free upgrade, kept for demo boxes only.
 *
 * It used to be the fallback whenever Stripe was not configured, which meant
 * every self-hosted install shipped an endpoint that hands out the paid plan on
 * request. Now it needs AFK_ALLOW_DEMO=1 and a server that is not selling plans.
 */
billingRoutes.post('/demo-activate', requireUser(), async (c) => {
  if (config.billing.enabled) {
    return c.json({ error: 'Real billing is enabled on this server.' }, 403);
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
    provider: 'manual',
    providerRef: 'demo',
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    createdAt: new Date().toISOString()
  };
  await store.subscriptions.create(record);
  const updated = await store.users.findById(user.id);
  return c.json({ user: updated ? toPublicUser(updated) : null, licenseKey: license });
});

billingRoutes.post('/license/activate', requireUser(), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ key: z.string().min(8).max(40) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Enter the license key from your email.' }, 400);

  const key = parsed.data.key.trim().toUpperCase();
  if (!/^AFK-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) {
    return c.json({ error: 'That key does not look right. Keys look like AFK-7K2M-9QX4-PL8T.' }, 400);
  }

  const { store } = getServices().db;
  const user = c.get('user');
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

/** Stripe sends events here. Signature verification uses the raw body. */
billingRoutes.post('/webhook', async (c) => {
  if (!config.stripe.secretKey || !config.stripe.webhookSecret) {
    return c.json({ received: true, note: 'Billing is not configured on this server.' });
  }

  const raw = await c.req.text();
  const signature = c.req.header('stripe-signature') ?? '';

  try {
    const { constructEvent } = await import('../../lib/stripe.js');
    const event = constructEvent(raw, signature, config.stripe.webhookSecret);
    const { store } = getServices().db;

    if (event.type === 'checkout.session.completed' || event.type === 'customer.subscription.updated') {
      const userId = event.userId;
      if (userId) {
        await store.users.setPlan(userId, 'pro', null);
        await store.subscriptions.create({
          id: randomUUID(),
          userId,
          plan: 'pro',
          status: 'active',
          provider: 'stripe',
          providerRef: event.subscriptionId ?? null,
          currentPeriodEnd: event.currentPeriodEnd ?? null,
          createdAt: new Date().toISOString()
        });
      }
    }

    if (event.type === 'customer.subscription.deleted') {
      const userId = event.userId;
      if (userId) {
        await store.users.setPlan(userId, 'free', null);
        await store.subscriptions.create({
          id: randomUUID(),
          userId,
          plan: 'free',
          status: 'canceled',
          provider: 'stripe',
          providerRef: event.subscriptionId ?? null,
          currentPeriodEnd: null,
          createdAt: new Date().toISOString()
        });
      }
    }

    return c.json({ received: true });
  } catch (error) {
    return c.json({ error: (error as Error).message }, 400);
  }
});

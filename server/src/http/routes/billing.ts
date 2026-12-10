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
    billingEnabled: Boolean(config.stripe.secretKey),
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
    ]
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

/** Demo-only: activates Pro without Stripe. Disabled when Stripe keys exist. */
billingRoutes.post('/demo-activate', requireUser(), async (c) => {
  if (config.stripe.secretKey) {
    return c.json({ error: 'Real billing is enabled on this server.' }, 403);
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

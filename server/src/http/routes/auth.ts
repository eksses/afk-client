import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../../config.js';
import { hashPassword, newId, signToken, verifyPassword } from '../../lib/tokens.js';
import { toPublicUser, requireUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';

const credentials = z.object({
  email: z.string().email('Enter a valid email address.').max(200),
  password: z.string().min(8, 'Use at least 8 characters.').max(200)
});

const signup = credentials.extend({
  displayName: z.string().min(1, 'Add a name.').max(60)
});

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/signup', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = signup.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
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

  return c.json({
    token: signToken({ sub: user.id, email: user.email, plan: user.plan }),
    user: toPublicUser(user)
  });
});

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = credentials.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
  const user = await store.users.findByEmail(parsed.data.email);
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return c.json({ error: 'That email and password do not match.' }, 401);
  }

  return c.json({
    token: signToken({ sub: user.id, email: user.email, plan: user.plan }),
    user: toPublicUser(user)
  });
});

authRoutes.get('/me', requireUser(), async (c) => {
  return c.json({ user: toPublicUser(c.get('user')) });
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
  }

  const updated = await store.users.findById(user.id);
  return c.json({ user: updated ? toPublicUser(updated) : null });
});

/** Public: tells the login screen which mode this server runs in. */
authRoutes.get('/server-info', async (c) => {
  const { db } = getServices();
  return c.json({
    mode: db.store.info.mode,
    db: db.store.info,
    billingEnabled: Boolean(config.stripe.secretKey),
    version: '1.0.0'
  });
});

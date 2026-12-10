import { Hono } from 'hono';
import { z } from 'zod';
import { requireUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';
import { createBot, toPublicBot, updateBot } from '../../services/botService.js';
import { checkCanStartBot, quotaFor } from '../../services/quota.js';
import { readSite } from '../../services/siteConfig.js';
import { friendlyNetworkError } from '../../lib/friendly.js';
import type { BotInput } from '../../types.js';

const botPayload = z.object({
  name: z.string().min(1).max(40),
  edition: z.enum(['java', 'bedrock']),
  host: z.string().min(1).max(253),
  port: z.number().int().min(1).max(65535).nullish(),
  username: z.string().min(1).max(40),
  runMode: z.enum(['pc', 'cloud']),
  version: z.string().max(30).nullish(),
  authType: z.enum(['offline', 'microsoft', 'xbox']).nullish(),
  password: z.string().max(120).nullish(),
  joinCommand: z.string().max(120).nullish(),
  proxyUrl: z.string().max(200).nullish(),
  afkPreset: z.enum(['look_jump', 'sneak_walk', 'auto_swing', 'still']).nullish(),
  autoEat: z.boolean().nullish(),
  autoAuth: z.boolean().nullish(),
  autoReconnect: z.boolean().nullish()
});

const patchPayload = botPayload.partial();

export const botRoutes = new Hono<AppEnv>();

botRoutes.use('*', requireUser());

async function findOwnedBot(userId: string, botId: string) {
  const { store } = getServices().db;
  const bot = await store.bots.findById(botId);
  if (!bot || bot.userId !== userId) return null;
  return bot;
}

botRoutes.get('/', async (c) => {
  const { store } = getServices().db;
  const { manager } = getServices();
  const user = c.get('user');
  const bots = await store.bots.listForUser(user.id);
  const site = await readSite(getServices().db);
  const quota = await quotaFor(store, user.id, user.plan, site);
  return c.json({ bots: bots.map((bot) => toPublicBot(bot, manager)), quota });
});

botRoutes.post('/', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const parsed = botPayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
  const { manager } = getServices();

  // The admin panel can lower the cap for this installation at any time.
  const site = await readSite(getServices().db);
  const existing = await store.bots.listForUser(user.id);
  if (existing.length >= site.maxLocalBots) {
    return c.json(
      {
        error: `This server allows ${site.maxLocalBots} bot${site.maxLocalBots === 1 ? '' : 's'} per account. Remove one first.`,
        code: 'limit'
      },
      409
    );
  }

  try {
    const record = await createBot(store, user.id, parsed.data as BotInput);
    return c.json({ bot: toPublicBot(record, manager) }, 201);
  } catch (error) {
    return c.json({ error: (error as Error).message }, 400);
  }
});

botRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);
  const { manager } = getServices();
  return c.json({ bot: toPublicBot(bot, manager) });
});

botRoutes.patch('/:id', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = patchPayload.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { store } = getServices().db;
  const { manager } = getServices();

  try {
    const updated = await updateBot(store, bot, { ...bot, ...parsed.data } as BotInput);
    if (manager.isRunning(bot.id)) manager.setPreset(bot.id, updated.afkPreset);
    return c.json({ bot: toPublicBot(updated, manager) });
  } catch (error) {
    return c.json({ error: (error as Error).message }, 400);
  }
});

botRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const { store, history } = getServices().db;
  const { manager } = getServices();
  await manager.stop(bot.id);
  manager.forgetPlugins(bot.id);
  await history.clearChat(bot.id);
  await store.bots.remove(bot.id);
  return c.json({ ok: true });
});

botRoutes.post('/:id/start', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const { store } = getServices().db;
  const { manager } = getServices();

  const site = await readSite(getServices().db);
  const check = await checkCanStartBot(store, { id: user.id, plan: user.plan }, bot, site);
  if (!check.allowed) return c.json({ error: check.message, code: 'quota' }, 402);

  if (manager.runningCount() >= 200) {
    return c.json({ error: 'This server is at capacity. Try again in a moment.' }, 503);
  }

  await store.bots.update(bot.id, { status: 'connecting', statusDetail: 'Starting up' });
  const fresh = (await store.bots.findById(bot.id)) ?? bot;

  try {
    await manager.start(fresh);
  } catch (error) {
    await store.bots.update(bot.id, {
      status: 'needs_attention',
      statusDetail: friendlyNetworkError(error)
    });
    return c.json({ error: friendlyNetworkError(error) }, 502);
  }

  return c.json({ ok: true, bot: toPublicBot(fresh, manager) });
});

botRoutes.post('/:id/stop', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const { store } = getServices().db;
  const { manager } = getServices();
  await manager.stop(bot.id);
  await store.bots.update(bot.id, { status: 'offline', statusDetail: 'Stopped by you' });
  const fresh = (await store.bots.findById(bot.id)) ?? bot;
  return c.json({ ok: true, bot: toPublicBot(fresh, manager) });
});

botRoutes.post('/:id/chat', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ message: z.string().min(1).max(256) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Type a message first.' }, 400);

  const { manager, db } = getServices();
  if (!manager.isRunning(bot.id) || manager.getLive(bot.id)?.status !== 'online') {
    return c.json({ error: 'The bot is not in game yet, so it cannot send that.' }, 409);
  }

  const text = parsed.data.message;
  manager.sendChat(bot.id, text);
  const line = {
    id: crypto.randomUUID(),
    botId: bot.id,
    kind: 'chat' as const,
    sender: bot.username,
    message: text,
    createdAt: new Date().toISOString()
  };
  await db.history.appendChat(line);
  return c.json({ ok: true, line });
});

botRoutes.get('/:id/chat', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const limit = Math.min(300, Math.max(1, Number(c.req.query('limit') ?? 120)));
  const before = c.req.query('before') || undefined;
  const { history } = getServices().db;
  const lines = await history.listChat(bot.id, limit, before);
  return c.json({ lines });
});

botRoutes.get('/:id/logs', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);
  const { manager } = getServices();
  return c.json({ logs: manager.recentLogs(bot.id) });
});

botRoutes.post('/:id/test', async (c) => {
  const user = c.get('user');
  const bot = await findOwnedBot(user.id, c.req.param('id'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ message: z.string().min(1).max(256) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Type a message to test.' }, 400);

  const { manager } = getServices();
  const online = manager.isRunning(bot.id) && manager.getLive(bot.id)?.status === 'online';
  const reply = online
    ? `Sent to the server as ${bot.username}: ${parsed.data.message}`
    : `Test only — the bot is offline, so nothing was sent. Start the bot to talk to ${bot.host}.`;

  return c.json({
    reply,
    echoed: parsed.data.message,
    online,
    at: new Date().toISOString()
  });
});

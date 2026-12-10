import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../../config.js';
import { requireUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';
import { quotaFor } from '../../services/quota.js';
import { parseServerAddress } from '../../lib/validateAddress.js';

export const miscRoutes = new Hono<AppEnv>();

/** Server health, database mode and runtime facts for the Hosting page. */
miscRoutes.get('/status', async (c) => {
  const { db, manager, startTime } = getServices();
  const freeCloudHours = Math.round(config.quota.freeCloudMinutesPerDay / 60);
  return c.json({
    ok: true,
    uptimeSeconds: Math.round((Date.now() - startTime) / 1000),
    runtime: {
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      botsRunning: manager.runningCount(),
      isolation: config.engine.isolateWorkers ? 'worker threads' : 'in-process',
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024)
    },
    database: db.store.info,
    hosting: {
      mode: db.store.info.mode,
      modes: [
        {
          id: 'pc',
          name: 'Run on my PC',
          available: true,
          detail: 'Uses this computer. Free and unlimited. Bot stops when the PC sleeps.'
        },
        {
          id: 'cloud',
          name: 'Keep online 24/7',
          available: db.store.info.mode === 'cloud',
          detail:
            db.store.info.mode === 'cloud'
              ? `${freeCloudHours} hours a day free, unlimited with Pro.`
              : 'Connect this app to a cloud server to use 24/7 hosting.'
        }
      ]
    },
    billingEnabled: Boolean(config.stripe.secretKey)
  });
});

/** Small live check so the dashboard can show whether a server is up. */
miscRoutes.post('/ping', requireUser(), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      host: z.string().min(1).max(253),
      edition: z.enum(['java', 'bedrock']).default('java'),
      port: z.number().int().min(1).max(65535).nullish()
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: 'Enter a server address first.' }, 400);

  let address;
  try {
    address = parseServerAddress(parsed.data.host, parsed.data.edition, parsed.data.port ?? null);
  } catch (error) {
    return c.json({ error: (error as Error).message }, 400);
  }

  if (parsed.data.edition === 'bedrock') {
    // Bedrock ping needs the raknet handshake; skip the deep check and let the bot verify.
    return c.json({ reachable: true, unverified: true, note: 'Bedrock servers are checked when the bot connects.' });
  }

  const started = Date.now();
  try {
    const { status } = await import('minecraft-server-util');
    const result = await Promise.race([
      status(address.host, address.port, { timeout: 6000, enableSRV: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 7000))
    ]);
    const info = result as { version?: { name?: string }; players?: { online?: number; max?: number }; motd?: { clean?: string } };
    return c.json({
      reachable: true,
      latencyMs: Date.now() - started,
      version: info.version?.name ?? null,
      players: { online: info.players?.online ?? 0, max: info.players?.max ?? 0 },
      motd: (info.motd?.clean ?? '').slice(0, 140)
    });
  } catch {
    return c.json({
      reachable: false,
      latencyMs: Date.now() - started,
      note: 'No response from that address. The server may be offline, or it may hide its status.'
    });
  }
});

/** Minecraft Java versions that Mineflayer supports, newest first. */
miscRoutes.get('/versions', async (c) => {
  const fallback = ['1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2'];
  try {
    // `supportedVersions.pc` is the authoritative list Mineflayer can speak.
    const mcData = (await import('minecraft-data')) as unknown as {
      supportedVersions?: { pc: string[] };
      default?: { supportedVersions?: { pc: string[] } };
    };
    const list = mcData.supportedVersions?.pc ?? mcData.default?.supportedVersions?.pc ?? [];
    const versions = list
      .filter((version) => /^1\.(1[2-9]|2\d)(\.\d+)?$/.test(version))
      .reverse()
      .slice(0, 40);
    return c.json({ versions: versions.length ? versions : fallback });
  } catch {
    return c.json({ versions: fallback });
  }
});

/** AFK templates shown on the Presets tab. */
miscRoutes.get('/templates', (c) => {
  return c.json({
    templates: [
      {
        id: 'aternos-keepalive',
        name: 'Aternos keep-alive',
        blurb: 'Keeps a free Aternos server from going to sleep.',
        edition: 'java',
        icon: 'power',
        config: { afkPreset: 'look_jump', autoReconnect: true, joinCommand: null }
      },
      {
        id: 'smp-farm',
        name: 'SMP mob or XP farm',
        blurb: 'Swings at the farm spot so mobs keep spawning and XP keeps flowing.',
        edition: 'java',
        icon: 'swords',
        config: { afkPreset: 'auto_swing', autoEat: true, autoReconnect: true }
      },
      {
        id: 'authme-survival',
        name: 'AuthMe survival bot',
        blurb: 'Logs in automatically on cracked servers, then joins survival.',
        edition: 'java',
        icon: 'key',
        config: { autoAuth: true, afkPreset: 'sneak_walk', joinCommand: '/server survival' }
      },
      {
        id: 'bedrock-geyser',
        name: 'Bedrock Geyser AFK',
        blurb: 'For phone and console servers on port 19132.',
        edition: 'bedrock',
        icon: 'smartphone',
        config: { afkPreset: 'look_jump', autoReconnect: true }
      }
    ]
  });
});

/** Per-account preferences stored as key/value rows. */
miscRoutes.get('/settings', requireUser(), async (c) => {
  const user = c.get('user');
  const values = await getServices().db.store.settings.all(user.id);
  return c.json({ settings: values });
});

miscRoutes.put('/settings', requireUser(), async (c) => {
  const user = c.get('user');
  const parsed = z.record(z.string().max(40), z.string().max(400)).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Settings must be plain text values.' }, 400);

  const { store } = getServices().db;
  for (const [key, value] of Object.entries(parsed.data)) {
    await store.settings.set(user.id, key, value);
  }
  const values = await store.settings.all(user.id);
  return c.json({ settings: values });
});

miscRoutes.get('/quota', requireUser(), async (c) => {
  const user = c.get('user');
  const quota = await quotaFor(getServices().db.store, user.id, user.plan);
  return c.json({ quota });
});

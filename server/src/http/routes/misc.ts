import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../../config.js';
import { optionalUser, requireUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';
import { quotaFor } from '../../services/quota.js';
import { parseServerAddress } from '../../lib/validateAddress.js';
import { liveUnits, pickUnit, readAds, readSite } from '../../services/siteConfig.js';
import { readSmtp, sendMail } from '../../services/mailer.js';
import { usesDefaultCredentials } from '../../services/adminBootstrap.js';
import { entitlements } from '../../services/entitlements.js';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const miscRoutes = new Hono<AppEnv>();

/**
 * Public settings the shell needs before sign-in: product name, whether
 * signups are open, and the sponsor card to show a free account.
 *
 * Ads are assembled here rather than in the browser so a unit can be switched
 * off centrally, scheduled, and weighted between sponsors.
 */
/**
 * The "advertise here" form.
 *
 * Public on purpose: someone interested in sponsoring a slot does not have an
 * account. Submissions are rate-limited per IP, stored in the audit log so the
 * admin panel has them, and emailed to the address set for ad enquiries.
 */
const advertAttempts = new Map<string, { count: number; first: number }>();

miscRoutes.post('/advertise', async (c) => {
  const ip =
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'local';
  const now = Date.now();
  const attempt = advertAttempts.get(ip);
  if (attempt && now - attempt.first < 3_600_000 && attempt.count >= 5) {
    return c.json({ error: 'That is a few too many messages. Try again in an hour.' }, 429);
  }
  advertAttempts.set(ip, attempt && now - attempt.first < 3_600_000 ? { count: attempt.count + 1, first: attempt.first } : { count: 1, first: now });

  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      name: z.string().min(1, 'Add your name.').max(80),
      email: z.string().email('Enter a valid email address.').max(200),
      company: z.string().max(120).optional().default(''),
      message: z.string().min(10, 'Tell us a little about the campaign.').max(1200),
      budget: z.string().max(60).optional().default('')
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, 400);

  const { db } = getServices();
  const [site, ads] = await Promise.all([readSite(db), readAds(db)]);
  const inbox = ads.contactEmail || site.supportEmail;

  await db.store.admin?.audit.append({
    id: crypto.randomUUID(),
    actorId: 'advertise',
    actorEmail: parsed.data.email,
    action: 'ads.enquiry',
    target: parsed.data.company || parsed.data.name,
    detail: parsed.data.message.slice(0, 400)
  });

  if (inbox) {
    await sendMail(db, {
      to: inbox,
      subject: `Sponsorship enquiry from ${parsed.data.name}`,
      text: [
        `${parsed.data.name}${parsed.data.company ? ` (${parsed.data.company})` : ''} <${parsed.data.email}>`,
        parsed.data.budget ? `Budget: ${parsed.data.budget}` : '',
        '',
        parsed.data.message
      ]
        .filter(Boolean)
        .join('\n')
    }).catch(() => null);
  }

  return c.json({
    ok: true,
    delivered: Boolean(inbox),
    note: inbox
      ? 'Thank you. Your message is on its way.'
      : 'Thank you. The person running this server will see it in the admin panel.'
  });
});

/**
 * The published configuration, served by this install.
 *
 * Every client reads defaults.json from the repository; this endpoint exists so
 * a server can publish the same document on its own origin, which is what makes
 * a self-hosted install self-describing: the phone points at one address and
 * learns where everything else is from it.
 *
 * Read per request rather than cached at boot, because the file is edited by a
 * deploy and a stale config is exactly the failure this endpoint exists to stop.
 * A missing or broken file is not a 500: the response says which fields it could
 * not supply and the clients fall back to their own defaults.
 */
miscRoutes.get('/config', async (c) => {
  const { db } = getServices();
  const [site, raw] = await Promise.all([
    readSite(db),
    readFile(config.configFile, 'utf8').catch(() => null)
  ]);

  let published: Record<string, unknown> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      published = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      // A hand-edited file with a trailing comma should degrade to "this server
      // has no published config", not to a broken endpoint.
      published = {};
    }
  }

  // What this install knows for itself wins over the file: a self-hosted server
  // is by definition at its own origin, and the repository copy describes the
  // official one.
  const cloud = (published.cloud as Record<string, unknown> | undefined) ?? {};
  return c.json({
    ...published,
    cloud: {
      ...cloud,
      url: config.publicOrigin ?? (typeof cloud.url === 'string' ? cloud.url : null),
      label: site.appName || cloud.label || 'AFK Studio'
    },
    flags: {
      ...(published.flags as Record<string, unknown> | undefined),
      // The truth about this install, not the file's opinion about the official
      // one: signups are a per-server setting.
      allowSignups: site.allowSignups
    },
    // So a client can tell a served copy from a fetched one.
    servedBy: config.publicOrigin ?? 'this-server'
  });
});

miscRoutes.get('/site', optionalUser(), async (c) => {
  const { db } = getServices();
  const [site, ads] = await Promise.all([readSite(db), readAds(db)]);
  const plan = c.get('plan') ?? 'free';

  const sidebar = pickUnit(liveUnits(ads, plan, 'sidebar'));
  const inline = pickUnit(liveUnits(ads, plan, 'inline'));
  const smtp = await readSmtp(db).catch(() => null);

  return c.json({
    appName: site.appName,
    allowSignups: site.allowSignups,
    maintenance: { active: site.maintenanceMode, message: site.maintenanceMessage },
    supportEmail: site.supportEmail,
    loginNote: site.loginNote,
    adsEnabled: ads.enabled,
    adsense: ads.adsenseClient
      ? { client: ads.adsenseClient, sidebar: ads.adsenseSlotSidebar, inline: ads.adsenseSlotInline }
      : null,
    sponsor: { sidebar, inline },
    // Used by the Settings page to explain where mail comes from, never the password.
    emailConfigured: Boolean(smtp?.enabled && smtp?.host && smtp?.fromEmail),
    advertiseWith: ads.contactEmail || site.supportEmail || null,
    // Whether a paid tier exists at all. The shell hides every reference to
    // upgrading when it does not, so a self-hosted install reads as one product.
    billingEnabled: entitlements(site).selling,
    // 'hosted' sells plans and enforces the free tier; 'single-tier' has nothing
    // to sell and enforces nothing. Every client reads this to decide whether to
    // talk about plans at all, so one install can be a business and another can
    // be someone's own server without either lying to its users.
    installation: entitlements(site).mode,
    // The free tier, published so a client can show what it gets before signing
    // up. Numbers only; never another account's usage.
    freeTier: {
      cloudBotSlots: site.freeCloudBotSlots,
      cloudHoursPerDay: Math.round(site.freeCloudMinutesPerDay / 60),
      localBots: site.maxLocalBots
    },
    // Only ever true when the operator set AFK_ALLOW_DEMO=1. The client uses it
    // to decide whether a "switch Pro on for testing" control exists at all.
    demoBilling: config.billing.allowDemo && !entitlements(site).selling,
    // True while the bootstrap admin still uses the password from the installer.
    // Shown as a banner; never returned with the password itself.
    defaultAdminPassword: c.get('user')?.isAdmin ? await usesDefaultCredentials(db) : false
  });
});

/**
 * The version this build reports, read from the package manifest beside it.
 *
 * It is deliberately read from disk rather than baked in at build time: a
 * self-hosted copy is upgraded by replacing files, and the number in the file
 * is the truth about what is installed. If the file cannot be read the answer
 * is 'unknown' rather than a crash — a version string is not worth a 500.
 */
let cachedVersion: string | null = null;
function readVersion(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // dist/http/routes -> server/, or src/http/routes -> server/
    const manifest = JSON.parse(readFileSync(join(here, '..', '..', '..', 'package.json'), 'utf8')) as {
      version?: string;
    };
    cachedVersion = manifest.version ?? 'unknown';
  } catch {
    cachedVersion = 'unknown';
  }
  return cachedVersion;
}

/** Server health, database mode and runtime facts for the Hosting page. */
miscRoutes.get('/status', async (c) => {
  const { db, manager, startTime } = getServices();
  const site = await readSite(db);
  const freeCloudHours = Math.round(config.quota.freeCloudMinutesPerDay / 60);
  return c.json({
    ok: true,
    // Which build is answering. The installer compares this with the version it
    // is about to lay down, so an upgrade can report "1.1.1 -> 1.2.0" instead of
    // guessing, and a re-run of the same version can say so.
    version: readVersion(),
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
    billingEnabled: entitlements(site).selling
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
  const quota = await quotaFor(getServices().db.store, user.id, user.plan, await readSite(getServices().db));
  return c.json({ quota });
});

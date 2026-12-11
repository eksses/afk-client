import 'dotenv/config';
import path from 'node:path';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';

const env = process.env;

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

const dataDir = path.resolve(process.cwd(), env.DATA_DIR ?? 'data');

/**
 * Where the built client lives. `WEB_DIR` wins; otherwise `./public` (what the
 * installer produces) and then this repository's client build are tried, so
 * `npm run build && npm start` also serves the app. Null means "API only".
 */
function resolveWebDir(explicit: string | undefined): string | null {
  if (explicit?.trim()) return path.resolve(process.cwd(), explicit.trim());
  for (const candidate of ['public', path.join('..', 'client', 'dist')]) {
    const resolved = path.resolve(process.cwd(), candidate);
    if (existsSync(path.join(resolved, 'index.html'))) return resolved;
  }
  return null;
}

export const config = {
  port: Number(env.PORT ?? 4000),
  /** Shown in the UI, in email subjects and on the login screen. */
  appName: env.APP_NAME?.trim() || 'AFK Studio',
  /** Bootstrap admin, created on first boot if no admin exists. */
  admin: {
    email: (env.ADMIN_EMAIL?.trim() || 'admin').toLowerCase(),
    password: env.ADMIN_PASSWORD?.trim() || 'admin',
    displayName: env.ADMIN_NAME?.trim() || 'Administrator'
  },
  nodeEnv: env.NODE_ENV ?? 'development',
  /**
   * The published configuration document, if this checkout has one.
   *
   * The file at the repository root is the single source of truth for every
   * client: the Android app reads it from GitHub, and a running server serves
   * its own copy at /api/config so a self-hosted install hands the same answers
   * to its own clients. Absent in a packaged install that did not ship it, in
   * which case the endpoint returns what it knows and says so.
   */
  configFile: env.AFK_CONFIG_FILE?.trim() || path.resolve(process.cwd(), 'defaults.json'),
  publicOrigin: env.PUBLIC_ORIGIN?.trim() || null,
  jwtSecret: env.JWT_SECRET?.trim() || 'dev-only-secret-change-me',
  dataDir,
  dbFile: path.join(dataDir, 'mc-afk.db'),

  /**
   * A built client to serve from this same process, for self-hosted installs
   * where one port and one service is the whole point. When this folder exists
   * the browser app is served from `/` and the API keeps `/api` and `/ws`.
   */
  webDir: resolveWebDir(env.WEB_DIR),

  /** 'local' (SQLite) or 'cloud' (Neon PostgreSQL + MongoDB). */
  dbModeRequested: (env.DB_MODE ?? '').toLowerCase() === 'cloud' ? 'cloud' : 'local',
  databaseUrl: env.DATABASE_URL?.trim() || null,
  mongodbUri: env.MONGODB_URI?.trim() || null,

  stripe: {
    secretKey: env.STRIPE_SECRET_KEY?.trim() || null,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
    priceId: env.STRIPE_PRICE_PRO_MONTHLY?.trim() || null
  },

  /**
   * Is there a paid tier on this installation at all?
   *
   * A self-hosted server has no Stripe keys, and the old behaviour was to fall
   * back to a "demo" that upgraded anyone to Pro for free on request. That is
   * not a demo, it is a hole: the plan everyone could take was the paid one, and
   * the only guard was a payment integration being absent.
   *
   * So: a plan exists only when it can be bought. With no Stripe keys this is a
   * single-tier install — every Pro feature is simply on, in `singleTier` mode,
   * and nothing in the interface talks about upgrading.
   *
   * Set AFK_ALLOW_DEMO=1 to restore the always-available upgrade for a real
   * demo box. It is opt-in and it is loud in the log, because it hands out Pro.
   */
  billing: {
    enabled: Boolean(env.STRIPE_SECRET_KEY?.trim() && env.STRIPE_PRICE_PRO_MONTHLY?.trim()),
    allowDemo: ['1', 'true', 'yes', 'on'].includes((env.AFK_ALLOW_DEMO ?? '').toLowerCase())
  },

  discordAlertWebhook: env.DISCORD_ALERT_WEBHOOK?.trim() || null,

  engine: {
    /**
     * Every bot runs in its own worker thread by default: a protocol crash in
     * one server's session can never take down the API or other players' bots.
     * Set BOT_ISOLATION=false to run in-process (useful when debugging).
     */
    isolateWorkers: bool(env.BOT_ISOLATION, true),
    memoryLimitMb: Number(env.BOT_MEMORY_LIMIT_MB ?? 160),
    maxLocalBots: Number(env.MAX_LOCAL_BOTS ?? 25)
  },

  quota: {
    /** Free cloud bots: minutes of uptime per rolling day. */
    freeCloudMinutesPerDay: Number(env.FREE_CLOUD_MINUTES_PER_DAY ?? 360),
    freeCloudBotSlots: Number(env.FREE_CLOUD_BOT_SLOTS ?? 1),
    proCloudBotSlots: Number(env.PRO_CLOUD_BOT_SLOTS ?? 25)
  }
} as const;

export type AppConfig = typeof config;

/** Derive a stable 32-byte key for encrypting stored server passwords. */
export const encryptionKey: Buffer = crypto
  .createHash('sha256')
  .update(env.ENCRYPTION_KEY ?? config.jwtSecret)
  .digest();

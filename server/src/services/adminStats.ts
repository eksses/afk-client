import type { Database } from '../db/index.js';
import type { BotManager } from '../engine/BotManager.js';
import { todayKey } from './quota.js';

/**
 * Numbers the admin overview needs, in one place.
 *
 * Everything here is a cheap aggregate on the same driver as the rest of the
 * store, so the dashboard is one round trip rather than a dozen.
 */

export interface AdminOverview {
  users: { total: number; admins: number; pro: number; paused: number; newToday: number; newThisWeek: number };
  bots: { total: number; running: number; online: number; cloud: number; local: number };
  plugins: { installed: number; bindings: number };
  usage: { cloudMinutesToday: number };
  runtime: {
    uptimeSeconds: number;
    memoryMb: number;
    node: string;
    platform: string;
    mode: string;
    isolation: string;
  };
  email: { configured: boolean; fromEmail: string | null };
  ads: { enabled: boolean; units: number };
  security: { usingDefaultAdminPassword: boolean };
}

interface CountRow {
  count: number | string;
}

export async function buildOverview(db: Database, manager: BotManager, startTime: number): Promise<AdminOverview> {
  const driver = db.driver;

  const count = async (sql: string, params: unknown[] = []): Promise<number> => {
    const row = await driver.get<CountRow>(sql, params);
    return Number(row?.count ?? 0);
  };

  const now = new Date();
  const today = todayKey(now);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();

  const [
    totalUsers,
    admins,
    proUsers,
    pausedUsers,
    newToday,
    newThisWeek,
    totalBots,
    cloudBots,
    pluginCount,
    pluginBindings,
    minutesToday
  ] = await Promise.all([
    count('SELECT COUNT(*) as count FROM users'),
    count('SELECT COUNT(*) as count FROM users WHERE is_admin = 1'),
    count("SELECT COUNT(*) as count FROM users WHERE plan = 'pro'"),
    count('SELECT COUNT(*) as count FROM users WHERE is_active = 0'),
    count('SELECT COUNT(*) as count FROM users WHERE created_at >= ?', [`${today}T00:00:00.000Z`]),
    count('SELECT COUNT(*) as count FROM users WHERE created_at >= ?', [weekAgo]),
    count('SELECT COUNT(*) as count FROM mc_bots'),
    count("SELECT COUNT(*) as count FROM mc_bots WHERE run_mode = 'cloud'"),
    count('SELECT COUNT(*) as count FROM plugins').catch(() => 0),
    count('SELECT COUNT(*) as count FROM bot_plugins').catch(() => 0),
    count("SELECT COALESCE(SUM(minutes), 0) as count FROM usage_daily WHERE day = ? AND mode = 'cloud'", [today]).catch(() => 0)
  ]);

  const live = manager.lastKnownBots();
  const online = live.filter((bot) => manager.getLive(bot.id)?.status === 'online').length;

  const settings: Record<string, string> =
    (await db.store.admin?.settings.all().catch(() => ({}))) ?? ({} as Record<string, string>);
  const adUnits = settings['ads.units'];

  const { publicSmtp, readSmtp } = await import('./mailer.js');
  const smtp = await readSmtp(db).catch(() => null);
  const smtpPublic = smtp ? publicSmtp(smtp) : null;

  return {
    users: { total: totalUsers, admins, pro: proUsers, paused: pausedUsers, newToday, newThisWeek },
    bots: {
      total: totalBots,
      running: manager.runningCount(),
      online,
      cloud: cloudBots,
      local: totalBots - cloudBots
    },
    plugins: { installed: pluginCount, bindings: pluginBindings },
    usage: { cloudMinutesToday: minutesToday },
    runtime: {
      uptimeSeconds: Math.round((Date.now() - startTime) / 1000),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      mode: db.store.info.mode,
      isolation: (await import('../config.js')).config.engine.isolateWorkers ? 'worker threads' : 'in-process'
    },
    email: {
      configured: Boolean(smtpPublic?.enabled && smtpPublic?.host && smtpPublic?.fromEmail),
      fromEmail: smtpPublic?.fromEmail || null
    },
    ads: {
      enabled: settings['ads.enabled'] === '1',
      units: adUnits ? Object.keys(safeParse(adUnits)).length : 0
    },
    security: { usingDefaultAdminPassword: settings['admin.defaultCredentials'] === '1' }
  };
}

function safeParse(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

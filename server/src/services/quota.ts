import { config } from '../config.js';
import { entitlements } from './entitlements.js';
import type { IDataStore } from '../db/repositories.js';
import type { BotRecord, Plan, QuotaSnapshot } from '../types.js';

export function todayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function minutesRemainingToday(): number {
  const now = new Date();
  const end = new Date(now);
  end.setUTCHours(24, 0, 0, 0);
  return Math.max(0, Math.round((end.getTime() - now.getTime()) / 60_000));
}

/**
 * Free tier: unlimited local bots, one cloud slot with a daily runtime budget.
 * Pro: no limits.
 */
export async function quotaFor(
  store: IDataStore,
  userId: string,
  plan: Plan,
  siteLimits: { freeCloudBotSlots?: number; freeCloudMinutesPerDay?: number } = {}
): Promise<QuotaSnapshot> {
  // One place decides whether the free-tier numbers apply at all. On a
  // single-tier install they do not: there is no upgrade to sell, so there is
  // nothing to hold back.
  const effective = entitlements().limits({
    freeCloudBotSlots: siteLimits.freeCloudBotSlots ?? config.quota.freeCloudBotSlots,
    freeCloudMinutesPerDay: siteLimits.freeCloudMinutesPerDay ?? config.quota.freeCloudMinutesPerDay,
    maxLocalBots: config.engine.maxLocalBots
  });
  const freeSlots = effective.freeCloudBotSlots;
  const freeMinutes = effective.freeCloudMinutesPerDay;
  const day = todayKey();
  const [cloudBotsUsed, minutesUsedToday] = await Promise.all([
    store.bots.countByMode(userId, 'cloud'),
    store.usage.minutesOnDay(userId, 'cloud', day)
  ]);

  const unlimited = entitlements().isPro(plan);
  return {
    mode: config.dbModeRequested,
    cloudBotSlots: unlimited ? config.quota.proCloudBotSlots : freeSlots,
    cloudBotsUsed,
    minutesUsedToday,
    minutesLimit: unlimited ? null : freeMinutes,
    unlimited,
    resetsAt: new Date(new Date().setUTCHours(24, 0, 0, 0)).toISOString()
  };
}

export interface PlanCheck {
  allowed: boolean;
  message?: string;
}

export async function checkCanStartBot(
  store: IDataStore,
  user: { id: string; plan: Plan },
  record: BotRecord,
  limits: { freeCloudBotSlots?: number; freeCloudMinutesPerDay?: number } = {}
): Promise<PlanCheck> {
  // Pro, or an installation with nothing to sell: both mean no ceiling.
  if (entitlements().isPro(user.plan)) return { allowed: true };

  const snapshot = await quotaFor(store, user.id, user.plan, limits);

  if (record.runMode === 'cloud') {
    if (snapshot.cloudBotsUsed > snapshot.cloudBotSlots) {
      return {
        allowed: false,
        message: `Free accounts include ${snapshot.cloudBotSlots} 24/7 cloud bot. Upgrade to Pro, or switch this bot to "Run on my PC".`
      };
    }
    if (snapshot.minutesLimit !== null && snapshot.minutesUsedToday >= snapshot.minutesLimit) {
      const hours = Math.max(1, Math.round((limits.freeCloudMinutesPerDay ?? config.quota.freeCloudMinutesPerDay) / 60));
      return {
        allowed: false,
        message: `Today's ${hours} hour${hours === 1 ? '' : 's'} of cloud time are used up. Cloud bots restart at midnight UTC, or upgrade to Pro for unlimited time.`
      };
    }
  }

  return { allowed: true };
}

import { getServices } from '../http/context.js';
import { todayKey } from './quota.js';

/**
 * Adds one minute of cloud runtime per live cloud bot, once a minute, so the
 * free-tier quota survives server restarts. Local bots are never metered.
 */
export function startUsageMeter(): () => void {
  let lastTick = Date.now();

  const timer = setInterval(async () => {
    const elapsedMs = Date.now() - lastTick;
    lastTick = Date.now();
    const minutes = Math.round(elapsedMs / 60_000);
    if (minutes < 1) return;

    const { db, manager } = getServices();
    const day = todayKey();
    const candidates = [...manager.lastKnownBots()].filter((bot) => bot.runMode === 'cloud');

    for (const bot of candidates) {
      const live = manager.getLive(bot.id);
      if (!live || live.status !== 'online') continue;
      try {
        await db.store.usage.add(bot.userId, bot.id, 'cloud', minutes, day);
      } catch (error) {
        console.warn('[usage] could not record cloud minutes:', (error as Error).message);
      }
    }
  }, 60_000);

  return () => clearInterval(timer);
}

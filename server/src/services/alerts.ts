import { config } from '../config.js';
import type { Database } from '../db/index.js';
import type { BotRecord } from '../types.js';

const lastSent = new Map<string, number>();
const THROTTLE_MS = 5 * 60_000;

/**
 * Pro feature: a quiet Discord message when a bot gets kicked or needs attention.
 *
 * Destination order:
 *   1. the user's own webhook saved in Settings (`alerts.discordWebhook`)
 *   2. the server-wide fallback in DISCORD_ALERT_WEBHOOK
 *
 * Free accounts get nothing, and repeated kicks are throttled so a server that
 * restarts constantly cannot flood anyone's channel.
 */
export async function notifyKick(db: Database, bot: BotRecord, message: string): Promise<void> {
  try {
    const user = await db.store.users.findById(bot.userId);
    if (!user || user.plan !== 'pro') return;

    const own = await db.store.settings.get(bot.userId, 'alerts.discordWebhook');
    const webhook = (own || config.discordAlertWebhook || '').trim();
    if (!webhook || !/^https:\/\/discord(app)?\.com\/api\/webhooks\//.test(webhook)) return;

    const last = lastSent.get(bot.id) ?? 0;
    if (Date.now() - last < THROTTLE_MS) return;
    lastSent.set(bot.id, Date.now());

    const body = {
      username: 'AFK Studio',
      content: `**${bot.name}** needs attention on ${bot.host}`,
      embeds: [
        {
          description: message,
          color: 0xd97706,
          fields: [
            { name: 'Edition', value: bot.edition === 'java' ? 'Java' : 'Bedrock', inline: true },
            { name: 'Mode', value: bot.runMode === 'cloud' ? '24/7 cloud' : 'On PC', inline: true }
          ],
          timestamp: new Date().toISOString()
        }
      ]
    };

    await fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (error) {
    console.warn('[alerts] could not send Discord alert:', (error as Error).message);
  }
}

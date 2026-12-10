import { randomUUID } from 'node:crypto';
import type { ChatLine } from '../../types.js';
import { friendlyKickReason, friendlyNetworkError, stripColors } from '../../lib/friendly.js';
import { AfkLoop, type AfkActor } from './afkLoop.js';
import { AuthWatcher } from './authWatcher.js';
import type { BotEngine, EngineConfig, EngineEvents, PluginAction } from './types.js';

/** Prismarine chat JSON is not typed by mineflayer, so only walk what we need. */
interface ChatComponent {
  text?: string;
  translate?: string;
  with?: unknown[];
  extra?: ChatComponent[];
}

function flattenComponent(component: unknown): string {
  if (typeof component === 'string') return component;
  if (!component || typeof component !== 'object') return '';
  const node = component as ChatComponent;
  let out = node.text ?? '';
  if (node.with) out += node.with.map(flattenComponent).join('');
  if (node.extra) out += node.extra.map(flattenComponent).join('');
  return out;
}

/**
 * Mineflayer-backed Java Edition engine.
 *
 * Handles offline and Microsoft accounts, automatic version detection,
 * AuthMe login/register prompts, the join-command queue, anti-AFK movement
 * and the live chat feed. Nothing here throws past `start()`: failures are
 * reported as friendly statuses so the UI can explain them.
 */
export class JavaEngine implements BotEngine {
  readonly kind = 'java' as const;
  private bot: import('mineflayer').Bot | null = null;
  private loop: AfkLoop | null = null;
  private auth: AuthWatcher;
  private stopped = false;
  private joinTimer: NodeJS.Timeout | null = null;
  private vitalsTimer: NodeJS.Timeout | null = null;
  private walkTimer: NodeJS.Timeout | null = null;

  constructor(private readonly config: EngineConfig, private readonly events: EngineEvents) {
    this.auth = new AuthWatcher({
      password: config.password,
      enabled: config.autoAuth && config.authType === 'offline',
      sendChat: (text) => this.bot?.chat(text),
      log: (note) => this.events.onLog(note)
    });
  }

  isOnline(): boolean {
    return Boolean(this.bot?.player);
  }

  /**
   * Plugins can move the bot only through this narrow action set.
   * They never receive the Mineflayer `bot` object.
   */
  applyPluginAction(action: PluginAction): void {
    const bot = this.bot;
    if (!bot || !bot.player) return;
    try {
      switch (action.kind) {
        case 'jump':
          bot.setControlState('jump', true);
          setTimeout(() => bot.setControlState('jump', false), 250);
          break;
        case 'look':
          void bot
            .look((Number(action.yaw) || 0) * (Math.PI / 180), (Number(action.pitch) || 0) * (Math.PI / 180), true)
            .catch(() => {});
          break;
        case 'walk': {
          const direction = ['forward', 'back', 'left', 'right'].includes(action.direction)
            ? action.direction
            : 'forward';
          bot.setControlState(direction, true);
          if (this.walkTimer) clearTimeout(this.walkTimer);
          // Bounded: a plugin cannot leave the bot walking forever.
          this.walkTimer = setTimeout(() => {
            bot.setControlState('forward', false);
            bot.setControlState('back', false);
            bot.setControlState('left', false);
            bot.setControlState('right', false);
          }, 1_000);
          break;
        }
      }
    } catch {
      /* the bot went away between the check and the action */
    }
  }

  pluginSnapshot(): Record<string, unknown> {
    const bot = this.bot;
    return {
      username: this.config.username,
      online: Boolean(bot?.player),
      health: bot?.health ?? null,
      food: bot?.food ?? null,
      position: bot?.entity
        ? {
            x: Math.floor(bot.entity.position.x),
            y: Math.floor(bot.entity.position.y),
            z: Math.floor(bot.entity.position.z)
          }
        : null,
      playersOnline: bot ? Object.keys(bot.players ?? {}).length : 0
    };
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.events.onStatus('connecting', 'Opening a connection to the server');

    const mineflayer = await this.loadMineflayer();
    const options: Record<string, unknown> = {
      host: this.config.host,
      port: this.config.port,
      username: this.config.username,
      auth: this.config.authType === 'microsoft' ? 'microsoft' : 'offline',
      hideErrors: true,
      // Keep the connection alive through server lag spikes.
      checkTimeoutInterval: 90_000
    };
    if (this.config.version) options.version = this.config.version;
    if (this.config.proxyUrl) {
      const proxy = parseProxy(this.config.proxyUrl);
      if (proxy) options.socksProxy = proxy;
      else this.events.onLog('Proxy address was not readable, connecting directly');
    }

    const bot = mineflayer.createBot(options);
    this.bot = bot;
    this.wireEvents(bot);
  }

  private loadMineflayer() {
    return import('mineflayer').then((mod) => (mod as unknown as { default: { createBot(o: object): import('mineflayer').Bot } }).default);
  }

  private wireEvents(bot: import('mineflayer').Bot): void {
    const hostname = this.config.host;

    bot.on('login', () => {
      this.events.onStatus('online', 'Spawned in and ready');
      this.events.onSession('joined', `Joined ${hostname}`);
      this.events.onLog(`Logged in as ${this.config.username}`);

      if (this.config.joinCommand) {
        // Let the lobby finish loading before running /server survival style commands.
        const waitMs = Math.max(1_000, Number(process.env.JOIN_COMMAND_DELAY_MS ?? 3_000));
        this.joinTimer = setTimeout(() => {
          if (this.stopped) return;
          bot.chat(this.config.joinCommand as string);
          this.events.onLog(`Queued join command: ${this.config.joinCommand}`);
        }, waitMs);
      }

      const actor: AfkActor = {
        look: (yaw, pitch) => bot.look(yaw * (Math.PI / 180), pitch * (Math.PI / 180), true).catch(() => {}),
        jump: () => {
          bot.setControlState('jump', true);
          setTimeout(() => bot.setControlState('jump', false), 250);
        },
        setSneak: (value) => bot.setControlState('sneak', value),
        walk: (direction) => bot.setControlState(direction, true),
        stopWalking: () => {
          bot.setControlState('forward', false);
          bot.setControlState('back', false);
          bot.setControlState('left', false);
          bot.setControlState('right', false);
        },
        swing: () => bot.swingArm('right'),
        yaw: () => bot.entity?.yaw ?? 0
      };

      this.loop = new AfkLoop(actor, this.config.afkPreset, (note) => this.events.onLog(note));
      this.loop.start();
      this.events.onLog(`Anti-AFK preset: ${this.loop.describe()}`);

      this.vitalsTimer = setInterval(() => {
        if (!bot.entity) return;
        const food = bot.food ?? null;
        this.events.onVitals({
          health: Math.round(bot.health ?? 0),
          food,
          position: {
            x: Math.floor(bot.entity.position.x),
            y: Math.floor(bot.entity.position.y),
            z: Math.floor(bot.entity.position.z)
          },
          playersOnline: Object.keys(bot.players ?? {}).length
        });

        if (this.config.autoEat && food !== null && food <= 14) {
          this.tryEat(bot);
        }
      }, 5_000);
    });

    bot.on('messagestr', (message: string) => {
      this.auth.handleMessage(message);
      this.pushChat('system', '', message);
    });

    bot.on('chat', (username: string, message: string) => {
      if (username === this.config.username) return;
      this.pushChat('chat', username, message);
      this.events.onPluginEvent?.('chat', { sender: username, message, kind: 'chat' });
    });

    bot.on('entityHurt', (entity: { type?: string; username?: string; id?: number }) => {
      if (!bot.entity) return;
      const isSelf = entity.id === bot.entity.id;
      this.events.onPluginEvent?.('entityHurt', {
        self: isSelf,
        type: entity.type ?? (entity.username ? 'player' : 'unknown'),
        player: entity.username ?? null
      });
    });

    bot.on('death', () => {
      this.events.onPluginEvent?.('death', { position: this.pluginSnapshot().position });
    });

    bot.on('spawn', () => {
      this.events.onPluginEvent?.('spawn', { position: this.pluginSnapshot().position });
    });

    bot.on('whisper', (username: string, message: string) => {
      this.pushChat('chat', `${username} → you`, message);
    });

    bot.on('health', () => {
      if (!bot.entity) return;
      this.events.onPluginEvent?.('health', {
        health: Math.round(bot.health ?? 0),
        food: bot.food ?? null
      });
      this.events.onVitals({
        health: Math.round(bot.health ?? 0),
        food: bot.food ?? null,
        position: {
          x: Math.floor(bot.entity.position.x),
          y: Math.floor(bot.entity.position.y),
          z: Math.floor(bot.entity.position.z)
        },
        playersOnline: Object.keys(bot.players ?? {}).length
      });
    });

    bot.on('kicked', (reason: unknown) => {
      const text = flattenComponent(reason);
      const friendly = friendlyKickReason(stripColors(text));
      this.events.onSession('kicked', friendly);
      this.events.onLog(`Kick reason: ${stripColors(text)}`);
      this.cleanup();
      this.events.onStatus('reconnecting', friendly);
    });

    bot.on('error', (error: Error) => {
      const friendly = friendlyNetworkError(error);
      this.events.onLog(`Connection error: ${error.message}`);
      this.events.onSession('error', friendly);
      this.events.onStatus('reconnecting', friendly);
    });

    bot.on('end', (reason: string) => {
      if (this.stopped) return;
      this.cleanup();
      const friendly = /kick/i.test(reason)
        ? 'The server closed the session. Reconnecting shortly.'
        : 'The connection ended. Reconnecting shortly.';
      this.events.onStatus('reconnecting', friendly);
      this.events.onGameOver(friendly, this.config.autoReconnect);
    });

    // AuthMe servers occasionally accept the plain password in chat.
    setTimeout(() => {
      if (!this.stopped && bot.player) this.auth.sendPlainPassword();
    }, 4_000);
  }

  private tryEat(bot: import('mineflayer').Bot): void {
    const foods = bot.inventory?.items().filter((item) => {
      const name = item.name ?? '';
      const edible = /bread|apple|cooked|steak|porkchop|potato|carrot|melon|stew|soup|beef|chicken|mutton|rabbit|fish|cod|salmon|baked/i.test(name);
      return edible && !/rotten|poison|spider|puffer/i.test(name);
    });
    const food = foods?.[0];
    if (!food) return;
    bot
      .equip(food, 'hand')
      .then(() => bot.consume())
      .then(() => this.events.onLog(`Ate ${food.name} to keep hunger up`))
      .catch(() => {});
  }

  private pushChat(kind: ChatLine['kind'], sender: string, message: string): void {
    const text = stripColors(message).trim();
    if (!text) return;
    this.events.onChat({
      id: randomUUID(),
      botId: this.config.botId,
      kind,
      sender: sender || 'Server',
      message: text,
      createdAt: new Date().toISOString()
    });
  }

  sendChat(text: string): void {
    if (!this.bot || !this.bot.player) {
      this.events.onLog('Chat dropped: the bot is not in game yet');
      return;
    }
    const trimmed = text.startsWith('/') ? text : text;
    if (trimmed.trim()) this.bot.chat(trimmed);
  }

  setAfkPreset(preset: EngineConfig['afkPreset']): void {
    this.loop?.setPreset(preset);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.walkTimer) clearTimeout(this.walkTimer);
    this.walkTimer = null;
    this.cleanup();
    try {
      this.bot?.quit('AFK Studio disconnected this bot');
    } catch {
      /* already gone */
    }
    this.bot = null;
    this.events.onStatus('offline', 'Stopped by you');
    this.events.onSession('left', 'Left the server');
  }

  private cleanup(): void {
    if (this.joinTimer) clearTimeout(this.joinTimer);
    if (this.vitalsTimer) clearInterval(this.vitalsTimer);
    this.joinTimer = null;
    this.vitalsTimer = null;
    this.loop?.stop();
    this.loop = null;
  }
}

function parseProxy(url: string): { host: string; port: number; username?: string; password?: string } | null {
  try {
    const parsed = new URL(url.includes('://') ? url : `socks5://${url}`);
    const port = parsed.port ? Number(parsed.port) : 1080;
    if (!parsed.hostname || !Number.isFinite(port)) return null;
    return {
      host: parsed.hostname,
      port,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined
    };
  } catch {
    return null;
  }
}

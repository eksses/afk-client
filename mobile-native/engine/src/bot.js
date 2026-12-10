import { EventEmitter } from 'node:events';
import { AfkLoop } from './afkLoop.js';
import { AuthWatcher } from './authWatcher.js';
import { friendlyKickReason, friendlyNetworkError, stripColors } from './friendly.js';

/**
 * Mineflayer emits `kicked` with the text "socketClosed" when the TCP socket
 * drops. That is a network event, not a punishment from the server, and the
 * status line should not accuse the player of being kicked.
 */
export function isDroppedSocket(text) {
  return /^(socketClosed|socket closed|server closed|connection closed)$/i.test(String(text ?? '').trim());
}

/**
 * One live Minecraft session, owned by this phone.
 *
 * Design rules, because this runs in a background service on a device that has
 * a battery:
 *  - one bot per runner, no worker threads (Android already isolates the
 *    process, and a thread costs more than it saves at this size);
 *  - reconnect with 5s, 10s, 20s … 60s backoff and jitter, stopping after ten
 *    attempts unless "keep trying" is on;
 *  - every failure becomes a sentence, never a stack trace. The raw line goes
 *    to the log only.
 *
 * Emits: status, chat, vitals, log, session.
 */
export class BotRunner extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.bot = null;
    /** Set when the engine could not load at all; the service restarts. */
    this.fatal = null;
    this.loop = null;
    this.auth = null;
    this.status = 'offline';
    this.detail = null;
    this.attempt = 0;
    this.stopped = true;
    this.reconnectTimer = null;
    this.vitalsTimer = null;
    this.joinTimer = null;
    this.sessionStartedAt = null;
    this.vitals = { health: null, food: null, position: null, playersOnline: 0 };
  }

  get id() {
    return this.options.id;
  }

  snapshot() {
    return {
      id: this.options.id,
      status: this.status,
      detail: this.detail,
      reconnects: this.attempt,
      vitals: this.vitals,
      sessionStartedAt: this.sessionStartedAt
    };
  }

  setStatus(status, detail = null) {
    this.status = status;
    this.detail = detail;
    this.emit('status', this.snapshot());
  }

  log(line) {
    this.emit('log', { id: this.options.id, line: String(line), at: new Date().toISOString() });
  }

  pushChat(kind, username, message) {
    this.emit('chat', {
      id: this.options.id,
      kind,
      username,
      message,
      at: new Date().toISOString()
    });
  }

  /** Starts, or restarts from scratch if already running. */
  async start() {
    this.stopped = false;
    this.attempt = 0;
    await this.connect();
  }

  async connect() {
    if (this.stopped) return;
    this.cleanupConnection();
    this.attempt += 1;
    this.setStatus(this.attempt > 1 ? 'reconnecting' : 'connecting', 'Opening a connection');
    this.log(`Connecting to ${this.options.address} as ${this.options.username} (attempt ${this.attempt})`);

    let mineflayer;
    try {
      // Imported lazily so a failed load is reported as a status, not a crash
      // that takes the whole service down.
      mineflayer = await import('mineflayer');
    } catch (error) {
      // A server on a Minecraft version this build does not carry data for is
      // the one "engine failure" a user can actually act on, so name it.
      const missing = /minecraft-data\/data\/(?:pc|bedrock)\/([^/]+)\//.exec(String(error.message));
      this.setStatus(
        'needs_attention',
        missing
          ? `This app does not include Minecraft ${missing[1]} yet. Update the app to join this server.`
          : 'The bot engine could not start on this phone.'
      );
      this.log(`Engine load failed: ${error.message}`);
      // Let the caller (the service, or a test) know the process may now be
      // held open by whatever partly loaded.
      this.emit('fatal', error);
      return;
    }

    const createBot = mineflayer.default?.createBot ?? mineflayer.createBot;
    const { host, port } = this.options;

    const settings = {
      host,
      port,
      username: this.options.username,
      auth: 'offline',
      hideErrors: true,
      checkTimeoutInterval: 90_000,
      // One connection attempt at a time; reconnecting is this class's job so
      // the backoff stays visible in the UI.
      reconnectCount: 0
    };
    if (this.options.version) settings.version = this.options.version;

    let bot;
    try {
      bot = createBot(settings);
    } catch (error) {
      this.log(`Could not create the session: ${error.message}`);
      this.scheduleReconnect(friendlyNetworkError(error));
      return;
    }
    this.bot = bot;
    this.wire(bot);
  }

  wire(bot) {
    bot.on('login', () => {
      this.attempt = 0;
      this.sessionStartedAt = new Date().toISOString();
      this.setStatus('online', 'Spawned in and holding the spot');
      this.emit('session', { id: this.options.id, kind: 'joined', message: `Joined ${this.options.address}` });
      this.log(`Logged in as ${this.options.username}`);

      this.auth = new AuthWatcher({
        password: this.options.password || null,
        enabled: Boolean(this.options.autoAuth && this.options.password),
        sendChat: (text) => bot.chat(text),
        log: (note) => this.log(note)
      });

      const actor = {
        look: (yaw, pitch) => bot.look(yaw, pitch, true).catch(() => {}),
        jump: () => {
          bot.setControlState('jump', true);
          setTimeout(() => {
            try {
              bot.setControlState('jump', false);
            } catch {
              /* closed */
            }
          }, 250);
        },
        setSneak: (value) => bot.setControlState('sneak', value),
        walk: (direction) => bot.setControlState(direction, true),
        stopWalking: () => {
          for (const direction of ['forward', 'back', 'left', 'right']) bot.setControlState(direction, false);
        },
        swing: () => bot.swingArm('right'),
        yaw: () => bot.entity?.yaw ?? 0
      };

      this.loop = new AfkLoop(actor, this.options.preset ?? 'gentle', (note) => this.log(note));
      this.loop.start();

      if (this.options.joinCommand) {
        this.joinTimer = setTimeout(() => {
          if (!this.bot?.player) return;
          try {
            bot.chat(this.options.joinCommand);
            this.log(`Sent: ${this.options.joinCommand}`);
          } catch {
            /* closed */
          }
        }, 3_000);
      }

      this.vitalsTimer = setInterval(() => this.refreshVitals(), 5_000);
    });

    bot.on('messagestr', (message) => {
      this.auth?.handleMessage(message);
      this.pushChat('system', '', message);
    });

    bot.on('chat', (username, message) => {
      if (username === this.options.username) return;
      this.pushChat('chat', username, message);
    });

    bot.on('health', () => this.refreshVitals());

    bot.on('kicked', (reason) => {
      const text = stripColors(
        typeof reason === 'string' ? reason : JSON.stringify(reason ?? '')
      );
      const friendly = friendlyKickReason(text);
      this.emit('session', { id: this.options.id, kind: 'kicked', message: friendly });
      this.log(`Kick reason: ${text || 'unknown'}`);
      this.cleanupConnection();
      // The library reports a dropped socket as a "kick". It is not one.
      if (isDroppedSocket(text)) {
        this.scheduleReconnect('The connection closed unexpectedly.');
        return;
      }
      // Whitelist and ban will not fix themselves: say so instead of looping.
      if (/whitelist|banned|premium|online mode/i.test(text)) {
        this.setStatus('needs_attention', friendly);
        return;
      }
      this.scheduleReconnect(friendly);
    });

    bot.on('end', (reason) => {
      if (this.stopped) return;
      this.log(`Session ended: ${reason || 'server closed the connection'}`);
      this.cleanupConnection();
      if (this.status === 'needs_attention') return;
      if (isDroppedSocket(String(reason ?? ''))) {
        this.scheduleReconnect('The connection closed unexpectedly.');
        return;
      }
      this.scheduleReconnect(friendlyKickReason(String(reason ?? '')));
    });

    bot.on('error', (error) => {
      const friendly = friendlyNetworkError(error);
      this.log(`Error: ${error?.message ?? error}`);
      // `error` is often followed by `end`; do not schedule twice.
      if (this.status !== 'reconnecting') this.setStatus('reconnecting', friendly);
    });
  }

  refreshVitals() {
    const bot = this.bot;
    if (!bot?.entity) return;
    this.vitals = {
      health: bot.health === undefined ? null : Math.round(bot.health),
      food: bot.food === undefined ? null : bot.food,
      position: {
        x: Math.floor(bot.entity.position.x),
        y: Math.floor(bot.entity.position.y),
        z: Math.floor(bot.entity.position.z)
      },
      playersOnline: Object.keys(bot.players ?? {}).length
    };
    this.emit('vitals', { id: this.options.id, ...this.vitals });

    // Eat before hunger blocks sprinting; cheap and it keeps the bot alive.
    if (this.options.autoEat && this.vitals.food !== null && this.vitals.food <= 14) {
      this.eat();
    }
  }

  async eat() {
    const bot = this.bot;
    if (!bot) return;
    const food = bot.inventory?.items?.().find((item) => bot.registry?.foodsByName?.[item.name]);
    if (!food) return;
    try {
      await bot.equip(food, 'hand');
      await bot.consume();
      this.log('Ate something to stay alive');
    } catch {
      /* not edible, or ate during a lag spike */
    }
  }

  scheduleReconnect(reason) {
    if (this.stopped) return;
    if (this.attempt >= 10 && !this.options.keepTrying) {
      this.setStatus('needs_attention', 'Gave up after 10 attempts. Check the address, then start it again.');
      return;
    }
    // 5s, 10s, 20s, 40s, capped at 60s, with jitter.
    const base = Math.min(60_000, 5_000 * 2 ** Math.max(0, this.attempt - 1));
    const delay = Math.round(base * (0.85 + Math.random() * 0.3));
    const seconds = Math.round(delay / 1000);
    this.setStatus('reconnecting', `${reason} Waiting ${seconds}s before trying again.`);
    this.log(`Retrying in ${seconds}s`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  sendChat(text) {
    this.bot?.chat(text);
  }

  setPreset(preset) {
    this.options.preset = preset;
    this.loop?.setPreset(preset);
  }

  /**
   * Releases everything the protocol stack holds. `quit()` alone can leave a
   * socket open, which on a phone means the foreground service never stops.
   */
  forceClose() {
    const bot = this.bot;
    const socket = bot?._client?.socket;
    try {
      socket?.destroy?.();
    } catch {
      /* ignore */
    }
    this.cleanupConnection();
  }

  async stop() {
    const wasRunning = this.status !== 'offline';
    this.stopped = true;
    this.cleanupConnection();
    this.sessionStartedAt = null;
    this.attempt = 0;
    if (wasRunning) this.setStatus('offline', null);
  }

  cleanupConnection() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.vitalsTimer) clearInterval(this.vitalsTimer);
    if (this.joinTimer) clearTimeout(this.joinTimer);
    this.reconnectTimer = null;
    this.vitalsTimer = null;
    this.joinTimer = null;
    this.loop?.stop();
    this.loop = null;
    const bot = this.bot;
    this.bot = null;
    try {
      // `quit()` sends a clean disconnect and closes the socket. Without the
      // forced close, a half-open socket keeps the process (and the phone's
      // service) awake forever.
      bot?.quit?.();
      bot?._client?.end?.();
      bot?._client?.socket?.destroy?.();
    } catch {
      /* already gone */
    }
    // A protocol library can leave listeners behind; drop them so a long
    // session on a phone does not grow. The no-op error listener must stay:
    // `quit()` closes the socket, and a socket that errors with nobody
    // listening would take the whole service down.
    try {
      bot?.removeAllListeners?.();
      bot?.on?.('error', () => {});
    } catch {
      /* ignore */
    }
  }
}

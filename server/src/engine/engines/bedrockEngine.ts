import { randomUUID } from 'node:crypto';
import type { ChatLine } from '../../types.js';
import { friendlyKickReason, friendlyNetworkError, stripColors } from '../../lib/friendly.js';
import { AfkLoop, type AfkActor } from './afkLoop.js';
import { AuthWatcher } from './authWatcher.js';
import type { BotEngine, EngineConfig, EngineEvents, PluginAction } from './types.js';

/** The slice of bedrock-protocol's client we rely on. */
interface BedrockClient {
  on(event: string, handler: (...args: never[]) => void): void;
  close(): void;
  queue?(name: string, params: unknown): void;
  write?(name: string, params: unknown): void;
}

const VECTOR3 = 8;
const ENTITY_HEAD_YAW = 0x30;

/**
 * Bedrock / MCPE engine using `bedrock-protocol`.
 *
 * Supports offline mode and Xbox Live sign-in on the default port 19132, so
 * mobile, console and Geyser players can keep a character online too.
 * Movement packets are hand-built because the library only exposes raw queue.
 */
export class BedrockEngine implements BotEngine {
  readonly kind = 'bedrock' as const;
  private client: BedrockClient | null = null;
  private loop: AfkLoop | null = null;
  private auth: AuthWatcher;
  private stopped = false;
  private joinTimer: NodeJS.Timeout | null = null;
  private yaw = 0;
  private pitch = 0;

  constructor(private readonly config: EngineConfig, private readonly events: EngineEvents) {
    this.auth = new AuthWatcher({
      password: config.password,
      enabled: config.autoAuth && config.authType !== 'microsoft',
      sendChat: (text) => this.sendChat(text),
      log: (note) => this.events.onLog(note)
    });
  }

  isOnline(): boolean {
    return Boolean(this.client) && !this.stopped;
  }

  applyPluginAction(action: PluginAction): void {
    if (this.stopped) return;
    try {
      if (action.kind === 'jump') this.sendMovement(0x20);
      else if (action.kind === 'look') {
        this.yaw = ((Number(action.yaw) || 0) * Math.PI) / 180;
        this.pitch = ((Number(action.pitch) || 0) * Math.PI) / 180;
        this.sendLook();
      } else if (action.kind === 'walk') {
        this.sendMovement(0x08);
        setTimeout(() => this.sendMovement(0), 1_000);
      }
    } catch {
      /* connection closed */
    }
  }

  pluginSnapshot(): Record<string, unknown> {
    return { username: this.config.username, online: this.isOnline(), health: null, food: null, position: null, playersOnline: 0 };
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.events.onStatus('connecting', 'Opening a Bedrock connection');

    let createClient: (options: object) => BedrockClient;
    try {
      // Loaded through a variable so TypeScript does not require the module:
      // Bedrock support is optional and may be absent on a host that could not
      // build its native dependency.
      const specifier = 'bedrock-protocol';
      const mod = (await import(specifier)) as unknown as {
        createClient: (options: object) => BedrockClient;
      };
      createClient = mod.createClient;
    } catch (error) {
      this.events.onLog(`Bedrock engine could not load: ${(error as Error).message}`);
      this.events.onStatus(
        'needs_attention',
        'Bedrock support is not installed on this server. Run "npm rebuild raknet-native" or use Java Edition.'
      );
      return;
    }

    const options: Record<string, unknown> = {
      host: this.config.host,
      port: this.config.port,
      username: this.config.username,
      offline: this.config.authType !== 'xbox',
      connectTimeout: 15_000
    };
    if (this.config.version) options.version = this.config.version;

    try {
      const client = createClient(options);
      this.client = client;
      this.wireEvents(client);
    } catch (error) {
      const friendly = friendlyNetworkError(error);
      this.events.onLog(`Bedrock connect failed: ${(error as Error).message}`);
      this.events.onStatus('reconnecting', friendly);
      this.events.onGameOver(friendly, this.config.autoReconnect);
    }
  }

  private wireEvents(client: BedrockClient): void {
    const sendChat = (text: string) => this.queueChat(text);

    client.on('spawn' as never, (() => {
      this.events.onStatus('online', 'Spawned in and ready');
      this.events.onSession('joined', `Joined ${this.config.host}`);
      this.events.onLog('Bedrock client spawned');
      this.events.onPluginEvent?.('spawn', { position: null });

      if (this.config.joinCommand) {
        this.joinTimer = setTimeout(() => {
          if (this.stopped) return;
          sendChat(this.config.joinCommand as string);
        }, 3_000);
      }

      const actor: AfkActor = {
        look: (yaw, pitch) => {
          this.yaw = (yaw * Math.PI) / 180;
          this.pitch = (pitch * Math.PI) / 180;
          this.sendLook();
        },
        jump: () => this.sendMovement(0x20),
        setSneak: (value) => this.sendMovement(value ? 0x10 : 0),
        walk: () => this.sendMovement(0x08),
        stopWalking: () => this.sendMovement(0),
        swing: () => this.sendAnimation(),
        yaw: () => this.yaw
      };
      this.loop = new AfkLoop(actor, this.config.afkPreset, (note) => this.events.onLog(note));
      this.loop.start();

      // Bedrock has no simple health feed without full level parsing;
      // report presence and position so the console still feels live.
      setInterval(() => {
        if (this.stopped) return;
        this.events.onVitals({ health: null, food: null, position: null, playersOnline: 0 });
      }, 10_000);
    }) as never);

    client.on('text' as never, ((packet: { type?: string; source_name?: string; message?: string }) => {
      const message = stripColors(packet.message ?? '').trim();
      if (!message) return;
      this.auth.handleMessage(message);
      if (packet.type === 'chat') {
        this.events.onPluginEvent?.('chat', { sender: packet.source_name || 'Server', message, kind: 'chat' });
      }
      const kind: ChatLine['kind'] = packet.type === 'chat' ? 'chat' : 'system';
      this.events.onChat({
        id: randomUUID(),
        botId: this.config.botId,
        kind,
        sender: packet.source_name || 'Server',
        message,
        createdAt: new Date().toISOString()
      });
    }) as never);

    client.on('disconnect' as never, ((packet: { message?: string; reason?: number }) => {
      const friendly = friendlyKickReason(packet.message ?? 'Disconnected by the server');
      this.events.onSession('kicked', friendly);
      this.events.onLog(`Bedrock disconnect: ${packet.message ?? 'no message'}`);
      this.teardownLoop();
      this.events.onStatus('reconnecting', friendly);
      this.events.onGameOver(friendly, this.config.autoReconnect);
    }) as never);

    client.on('kick' as never, ((packet: { message?: string }) => {
      const friendly = friendlyKickReason(packet.message ?? 'Kicked by the server');
      this.events.onStatus('reconnecting', friendly);
      this.events.onGameOver(friendly, this.config.autoReconnect);
    }) as never);

    client.on('error' as never, ((error: Error) => {
      const friendly = friendlyNetworkError(error);
      this.events.onLog(`Bedrock error: ${error.message}`);
      this.events.onStatus('reconnecting', friendly);
      this.events.onGameOver(friendly, this.config.autoReconnect);
    }) as never);

    client.on('close' as never, (() => {
      if (this.stopped) return;
      this.teardownLoop();
      this.events.onStatus('reconnecting', 'The connection closed. Reconnecting shortly.');
      this.events.onGameOver('The connection closed.', this.config.autoReconnect);
    }) as never);
  }

  private queueChat(text: string): void {
    try {
      this.client?.queue?.('text', {
        type: 'chat',
        needs_translation: false,
        source_name: this.config.username,
        xuid: '',
        platform_chat_id: '',
        filtered_message: '',
        message: text
      });
    } catch (error) {
      this.events.onLog(`Could not send chat: ${(error as Error).message}`);
    }
  }

  private sendMovement(flags: number): void {
    try {
      this.client?.queue?.('player_auth_input', {
        pitch: this.pitch,
        yaw: this.yaw,
        position: { x: 0, y: 64, z: 0 },
        move_vector: { x: flags === 0x08 ? 1 : 0, z: 0 },
        head_yaw: this.yaw,
        input_data: {
          move_vector: { x: 0, z: 0 },
          jumping: Boolean(flags & 0x20),
          sneaking: Boolean(flags & 0x10)
        },
        input_mode: 'mouse',
        play_mode: 'screen',
        interaction_model: 'touch',
        tick: BigInt(Date.now()),
        delta: { x: 0, y: 0, z: 0 },
        analytics: { base: { is_flying: false } },
        transaction: { legacy: { legacy_request_id: 0 }, type: 'normal' },
        item_stack_request: { requests: [] },
        block_action: [],
        item_use: [],
        entity_type: ''
      });
    } catch {
      /* Bedrock version without player_auth_input - movement silently skipped */
    }
  }

  private sendLook(): void {
    try {
      this.client?.queue?.('move_player', {
        runtime_id: 0,
        position: { x: 0, y: 64, z: 0 },
        pitch: this.pitch,
        yaw: this.yaw,
        head_yaw: this.yaw,
        mode: 'normal',
        on_ground: true,
        ridden_runtime_id: 0,
        tick: BigInt(Date.now()),
        entity_type: 0,
        VECTOR3
      });
    } catch {
      /* ignore */
    }
  }

  private sendAnimation(): void {
    try {
      this.client?.queue?.('animate', { action_id: 'swing_arm', runtime_entity_id: 0 });
    } catch {
      /* ignore */
    }
  }

  sendChat(text: string): void {
    if (!text.trim()) return;
    this.queueChat(text);
  }

  setAfkPreset(preset: EngineConfig['afkPreset']): void {
    this.loop?.setPreset(preset);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.teardownLoop();
    try {
      this.client?.close();
    } catch {
      /* already closed */
    }
    this.client = null;
    this.events.onStatus('offline', 'Stopped by you');
    this.events.onSession('left', 'Left the server');
  }

  private teardownLoop(): void {
    if (this.joinTimer) clearTimeout(this.joinTimer);
    this.joinTimer = null;
    this.loop?.stop();
    this.loop = null;
  }
}

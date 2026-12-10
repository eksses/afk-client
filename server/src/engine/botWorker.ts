/**
 * Worker thread entry point.
 *
 * In production the bot manager runs each bot inside one of these so a
 * protocol crash - or a misbehaving plugin - only takes down that single bot.
 * Phase 2 plugins are hosted here too, in their own vm context inside the
 * worker, so plugin code is two walls away from the API, the database and
 * every other player's bot.
 */
import { parentPort } from 'node:worker_threads';
import { JavaEngine } from './engines/javaEngine.js';
import { BedrockEngine } from './engines/bedrockEngine.js';
import type { BotEngine, EngineConfig, EngineEvents, WorkerInbound, WorkerOutbound } from './engines/types.js';
import { WorkerPluginRuntime } from './pluginRuntime.js';
import type { SandboxEvent } from '../plugins/types.js';

if (!parentPort) {
  throw new Error('botWorker must be started as a worker thread');
}

const port = parentPort;
let engine: BotEngine | null = null;
let runtime: WorkerPluginRuntime | null = null;

function post(message: WorkerOutbound): void {
  port.postMessage(message);
}

const runtimeFor = (botId: string): WorkerPluginRuntime => {
  if (runtime) return runtime;
  runtime = new WorkerPluginRuntime(
    botId,
    (event: SandboxEvent) => post({ t: 'plugin', event }),
    (line) => post({ t: 'log', line }),
    (pluginId, key, value) => post({ t: 'plugin', event: { t: 'plugin:storage', pluginId, key, value } } as WorkerOutbound)
  );
  return runtime;
};

const events: EngineEvents = {
  onStatus: (status, detail) => post({ t: 'status', status, detail }),
  onChat: (line) => post({ t: 'chat', line }),
  onVitals: (vitals) => post({ t: 'vitals', ...vitals }),
  onSession: (kind, message) => post({ t: 'session', kind, message }),
  onGameOver: (reason, canReconnect) => post({ t: 'gameover', reason, canReconnect }),
  onLog: (line) => post({ t: 'log', line }),
  // Game events go straight into this bot's plugin sandboxes.
  onPluginEvent: (name, payload) => runtime?.dispatch(name, payload)
};

function buildEngine(cfg: EngineConfig): BotEngine {
  return cfg.edition === 'bedrock' ? new BedrockEngine(cfg, events) : new JavaEngine(cfg, events);
}

port.on('message', async (message: WorkerInbound) => {
  try {
    switch (message.t) {
      case 'start': {
        engine = buildEngine(message.config);
        runtime = runtimeFor(message.config.botId);
        runtime.attachEngine(engine);
        await engine.start();
        post({ t: 'log', line: 'Worker started' });
        break;
      }
      case 'chat':
        engine?.sendChat(message.text);
        break;
      case 'preset':
        engine?.setAfkPreset(message.preset);
        break;

      /* ── Phase 2: live plugin control, no restart ─────────────── */
      case 'plugin:attach': {
        const host = runtimeFor(message.install.binding.botId);
        if (engine) host.attachEngine(engine);
        await host.attach(message.install);
        break;
      }
      case 'plugin:detach':
        await runtime?.detach(message.pluginId);
        break;
      case 'plugin:config':
        await runtime?.updateConfig(message.pluginId, message.config);
        break;
      case 'plugin:action':
        await runtime?.runAction(message.pluginId, message.action, message.payload, message.requestId);
        break;
      case 'plugin:sync':
        for (const install of message.installs) {
          const host = runtimeFor(install.binding.botId);
          if (engine) host.attachEngine(engine);
          await host.attach(install);
        }
        break;

      case 'stop':
        await runtime?.dispose();
        await engine?.stop();
        engine = null;
        port.close();
        break;
    }
  } catch (error) {
    post({ t: 'log', line: `Worker error: ${(error as Error).message}` });
    post({ t: 'status', status: 'needs_attention', detail: 'The bot engine stopped unexpectedly.' });
  }
});

port.on('close', () => {
  runtime?.dispose().catch(() => {});
  engine?.stop().catch(() => {});
});

process.on('unhandledRejection', (reason) => {
  post({ t: 'log', line: `Unhandled: ${String(reason)}` });
});

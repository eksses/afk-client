/**
 * Worker thread entry point.
 *
 * In production the bot manager runs each bot inside one of these so a
 * protocol crash or memory blow-up only takes down that single bot.
 * In development it also runs in-thread for fast reloads, but the worker
 * file is always kept buildable.
 */
import { parentPort } from 'node:worker_threads';
import { JavaEngine } from './engines/javaEngine.js';
import { BedrockEngine } from './engines/bedrockEngine.js';
import type { BotEngine, EngineConfig, EngineEvents, WorkerInbound, WorkerOutbound } from './engines/types.js';

if (!parentPort) {
  throw new Error('botWorker must be started as a worker thread');
}

const port = parentPort;
let engine: BotEngine | null = null;
let config: EngineConfig | null = null;

function post(message: WorkerOutbound): void {
  port.postMessage(message);
}

const events: EngineEvents = {
  onStatus: (status, detail) => post({ t: 'status', status, detail }),
  onChat: (line) => post({ t: 'chat', line }),
  onVitals: (vitals) => post({ t: 'vitals', ...vitals }),
  onSession: (kind, message) => post({ t: 'session', kind, message }),
  onGameOver: (reason, canReconnect) => post({ t: 'gameover', reason, canReconnect }),
  onLog: (line) => post({ t: 'log', line })
};

function buildEngine(cfg: EngineConfig): BotEngine {
  return cfg.edition === 'bedrock' ? new BedrockEngine(cfg, events) : new JavaEngine(cfg, events);
}

port.on('message', async (message: WorkerInbound) => {
  try {
    switch (message.t) {
      case 'start': {
        config = message.config;
        engine = buildEngine(config);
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
      case 'stop':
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
  engine?.stop().catch(() => {});
});

process.on('unhandledRejection', (reason) => {
  post({ t: 'log', line: `Unhandled: ${String(reason)}` });
});

export { config };

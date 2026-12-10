/**
 * Entry point for the Android app.
 *
 * The engine runs on the phone, away from the window, so it can be talked to in
 * three ways — in this order:
 *
 *   1. a loopback socket (`AFK_BRIDGE_PORT`), which the native side opens. This
 *      is the one the app uses: it survives the window closing, and it is the
 *      only transport a foreground service can rely on;
 *   2. the nodejs-mobile channel, when the app is in the foreground;
 *   3. newline-delimited JSON on stdin/stdout, for `adb shell` and the tests.
 *
 * Every transport carries the same messages, one JSON object per line, so the
 * same file serves the phone, a terminal and `npm test`.
 */
import { Engine } from './src/engine.js';
import { PRESETS } from './src/afkLoop.js';
import { createBridge } from './src/bridge.js';

const debug = Boolean(process.env.AFK_ENGINE_DEBUG);
const log = (line) => {
  if (debug) process.stderr.write(`[engine] ${line}\n`);
};

const engine = new Engine({ dataDir: process.env.AFK_DATA_DIR });

const send = (payload) => {
  // Every message carries the presets, so the app never has to hardcode a list
  // that lives in the engine.
  const line = JSON.stringify({ presets: PRESETS, ...payload });
  if (bridge) bridge.broadcast(line);
  else if (globalThis.nodejs?.channel?.post) globalThis.nodejs.channel.post('engine', line);
  else process.stdout.write(`${line}\n`);
};

let bridge = null;

engine.on('event', send);

function handleLine(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return;
  let command;
  try {
    command = JSON.parse(text);
  } catch {
    send({ type: 'error', message: 'That command was not readable.' });
    return;
  }
  void engine.handle(command);
}

function listen() {
  if (globalThis.nodejs?.channel?.on) {
    // Inside the app the channel delivers one string per command.
    globalThis.nodejs.channel.on('app', (line) => handleLine(line));
    return;
  }
  process.stdin.setEncoding('utf8');
  let buffer = '';
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  });
  process.stdin.on('end', () => void shutdown('stdin closed'));
}

async function shutdown(reason) {
  try {
    await engine.shutdown();
  } finally {
    bridge?.close();
    log(`stopped: ${reason}`);
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('uncaughtException', (error) => {
  // A protocol library can throw from deep inside a socket parser. Keep the
  // service alive and say so; one bot must not take down the others.
  send({ type: 'error', message: 'The bot engine hit an unexpected error and kept running.' });
  log(`uncaught: ${error?.stack ?? error}`);
});
process.on('unhandledRejection', (reason) => {
  log(`unhandled: ${reason}`);
});

// The native side passes the port as an argument (`index.js 47831`), because a
// phone runtime has no convenient way to set environment variables.
const port = Number(process.argv[2] ?? process.env.AFK_BRIDGE_PORT);
if (Number.isInteger(port) && port > 0) {
  // Loopback only: nothing outside this phone can reach the engine.
  bridge = createBridge({ port, onLine: handleLine, host: '127.0.0.1' });
  bridge.ready().catch((error) => {
    // EADDRINUSE means an engine is already serving this port — a second copy
    // would fight over the same store file. Step aside quietly.
    log(`another engine owns port ${port}: ${error.code}`);
    process.exit(0);
  });
} else {
  listen();
}

engine
  .init()
  .then(() => log('ready'))
  .catch((error) => {
    send({ type: 'error', message: `The engine could not start: ${error.message}` });
  });

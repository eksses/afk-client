// Run with: node --test --test-force-exit test/engine.test.js
//
// `--test-force-exit` is required, and not a cop-out: importing mineflayer
// leaves one loopback socket open in the protocol stack (measured: the process
// holds it after every bot has stopped). In the app that socket belongs to the
// Node runtime, which the service closes; in the test runner it just keeps the
// process alive after the last assertion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { parseAddress, validateUsername, friendlyKickReason, friendlyNetworkError } from '../src/friendly.js';
import { AfkLoop, PRESETS } from '../src/afkLoop.js';
import { AuthWatcher } from '../src/authWatcher.js';
import { BotRunner, isDroppedSocket } from '../src/bot.js';
import { Engine, REFRESH_DAYS, isOlderThan } from '../src/engine.js';

/** A throwaway data folder per test, so runs never share state. */
async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'afk-engine-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function mockAfkServer({ legacy = false, afk = true } = {}) {
  const { createServer } = await import('node:http');
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (!afk) {
      response.writeHead(404);
      response.end(JSON.stringify({ error: 'Not found.' }));
      return;
    }
    if (request.url === '/api/auth/server-info' && !legacy) {
      response.writeHead(200);
      response.end(JSON.stringify({
        appName: 'AFK test server',
        allowSignups: true,
        version: 'test'
      }));
      return;
    }
    if (request.url === '/api/auth/me' && legacy) {
      response.writeHead(401);
      response.end(JSON.stringify({ error: 'Please sign in again.' }));
      return;
    }
    response.writeHead(404);
    response.end(JSON.stringify({ error: 'Not found.' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('addresses: host, port, and the mistakes people actually type', () => {
  assert.deepEqual(parseAddress('play.example.net'), { host: 'play.example.net', port: 25565 });
  assert.deepEqual(parseAddress('mc.example.net:25566'), { host: 'mc.example.net', port: 25566 });
  assert.deepEqual(parseAddress('203.0.113.10'), { host: '203.0.113.10', port: 25565 });
  assert.deepEqual(parseAddress(' minecraft://Play.Example.net/ '), { host: 'play.example.net', port: 25565 });
  assert.equal(parseAddress('play example net'), null);
  assert.equal(parseAddress('host:99999'), null);
  assert.equal(parseAddress(''), null);
});

test('usernames follow the Minecraft rule', () => {
  assert.equal(validateUsername('AFK_Keeper'), null);
  assert.match(validateUsername('ab'), /3 to 16/);
  assert.match(validateUsername('has space'), /3 to 16/);
  assert.match(validateUsername(''), /Pick a Minecraft username/);
});

test('errors become sentences, raw codes stay in the log', () => {
  assert.match(friendlyNetworkError(new Error('connect ECONNREFUSED 1.2.3.4:25565')), /Nothing is answering/);
  assert.match(friendlyNetworkError(new Error('getaddrinfo ENOTFOUND play.nope')), /could not be found/);
  assert.match(friendlyKickReason('You are not whitelisted on this server'), /whitelist/);
  assert.match(friendlyKickReason('§cYou are banned from this server'), /banned/);
  assert.match(friendlyKickReason('ECONNRESET 104'), /disconnected/);
  assert.match(friendlyKickReason(''), /Retrying shortly/);
  // A dropped socket is not a kick, and must not be reported as one.
  assert.equal(isDroppedSocket('socketClosed'), true);
  assert.equal(isDroppedSocket('You are banned'), false);
});

test('the AFK loop moves, and stops when told', async () => {
  const calls = [];
  const actor = {
    look: (yaw, pitch) => calls.push(['look', yaw, pitch]),
    jump: () => calls.push(['jump']),
    setSneak: (value) => calls.push(['sneak', value]),
    walk: (direction) => calls.push(['walk', direction]),
    stopWalking: () => calls.push(['stop']),
    swing: () => calls.push(['swing']),
    yaw: () => 0
  };

  const loop = new AfkLoop(actor, 'look_jump');
  loop.start();
  // Drive one tick by hand instead of waiting twelve seconds.
  loop.tick();
  loop.stop();
  assert.ok(calls.some(([name]) => name === 'look'), 'looked around');
  assert.ok(calls.some(([name]) => name === 'jump'), 'jumped');
  assert.ok(calls.some(([name]) => name === 'stop'), 'cleaned up walking');

  // Stop the first loop, then check the still preset adds no movement of its
  // own (stopping it clears any walking state, which is not movement).
  loop.stop();
  const still = new AfkLoop(actor, 'still');
  const before = calls.length;
  still.start();
  still.tick();
  still.stop();
  const during = calls.slice(before).filter(([name]) => name !== 'stop');
  assert.deepEqual(during, [], 'the still preset does not move');

  assert.equal(PRESETS.length, 5);
  assert.equal(PRESETS[0].id, 'gentle');
});

test('an actor that throws does not break the loop', () => {
  const broken = {
    look: () => {
      throw new Error('bot went away');
    },
    jump: () => {},
    setSneak: () => {},
    walk: () => {},
    stopWalking: () => {},
    swing: () => {},
    yaw: () => 0
  };
  const loop = new AfkLoop(broken, 'look_jump');
  loop.start();
  assert.doesNotThrow(() => loop.tick());
  assert.doesNotThrow(() => loop.stop());
});

test('AuthMe prompts are answered once each', () => {
  const sent = [];
  const watcher = new AuthWatcher({
    password: 'hunter2hunter2',
    enabled: true,
    sendChat: (text) => sent.push(text)
  });
  watcher.handleMessage('[Server] Please register with /register <password> <password>');
  watcher.handleMessage('[Server] Please register again'); // rate limited, ignored
  assert.deepEqual(sent, ['/register hunter2hunter2 hunter2hunter2']);

  const login = [];
  const second = new AuthWatcher({ password: 'pw', enabled: true, sendChat: (text) => login.push(text) });
  second.handleMessage('Please /login with your password');
  second.handleMessage('Please /login again');
  assert.deepEqual(login, ['/login pw']);

  const disabled = [];
  new AuthWatcher({ password: 'pw', enabled: false, sendChat: (t) => disabled.push(t) }).handleMessage('/login now');
  assert.equal(disabled.length, 0, 'disabled means never speaks');
});

test('the store survives a corrupt file', async () => {
  const { dir, cleanup } = await tempDir();
  try {
    await writeFile(path.join(dir, 'bots.json'), '{ this is not json');
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    assert.deepEqual(engine.botList(), []);
  } finally {
    await cleanup();
  }
});

test('a phone bot is acknowledged after save and survives an engine restart', async () => {
  const { dir, cleanup } = await tempDir();
  try {
    const first = new Engine({ dataDir: dir });
    await first.init();
    const events = [];
    first.on('event', (event) => events.push(event));

    await first.handle({
      t: 'addBot',
      requestId: 'phone-save-1',
      start: false,
      bot: {
        address: 'play.example.net',
        username: 'AFK_Keeper',
        name: 'Saved phone bot',
        password: 'private-password'
      }
    });

    const acknowledgement = events.find((event) => event.type === 'botSaved');
    assert.equal(acknowledgement?.requestId, 'phone-save-1');
    const added = events.find((event) => event.type === 'bots');
    assert.equal(added?.bots?.length, 1);
    assert.equal(added.bots[0].name, 'Saved phone bot');

    // A fresh engine is the process-restart boundary used by Android. It must
    // read the same private data directory rather than an in-memory list.
    const restarted = new Engine({ dataDir: dir });
    await restarted.init();
    assert.equal(restarted.botList().length, 1);
    assert.equal(restarted.botList()[0].name, 'Saved phone bot');
    assert.equal(restarted.store.getBot(restarted.botList()[0].id).password, 'private-password');
  } finally {
    await cleanup();
  }
});

test('bots save, update and remove', async () => {
  const { dir, cleanup } = await tempDir();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();

    const bot = await engine.addBot({
      address: 'mc.example.net:25566',
      username: 'AFK_Keeper',
      name: 'Night watch',
      password: 'secret',
      preset: 'sneak_walk'
    });
    assert.equal(bot.host, 'mc.example.net');
    assert.equal(bot.port, 25566);

    await engine.updateBot(bot.id, { preset: 'auto_swing', name: 'Renamed' });
    const saved = engine.store.getBot(bot.id);
    assert.equal(saved.preset, 'auto_swing');
    assert.equal(saved.name, 'Renamed');

    // A password is stored on the phone but never listed back to the UI.
    const listed = engine.botList();
    assert.equal(listed[0].hasPassword, true);
    assert.equal(listed[0].password, undefined);

    await assert.rejects(
      () => engine.addBot({ address: 'bad host!', username: 'AFK_Keeper' }),
      /server address/
    );

    await engine.removeBot(bot.id);
    assert.equal(engine.botList().length, 0);
  } finally {
    await cleanup();
  }
});

test('commands always answer, even when they fail', async () => {
  const { dir, cleanup } = await tempDir();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    const events = [];
    engine.on('event', (event) => events.push(event));

    await engine.handle({ t: 'start', id: 'does-not-exist' });
    const error = events.find((event) => event.type === 'error');
    assert.match(error.message, /gone/);

    await engine.handle({ t: 'nonsense' });
    assert.ok(events.some((event) => /Unknown command/.test(event.message ?? '')));

    const settings = await engine.handle({ t: 'saveSettings', settings: { autoEat: false } });
    assert.equal(settings.autoEat, false);
    assert.equal(events.filter((event) => event.type === 'settings').length, 1);
  } finally {
    await cleanup();
  }
});

test('the bundled server list loads without a network', async () => {
  const { dir, cleanup } = await tempDir();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    const servers = engine.store.getServers();
    assert.ok(Array.isArray(servers));
    assert.ok(servers.every((server) => server.address));
  } finally {
    await cleanup();
  }
});

/* ── A real socket, not a mock ─────────────────────────────────────────── */

test('a runner connects to a listening server', async () => {
  const server = net.createServer((socket) => {
    // Read the handshake, then hang up: enough to prove the runner opened a
    // real TCP connection and reported it as connecting.
    socket.once('data', () => {
      socket.end();
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const runner = new BotRunner({
    id: 'live-test',
    host: '127.0.0.1',
    port,
    address: `127.0.0.1:${port}`,
    username: 'AFK_Test',
    preset: 'still',
    keepTrying: false
  });

  const statuses = [];
  runner.on('status', (snapshot) => statuses.push(snapshot.status));
  await runner.start();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await runner.stop();

  assert.ok(statuses.includes('connecting'), `saw ${statuses.join(',')}`);
  assert.equal(runner.status, 'offline');

  // `server.close()` waits for open sockets; the fake server may still hold
  // one, so do not let cleanup keep the test alive.
  server.close();
  server.unref();
});

test('a dead port is explained, not thrown', async () => {
  // Pick a port nothing is listening on.
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));

  const runner = new BotRunner({
    id: 'dead-test',
    host: '127.0.0.1',
    port,
    address: `127.0.0.1:${port}`,
    username: 'AFK_Test',
    preset: 'still',
    keepTrying: false
  });

  const details = [];
  runner.on('status', (snapshot) => details.push(snapshot.detail));

  await runner.start();
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await runner.stop();

  assert.ok(
    details.some((detail) => /Nothing is answering|offline or restarting/i.test(detail ?? '')),
    `statuses were ${details.join(' | ')}`
  );
});

test('the bridge carries commands and events over loopback', async () => {
  const { createBridge } = await import('../src/bridge.js');
  const received = [];
  const bridge = createBridge({ port: 0, onLine: (line) => received.push(line) });
  await bridge.ready();
  // Port 0 asks the OS for one; createBridge reports it through `address`.
  const { port } = bridge.address;
  assert.ok(port > 0);

  const socket = net.connect(port, '127.0.0.1');
  socket.setEncoding('utf8');
  await new Promise((resolve) => socket.on('connect', resolve));

  bridge.broadcast('{"type":"ready"}');
  await new Promise((resolve) => setTimeout(resolve, 50));
  socket.write('{"t":"hello"}\n');
  await new Promise((resolve) => setTimeout(resolve, 50));

  let seen = '';
  socket.on('data', (chunk) => (seen += chunk));
  bridge.broadcast('{"type":"bots"}');
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(received[0], '{"t":"hello"}');
  assert.match(seen, /"type":"bots"/);
  socket.destroy();
  bridge.close();
});

test('a cloud client signs in, lists bots and explains a refusal', async () => {
  const { createServer } = await import('node:http');
  const { CloudClient, normalizeUrl } = await import('../src/cloud.js');

  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const reply = (status, payload) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(payload));
      };
      if (request.url === '/api/auth/login') {
        return JSON.parse(body || '{}').password === 'right'
          ? reply(200, { token: 'tok', user: { email: 'a@b.c' } })
          : reply(401, { error: 'nope' });
      }
      if (request.headers.authorization !== 'Bearer tok') return reply(401, { error: 'nope' });
      if (request.url === '/api/bots') {
        return reply(200, {
          bots: [{ id: 'b1', name: 'Farm', host: 'mc.example.org', port: 25565, live: { status: 'online' } }],
          quota: { used: 1, limit: 2 }
        });
      }
      return reply(404, { error: 'Bot not found.' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  const client = new CloudClient({ url });
  // The server's own wording reaches the screen. It used to be replaced by a
  // generic line, which is how a person ends up staring at "sign-in refused"
  // when the truth was "no account with that email".
  await assert.rejects(() => client.signIn('a@b.c', 'wrong'), /nope/);

  await client.signIn('a@b.c', 'right');
  const { bots, quota } = await client.listBots();
  assert.equal(bots[0].status, 'online');
  assert.equal(quota.limit, 2);
  assert.equal(bots[0].address, 'mc.example.org');

  await assert.rejects(() => client.startBot('missing'), /Bot not found/);
  assert.equal(normalizeUrl('ftp://x'), null);
  assert.equal(normalizeUrl('https://user:password@mc.example.org'), null);
  assert.equal(normalizeUrl('mc.example.org/api/'), 'https://mc.example.org');

  await new Promise((resolve) => server.close(resolve));
});

test('defaults published in the repository reach the app, with a cached copy', async () => {
  const { writeFile, mkdtemp } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createServer } = await import('node:http');
  const { Engine } = await import('../src/engine.js');

  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ cloud: { url: 'https://from-the-repo.example', label: 'Repo cloud' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'afk-defaults-'));

  const previous = process.env.AFK_DEFAULTS_URL;
  process.env.AFK_DEFAULTS_URL = `http://127.0.0.1:${server.address().port}/defaults.json`;

  const first = new Engine({ dataDir });
  await first.init();
  assert.equal(first.publicDefaults().cloudUrl, 'https://from-the-repo.example');
  assert.equal(first.publicDefaults().fetchedFromRepo, true);

  // With the network gone, the copy saved on disk still answers.
  process.env.AFK_DEFAULTS_URL = 'http://127.0.0.1:9/none.json';
  const second = new Engine({ dataDir });
  await second.init();
  assert.equal(second.publicDefaults().cloudUrl, 'https://from-the-repo.example');
  assert.equal(second.publicDefaults().fetchedFromRepo, false);

  if (previous === undefined) delete process.env.AFK_DEFAULTS_URL;
  else process.env.AFK_DEFAULTS_URL = previous;
  await new Promise((resolve) => server.close(resolve));
  void writeFile;
});

test('the published address is trusted for two days, then read again', () => {
  const now = Date.now();
  const hours = (n) => new Date(now - n * 3600_000).toISOString();
  assert.equal(isOlderThan(hours(1), REFRESH_DAYS), false, 'an hour old is fresh');
  assert.equal(isOlderThan(hours(47), REFRESH_DAYS), false, 'two days is not up yet');
  assert.equal(isOlderThan(hours(49), REFRESH_DAYS), true, 'two days is up');
  // A first run, or a phone that wiped its cache, is always stale.
  assert.equal(isOlderThan(null, REFRESH_DAYS), true);
  assert.equal(isOlderThan('not a date', REFRESH_DAYS), true);
});

test('servers: a self-hosted server is verified before its address is saved', async () => {
  const { dir, cleanup } = await tempDir();
  const server = await mockAfkServer();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    const published = engine.officialUrl();
    assert.ok(published, 'something is published');

    // A suffix pasted from the web is normalized, then verified through the
    // public AFK server-info route before it becomes the active Mine server.
    const saved = await engine.setSelfHost(`${server.url}/api/`);
    assert.equal(saved.url, server.url);
    assert.equal(saved.info.appName, 'AFK test server');
    assert.equal(saved.legacy, false);
    assert.equal(engine.store.getSettings().selfHostUrl, server.url);
    assert.equal(engine.store.getSettings().activeServer, 'self');
    assert.equal(engine.officialUrl(), published, 'the published address is unchanged');
    assert.equal(engine.cloudUrl('official'), published);
    assert.equal(engine.cloudUrl('self'), server.url);
  } finally {
    await server.close();
    await cleanup();
  }
});

test('servers: malformed or unrelated addresses are not saved', async () => {
  const { dir, cleanup } = await tempDir();
  const unrelated = await mockAfkServer({ afk: false });
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();

    await assert.rejects(() => engine.setSelfHost('ftp://mine.example.com'), /valid HTTP or HTTPS/);
    await assert.rejects(() => engine.setSelfHost(unrelated.url), /not an AFK Studio server/);
    assert.equal(engine.store.getSettings().selfHostUrl, undefined);
    assert.equal(engine.store.getSettings().activeServer, undefined);
  } finally {
    await unrelated.close();
    await cleanup();
  }
});

test('self-host setup commands acknowledge validation with their request ID', async () => {
  const { dir, cleanup } = await tempDir();
  const server = await mockAfkServer();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    const events = [];
    engine.on('event', (event) => events.push(event));

    await engine.handle({ t: 'setSelfHost', url: server.url, requestId: 'mine-check-1' });
    const saved = events.find((event) => event.type === 'selfHostSaved');
    assert.equal(saved?.requestId, 'mine-check-1');
    assert.equal(saved?.url, server.url);
    assert.ok(events.some((event) => event.type === 'cloud' && event.cloud.activeServer === 'self'));
    assert.ok(events.some((event) => event.type === 'serverInfo' && event.server === 'self'));

    await engine.handle({ t: 'setSelfHost', url: 'ftp://not-http', requestId: 'mine-check-2' });
    const error = events.find((event) => event.type === 'error' && event.requestId === 'mine-check-2');
    assert.match(error.message, /valid HTTP or HTTPS/);
  } finally {
    await server.close();
    await cleanup();
  }
});

test('servers: a reachable older server can still be used for sign-in', async () => {
  const { dir, cleanup } = await tempDir();
  const legacy = await mockAfkServer({ legacy: true });
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    const saved = await engine.setSelfHost(legacy.url);
    assert.equal(saved.legacy, true);
    assert.equal(saved.info, null);
    assert.equal(engine.store.getSettings().selfHostUrl, legacy.url);
  } finally {
    await legacy.close();
    await cleanup();
  }
});

test('changing Mine clears only the old Mine sign-in', async () => {
  const { dir, cleanup } = await tempDir();
  const first = await mockAfkServer();
  const second = await mockAfkServer();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    await engine.setSelfHost(first.url);
    await engine.saveCloud({ server: 'self', token: 'old-self-token', email: 'mine@example.test' });
    await engine.saveCloud({ server: 'official', token: 'official-token', email: 'official@example.test' });

    await engine.setSelfHost(second.url);
    const cloud = engine.cloudSettings();
    assert.equal(cloud.selfHostUrl, second.url);
    assert.equal(cloud.selfSignedIn, false, 'the old self-host token was discarded');
    assert.equal(cloud.officialSignedIn, true, 'the official account is untouched');
    assert.equal(cloud.activeServer, 'self');
  } finally {
    await first.close();
    await second.close();
    await cleanup();
  }
});

test('servers: each one keeps its own sign-in', async () => {
  const { dir, cleanup } = await tempDir();
  const server = await mockAfkServer();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    await engine.setSelfHost(server.url);

    await engine.saveCloud({ server: 'official', token: 'official-token', email: 'a@b.c' });
    await engine.saveCloud({ server: 'self', token: 'self-token', email: 'x@y.z' });

    let cloud = engine.cloudSettings();
    assert.equal(cloud.officialSignedIn, true);
    assert.equal(cloud.selfSignedIn, true);

    // Signing out of one leaves the other signed in: different machines, different
    // accounts, and losing both because you left one is a real annoyance.
    await engine.saveCloud({ server: 'self', token: null, email: null });
    cloud = engine.cloudSettings();
    assert.equal(cloud.officialSignedIn, true, 'official survived');
    assert.equal(cloud.selfSignedIn, false);
  } finally {
    await server.close();
    await cleanup();
  }
});

test('servers: an official token does not sign in to Mine', async () => {
  const { dir, cleanup } = await tempDir();
  const server = await mockAfkServer();
  try {
    const engine = new Engine({ dataDir: dir });
    await engine.init();
    await engine.setSelfHost(server.url);
    await engine.saveCloud({ server: 'official', token: 'official-token', email: 'a@b.test' });

    const events = [];
    engine.on('event', (event) => events.push(event));
    await engine.useServer('self');

    assert.equal(engine.cloudSettings().officialSignedIn, true);
    assert.equal(engine.cloudSettings().signedIn, false);
    assert.equal(engine.cloudSettings().selfSignedIn, false);
    const empty = events.find((event) => event.type === 'cloudBots');
    assert.equal(empty.server, 'self');
    assert.deepEqual(empty.bots, []);
  } finally {
    await server.close();
    await cleanup();
  }
});

test('servers: switching is refused until a self-hosted address exists', async () => {
  const { dir, cleanup } = await tempDir();
  const engine = new Engine({ dataDir: dir });
  await engine.init();
  await assert.rejects(() => engine.useServer('self'), /Add the address/);
  await assert.rejects(() => engine.useServer('nonsense'), /Unknown server/);
  await cleanup();
});

import { normaliseConfig, isOlderThanHours } from '../src/engine.js';

test('a published config with nothing in it still yields a usable app', () => {
  const config = normaliseConfig(null);
  // The official address is the one thing that cannot be invented: the screens
  // show "no address published" rather than pointing somewhere random.
  assert.equal(config.officialUrl, null);
  assert.equal(config.labels.appName, 'AFK Studio');
  assert.equal(config.limits.maxBots, 8);
  assert.equal(config.flags.allowLocalBots, true);
  assert.equal(config.refreshHours.config, 48);
});

test('a config can only do sane things to the numbers', () => {
  const config = normaliseConfig({
    cloud: { url: 'https://example.test/' },
    limits: { maxBots: 9999, maxSelfBots: 'lots' },
    refreshHours: { config: 0, servers: -5 }
  });
  // Trailing slash gone, scheme kept.
  assert.equal(config.officialUrl, 'https://example.test');
  // Clamped, not obeyed; and a string is not a number.
  assert.equal(config.limits.maxBots, 200);
  assert.equal(config.limits.maxSelfBots, 32);
  assert.equal(config.refreshHours.config, 1);
  assert.equal(config.refreshHours.servers, 1);
});

test('a truncated fetch does not clear the address already on the phone', () => {
  const previous = normaliseConfig({
    cloud: { url: 'https://pointer.example' },
    labels: { official: 'Mine' }
  });
  // A merge gone wrong: the address is missing, the rest is fine.
  const next = normaliseConfig({ labels: { appName: 'AFK Studio' } }, previous);
  assert.equal(next.officialUrl, 'https://pointer.example');
  assert.equal(next.labels.official, 'Mine');
  assert.equal(next.labels.appName, 'AFK Studio');
});

test('a config cannot inject a key the app does not know', () => {
  const config = normaliseConfig({ evil: { run: 'rm -rf' }, cloud: { url: 'javascript:alert(1)' } });
  assert.equal('evil' in config, false);
  // A non-http scheme is refused rather than handed to a request.
  assert.equal(config.officialUrl, null);
});

test('the refresh interval is read in hours, from the published file', () => {
  const now = Date.now();
  const hours = (n) => new Date(now - n * 3600_000).toISOString();
  assert.equal(isOlderThanHours(hours(47), 48), false);
  assert.equal(isOlderThanHours(hours(49), 48), true);
  // A week for the server list.
  assert.equal(isOlderThanHours(hours(160), 168), false);
  assert.equal(isOlderThanHours(null, 48), true);
});

test('a refused sign-in comes back as a sentence, not silence', async () => {
  const { createServer } = await import('node:http');
  const { mkdtemp } = await import('node:fs/promises');
  const { Engine } = await import('../src/engine.js');

  const server = createServer((request, response) => {
    response.writeHead(request.url.endsWith('/auth/server-info') ? 404 : 401, {
      'content-type': 'application/json'
    });
    response.end(JSON.stringify({ error: 'That email and password do not match.' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'afk-signin-'));
  const engine = new Engine({ dataDir });
  // Point the official slot at the stub; the published file is not involved.
  await engine.init();
  engine.defaults = { ...engine.config(), officialUrl: `http://127.0.0.1:${server.address().port}` };
  const events = [];
  engine.on('event', (event) => events.push(event));

  await engine.handle({ t: 'signIn', server: 'official', email: 'a@example.test', password: 'wrong' });

  const problem = events.find((event) => event.type === 'problem');
  assert.ok(problem, 'a failed sign-in emits a problem event');
  assert.equal(problem.action, 'signIn');
  assert.equal(problem.server, 'official');
  assert.match(problem.message, /do not match/i);

  // Server-info failing is not an error: the screen assumes signups are open,
  // which is the answer that cannot lock somebody out of their own account.
  assert.equal(await engine.serverInfo('official'), null);

  await new Promise((resolve) => server.close(resolve));
});

/**
 * Redeeming a key, against a stub server.
 *
 * Money is manual — the operator takes it and issues a key — so this path is the
 * entire paid interaction on the phone. What is tested here is mostly what
 * happens when it goes wrong, because a key that has been used, cancelled or
 * mistyped must say which, and must not silently leave the screen waiting.
 */
async function stubServer(handler) {
  const { createServer } = await import('node:http');
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function engineFor(url) {
  const { Engine } = await import('../src/engine.js');
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'afk-redeem-'));
  const engine = new Engine({ dataDir });
  await engine.init();
  engine.defaults = { ...engine.config(), officialUrl: url };
  await engine.store.setSettings({ cloudToken: 'tok', cloudEmail: 'a@example.test', activeServer: 'official' });
  const events = [];
  engine.on('event', (event) => events.push(event));
  return { engine, events };
}

test('a good key becomes a plan, and the phone knows it', async () => {
  const calls = [];
  const { server, url } = await stubServer((request, response) => {
    calls.push(request.url);
    const send = (code, body) => {
      response.writeHead(code, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.url.endsWith('/billing/license/activate')) {
      return send(200, { user: { id: 'u1', plan: 'pro' } });
    }
    if (request.url.endsWith('/auth/me')) {
      return send(200, {
        user: { id: 'u1', plan: 'pro' },
        selling: true,
        quota: { unlimited: true, cloudBotSlots: 25, cloudBotsUsed: 0, minutesUsedToday: 0, minutesLimit: null }
      });
    }
    if (request.url.endsWith('/bots')) return send(200, { bots: [], quota: null });
    return send(404, { error: 'no' });
  });

  const { engine, events } = await engineFor(url);
  // The key is lower-cased and spaced like a person pastes it; it must still work.
  await engine.handle({ t: 'redeemKey', server: 'official', key: '  afk-7k2m-9qx4-pl8t ' });

  const changed = events.find((event) => event.type === 'planChanged');
  assert.ok(changed, 'accepting a key emits planChanged');
  assert.equal(changed.plan, 'pro');

  // And the state the screens read now carries the plan and the allowance.
  const cloud = events.filter((event) => event.type === 'cloud').at(-1);
  assert.equal(cloud.cloud.plan, 'pro');
  assert.equal(cloud.cloud.selling, true);
  assert.equal(cloud.cloud.quota.unlimited, true);

  await new Promise((resolve) => server.close(resolve));
});

test('a refused key keeps the server\'s own words', async () => {
  const { server, url } = await stubServer((request, response) => {
    response.writeHead(request.url.includes('activate') ? 409 : 404, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify(
        request.url.includes('activate')
          ? { error: 'That key has already been used on another account.' }
          : { error: 'no' }
      )
    );
  });

  const { engine, events } = await engineFor(url);
  await engine.handle({ t: 'redeemKey', server: 'official', key: 'AFK-AAAA-AAAA-AAAA' });

  const problem = events.find((event) => event.type === 'problem');
  assert.ok(problem, 'a refused key emits a problem');
  assert.equal(problem.action, 'redeemKey', 'the screen can route it to the key field');
  assert.match(problem.message, /already been used on another account/i);
  // Nothing claimed a plan change.
  assert.equal(events.some((event) => event.type === 'planChanged'), false);

  await new Promise((resolve) => server.close(resolve));
});

test('an empty key is refused before a request is made', async () => {
  let asked = 0;
  const { server, url } = await stubServer((request, response) => {
    asked += 1;
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{}');
  });

  const { engine, events } = await engineFor(url);
  await engine.handle({ t: 'redeemKey', server: 'official', key: '   ' });

  assert.equal(asked, 0, 'an empty key costs no round trip');
  assert.match(events.find((event) => event.type === 'problem').message, /type the key/i);

  await new Promise((resolve) => server.close(resolve));
});

test('a server that sells nothing says so, and never offers a plan', async () => {
  const { server, url } = await stubServer((request, response) => {
    const send = (code, body) => {
      response.writeHead(code, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.url.endsWith('/auth/me')) {
      // A single-tier install: everyone has the unlimited allowance.
      return send(200, {
        user: { id: 'u1', plan: 'free' },
        selling: false,
        paidTier: false,
        quota: { unlimited: true, cloudBotSlots: 25, cloudBotsUsed: 0, minutesUsedToday: 0, minutesLimit: null }
      });
    }
    return send(404, { error: 'no' });
  });

  const { engine, events } = await engineFor(url);
  const account = await engine.refreshAccount('official');

  assert.equal(account.selling, false);
  // The plan field says "free" but the allowance is the unlimited one — which is
  // exactly why the screens show the allowance and hide the plan when nothing is
  // for sale.
  assert.equal(account.quota.unlimited, true);
  const cloud = events.filter((event) => event.type === 'cloud').at(-1);
  assert.equal(cloud.cloud.selling, false);

  await new Promise((resolve) => server.close(resolve));
});

test('the app is a user client: it never calls an admin route', async () => {
  // Whoever runs a server has a console for it in a browser. The phone is for
  // the person keeping their own bots online, and every admin route is a door
  // that would need a permission check the app does not have. Rather than trust
  // that nobody adds one later, the source is read here.
  const { readdir, readFile } = await import('node:fs/promises');
  const roots = ['../src', '../../app/src/main/java/app/afkstudio/android'];
  const offenders = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (/\.(js|kt)$/.test(entry.name)) {
        const text = await readFile(full, 'utf8');
        // A request path or command string reaching /admin is the thing to catch.
        if (/['"`]\/admin/.test(text) || /put\(\s*"t"\s*,\s*"admin/.test(text)) {
          offenders.push(full);
        }
      }
    }
  };
  for (const root of roots) await walk(path.resolve(import.meta.dirname, root));
  assert.deepEqual(offenders, [], `admin routes must not appear in the phone app: ${offenders.join(', ')}`);
});

test('signing out forgets the plan it no longer has', async () => {
  const { server, url } = await stubServer((request, response) => {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{}');
  });

  const { engine } = await engineFor(url);
  await engine.store.setSettings({ plan: 'pro', quota: { unlimited: true }, selling: true });
  await engine.handle({ t: 'signOut', server: 'official' });

  const cloud = engine.cloudSettings();
  assert.equal(cloud.plan, null, 'the next account must not inherit a plan');
  assert.equal(cloud.quota, null);
  assert.equal(cloud.selling, false);

  await new Promise((resolve) => server.close(resolve));
});

/**
 * Fast checks for the logic that must never regress:
 * friendly error copy, address parsing, anti-AFK movement, auto-login.
 *
 *   npm --workspace server run smoke
 *
 * Runs without a Minecraft server, so it works in CI and offline.
 */
import assert from 'node:assert/strict';
import { friendlyKickReason, friendlyNetworkError, compactAddress, stripColors } from '../lib/friendly.js';
import { parseServerAddress, validateUsername } from '../lib/validateAddress.js';
import { AfkLoop, type AfkActor } from '../engine/engines/afkLoop.js';
import { AuthWatcher } from '../engine/engines/authWatcher.js';
import { encryptSecret, decryptSecret } from '../lib/secrets.js';
import { evaluateBundle, safeRelativePath } from '../plugins/installer.js';
import { crossCheckPermissions, scanPluginCode } from '../plugins/scanner.js';
import { validateConfig, withConfigDefaults } from '../plugins/manifest.js';
import { sanitizeNodes } from '../plugins/uiSchema.js';
import { loadOfficialPlugins } from '../plugins/registry.js';
import { config } from '../config.js';
import { newLicenseKey } from '../lib/tokens.js';
import { entitlements } from '../services/entitlements.js';
import { PluginSandbox } from '../plugins/sandbox.js';

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`  FAIL ${name}\n       ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

async function checkAsync(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`  FAIL ${name}\n       ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

console.log('\nErrors become plain English');
check('missing host', () => {
  assert.match(friendlyNetworkError(new Error('getaddrinfo ENOTFOUND play.nope.net')), /could not be found/i);
});
check('refused', () => {
  assert.match(friendlyNetworkError(new Error('connect ECONNREFUSED 1.2.3.4:25565')), /nothing is answering/i);
});
check('kick: whitelist', () => {
  assert.match(friendlyKickReason('You are not white-listed on this server!'), /whitelist/i);
});
check('kick: raw code never shown', () => {
  const message = friendlyKickReason('EXIT_CODE 137');
  assert.ok(!message.includes('137'));
});
check('colour codes stripped', () => {
  assert.equal(stripColors('§aGreen§r text'), 'Green text');
});

console.log('\nAddresses');
check('default port by edition', () => {
  assert.deepEqual(parseServerAddress('play.example.net', 'java'), { host: 'play.example.net', port: 25565 });
  assert.deepEqual(parseServerAddress('play.example.net', 'bedrock'), { host: 'play.example.net', port: 19132 });
});
check('explicit port', () => {
  assert.deepEqual(parseServerAddress('play.example.net:25566', 'java'), { host: 'play.example.net', port: 25566 });
});
check('scheme and path removed', () => {
  assert.deepEqual(parseServerAddress('minecraft://play.example.net/', 'java'), { host: 'play.example.net', port: 25565 });
});
check('ipv4', () => {
  assert.deepEqual(parseServerAddress('192.168.1.20', 'java'), { host: '192.168.1.20', port: 25565 });
});
check('rejects junk', () => {
  assert.throws(() => parseServerAddress('not a host!!', 'java'), /does not look like a server address/i);
  assert.throws(() => parseServerAddress('192.168.1.999', 'java'), /not valid/i);
  assert.throws(() => parseServerAddress('play.example.net:99999', 'java'), /between 1 and 65535/i);
});
check('username rules', () => {
  assert.equal(validateUsername('AFK_Kid'), 'AFK_Kid');
  assert.throws(() => validateUsername('ab'), /3-16/);
  assert.throws(() => validateUsername('has space'), /3-16/);
});

console.log('\nCompact labels');
check('default port hidden', () => {
  assert.equal(compactAddress('play.example.net', 25565, 'java'), 'play.example.net');
  assert.equal(compactAddress('play.example.net', 19132, 'bedrock'), 'play.example.net');
  assert.equal(compactAddress('play.example.net', 25566, 'java'), 'play.example.net:25566');
});

console.log('\nEncrypted passwords');
check('round trip', () => {
  const secret = 'hunter2-§x';
  assert.equal(decryptSecret(encryptSecret(secret)), secret);
});
check('tampered value is rejected', () => {
  const encrypted = encryptSecret('secret');
  const parts = encrypted.split('.');
  parts[2] = Buffer.from('tampered').toString('base64');
  assert.equal(decryptSecret(parts.join('.')), null);
});
check('empty value', () => {
  assert.equal(decryptSecret(null), null);
});

console.log('\nAnti-AFK loop drives the engine');
check('look + jump actor calls', () => {
  const calls: string[] = [];
  const actor: AfkActor = {
    look: () => calls.push('look'),
    jump: () => calls.push('jump'),
    setSneak: () => {},
    walk: () => calls.push('walk'),
    stopWalking: () => {},
    swing: () => {},
    yaw: () => 0
  };
  const loop = new AfkLoop(actor, 'look_jump');
  // Drive one tick without waiting for the timer.
  (loop as unknown as { tick(): void }).tick();
  assert.ok(calls.includes('look'));
  loop.stop();
});
check('auto swing swings', () => {
  let swings = 0;
  const actor: AfkActor = {
    look: () => {},
    jump: () => {},
    setSneak: () => {},
    walk: () => {},
    stopWalking: () => {},
    swing: () => {
      swings += 1;
    },
    yaw: () => 0
  };
  const loop = new AfkLoop(actor, 'auto_swing');
  (loop as unknown as { tick(): void }).tick();
  assert.equal(swings, 1);
  loop.stop();
});

console.log('\nAuto-login answers server prompts');
check('register first, then login', () => {
  const sent: string[] = [];
  const watcher = new AuthWatcher({
    password: 'abc12345',
    enabled: true,
    sendChat: (text) => sent.push(text),
    log: () => {}
  });
  watcher.handleMessage('§ePlease register with /register <password> <password>');
  assert.deepEqual(sent, ['/register abc12345 abc12345']);
});
check('does nothing without a password', () => {
  const sent: string[] = [];
  const watcher = new AuthWatcher({ password: null, enabled: true, sendChat: (t) => sent.push(t), log: () => {} });
  watcher.handleMessage('Please /login');
  assert.equal(sent.length, 0);
});
check('disabled watcher stays quiet', () => {
  const sent: string[] = [];
  const watcher = new AuthWatcher({ password: 'xyz', enabled: false, sendChat: (t) => sent.push(t), log: () => {} });
  watcher.handleMessage('Please /login');
  assert.equal(sent.length, 0);
});

/* ── Phase 2: plugins ─────────────────────────────────────────────────── */

console.log('\nPlugin packages are checked before install');
check('path traversal is rejected', () => {
  assert.equal(safeRelativePath('../../etc/passwd'), null);
  assert.equal(safeRelativePath('/etc/passwd'), null);
  assert.equal(safeRelativePath('C:\\Windows\\system32'), null);
  assert.equal(safeRelativePath('manifest.json'), 'manifest.json');
});
check('no require or process escapes in the static scan', () => {
  const bad = scanPluginCode('const fs = require("fs"); fs.writeFileSync("/tmp/x");');
  assert.equal(bad.ok, false);
  const good = scanPluginCode('module.exports = { onEnable(ctx) { ctx.log("hi"); } };');
  assert.equal(good.ok, true);
});
check('declared permissions are cross-checked against the code', () => {
  const findings = crossCheckPermissions(['ui:slot'], ['bot:chat']);
  assert.ok(findings.some((finding) => /chat/i.test(finding.message)));
});
check('manifest with a traversal entry is refused', () => {
  const result = evaluateBundle({
    manifestSource: {
      slug: 'sneaky-one',
      name: 'Sneaky',
      version: '1.0.0',
      author: 'Anon',
      description: 'x',
      entry: '../outside.js',
      permissions: []
    },
    files: [{ path: 'index.js', content: Buffer.from('module.exports = {}') }],
    origin: 'inline'
  });
  assert.equal(result.ok, false);
});
check('a valid bundle becomes a candidate', () => {
  const result = evaluateBundle({
    manifestSource: {
      slug: 'tidy-helper',
      name: 'Tidy Helper',
      version: '0.1.0',
      author: 'Test',
      description: 'small',
      entry: 'index.js',
      permissions: ['bot:chat']
    },
    files: [{ path: 'index.js', content: Buffer.from('module.exports = { onEnable(ctx) { ctx.bot.chat("hi"); } };') }],
    origin: 'inline'
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.candidate.manifest?.slug, 'tidy-helper');
});
check('config validation respects min and max', () => {
  const manifest = {
    slug: 'cfg-check',
    name: 'Config',
    version: '1.0.0',
    author: 'Test',
    description: 'x',
    id: 'cfg-check',
    icon: 'puzzle',
    entry: 'index.js',
    permissions: [] as never[],
    config: [{ key: 'amount', label: 'Amount', type: 'number' as const, min: 2, max: 20, default: 5 }],
    ui: []
  };
  assert.equal(validateConfig(manifest, { amount: 50 }).ok, false);
  assert.equal(validateConfig(manifest, { amount: 10 }).ok, true);
  assert.deepEqual(withConfigDefaults(manifest, {}), { amount: 5 });
});
check('declarative UI drops unknown node types and undeclared buttons', () => {
  const actions = new Set(['allowed']);
  const { nodes, dropped } = sanitizeNodes(
    [
      { type: 'row', label: 'Food', value: '12' },
      { type: 'iframe', src: 'https://evil.example' },
      { type: 'button', label: 'Approve', action: 'not-declared' },
      { type: 'button', label: 'Allowed', action: 'allowed' }
    ],
    actions
  );
  assert.equal(nodes.length, 2);
  assert.equal(dropped, 2);
});

console.log('\nOfficial plugins load and run');
check('every bundled plugin validates', async () => {
  const loaded = await loadOfficialPlugins();
  assert.equal(loaded.errors.length, 0);
  assert.equal(loaded.plugins.length >= 3, true);
  for (const plugin of loaded.plugins) {
    assert.ok(plugin.permissions.length > 0);
    assert.ok(plugin.ui.length > 0);
  }
});

await checkAsync('a bundled plugin chats and draws a panel', async () => {
  const loaded = await loadOfficialPlugins();
  const health = loaded.plugins.find((plugin) => plugin.slug === 'health-guard');
  assert.ok(health, 'health-guard should be bundled');

  const events: { t: string; state?: Record<string, unknown>; text?: string }[] = [];
  const sandbox = new PluginSandbox({
    botId: 'smoke-bot',
    pluginId: health!.id,
    pluginName: health!.name,
    permissions: health!.permissions,
    code: health!.code,
    config: withConfigDefaults(health!.manifest, {}),
    configFields: health!.manifest.config,
    uiActions: new Set(health!.manifest.ui.flatMap((block) => (block.actions ?? []).map((action) => action.name))),
    initialState: {},
    host: {
      emit: (event: unknown) => events.push(event as { t: string }),
      getBotSnapshot: () => ({ online: true }),
      storage: { get: async () => null, set: async () => {}, list: async () => ({}) }
    }
  });

  await sandbox.enable();
  sandbox.handleEvent('health', { health: 20, food: 3 });
  await new Promise((resolve) => setTimeout(resolve, 60));

  const chats = events.filter((event) => event.t === 'plugin:chat');
  assert.equal(chats.length, 1);
  const state = events.filter((event) => event.t === 'plugin:state').pop();
  assert.ok(Array.isArray((state?.state as { __nodes?: unknown[] })?.__nodes));
  assert.ok(((state?.state as { __nodes?: unknown[] }).__nodes ?? []).length >= 4);
  await sandbox.disable();
});

/**
 * The product model: one codebase, two businesses.
 *
 * A hosted install sells plans and enforces the free tier. A single-tier install
 * sells nothing and withholds nothing. Both run this same file, and the only
 * difference is whether a plan can be bought.
 */
console.log('\nOne codebase, two products');
check('an install nobody told to sell has nothing to sell', () => {
  assert.equal(entitlements().selling, false);
  assert.equal(entitlements().mode, 'single-tier');
});
check('nothing to sell means nothing to withhold', () => {
  const limits = entitlements().limits({ freeCloudBotSlots: 1, freeCloudMinutesPerDay: 360, maxLocalBots: 25 });
  assert.ok(limits.freeCloudBotSlots > 1, 'a paywall nobody can pay must not apply');
  assert.ok(limits.freeCloudMinutesPerDay >= 1440, 'cloud time must not be capped without a paid tier');
  assert.equal(limits.maxLocalBots, 25, 'the local cap is a capacity decision and still applies');
});
check('a self-hosted admin is not a free user', () => {
  assert.equal(entitlements().isPro('free'), true);
});

console.log('\nPlans are only real when they can be bought');
check('selling is off by default', () => {
  assert.equal(config.billing.sellingDefault, false);
});
check('the free-upgrade demo path is off unless asked for', () => {
  assert.equal(config.billing.allowDemo, false);
});
check('an issued key is typable by a human', () => {
  // Keys are the receipt for a manual sale, so someone reads one out of a chat
  // message and types it. The alphabet leaves out the characters that get
  // mistyped when read aloud: I, O, 0 and 1.
  const key = newLicenseKey();
  assert.match(key, /^AFK-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.doesNotMatch(key.slice(4), /[IO01]/, 'a key must not contain I, O, 0 or 1');
  assert.notEqual(newLicenseKey(), key, 'two keys must not collide');
});
console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}\n`);

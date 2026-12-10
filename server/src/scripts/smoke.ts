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

console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}\n`);

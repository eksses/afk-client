/**
 * Turns socket noise into a sentence a person can act on.
 *
 * The raw code (`ENOTFOUND`, `ECONNREFUSED`) is still kept, but only in the log
 * drawer — the status line never shows it. This mirrors the server's copy so a
 * bot reads the same whether it runs on a PC or in your pocket.
 */

const NETWORK_HINTS = [
  [/ECONNREFUSED/i, 'Nothing is answering at that address. Check the server IP and port.'],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, 'That server address could not be found. Check the spelling.'],
  [/ETIMEDOUT/i, 'The server did not answer in time. It may be restarting.'],
  [/ECONNRESET|EPIPE|socket hang up/i, 'The server closed the connection. Reconnecting shortly.'],
  [/EHOSTUNREACH|ENETUNREACH|ENETDOWN/i, 'The server cannot be reached from this network.'],
  [/timeout/i, 'The server did not finish the login handshake.'],
  [/unsupported protocol|invalid protocol|version/i, 'This server runs a different Minecraft version. Set the version in the bot settings.'],
  [/too many|rate limit|throttle/i, 'The server is limiting connections. Waiting before retrying.'],
  [/offline mode|online mode|premium/i, 'This server needs a real Microsoft account, not an offline username.'],
  [/full/i, 'The server is full. It will retry when a slot frees up.']
];

const KICK_HINTS = [
  [/white[- ]?list/i, 'Kicked: this server has a whitelist. Ask the owner to add the bot.'],
  [/not authenticated|premium|online mode/i, 'Kicked: this server needs a real Microsoft account, not an offline username.'],
  [/banned/i, 'Kicked: this account is banned from the server.'],
  [/server (is )?(full|closed)/i, 'Kicked: the server is full or closed. Retrying later.'],
  [/restart/i, 'Kicked: the server is restarting. Reconnecting shortly.'],
  [/afk|idle/i, 'Kicked for being idle. Try a more active preset.'],
  [/duplicate|already (logged|connected)/i, 'Kicked: another player is using this username.'],
  [/flying|moved too quickly/i, 'Kicked by the anticheat. Try the Gentle preset.'],
  [/timed? ?out/i, 'Kicked: connection timed out. Reconnecting shortly.']
];

export function stripColors(text) {
  return String(text ?? '').replace(/§./g, '');
}

export function friendlyNetworkError(error) {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  for (const [pattern, hint] of NETWORK_HINTS) if (pattern.test(raw)) return hint;
  return 'Could not connect to the server. It may be offline or restarting.';
}

export function friendlyKickReason(reason) {
  const raw = reason || '';
  for (const [pattern, hint] of KICK_HINTS) if (pattern.test(raw)) return hint;
  const cleaned = stripColors(raw).trim();
  if (!cleaned) return 'The server disconnected the bot. Retrying shortly.';
  // Raw diagnostics belong in the log, not in a status line.
  if (/^(EXIT_CODE|ERR_|ECONN|ETIMEDOUT|ENOTFOUND|Error:)/i.test(cleaned) || /^[A-Z_]+ \d+$/.test(cleaned)) {
    return 'The server disconnected the bot. Retrying shortly.';
  }
  return `Kicked: ${cleaned.length > 140 ? `${cleaned.slice(0, 137)}…` : cleaned}`;
}

/**
 * `play.example.net`, `mc.example.net:25566`, or a bare IPv4 address.
 * Returns `{ host, port }` or null. No DNS lookups here: those happen inside
 * the protocol library, where failures are reported as friendly statuses.
 */
export function parseAddress(input, edition = 'java') {
  const defaultPort = edition === 'bedrock' ? 19132 : 25565;
  const text = String(input ?? '').trim().replace(/^minecraft:\/\//i, '').replace(/\/+$/, '');
  if (!text) return null;
  const match = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(text);
  if (!match) return null;
  const port = match[2] ? Number(match[2]) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: match[1].toLowerCase(), port };
}

const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

export function validateUsername(name) {
  const text = String(name ?? '').trim();
  if (!text) return 'Pick a Minecraft username.';
  if (!USERNAME_PATTERN.test(text)) {
    return 'Usernames are 3 to 16 characters: letters, numbers and underscore.';
  }
  return null;
}

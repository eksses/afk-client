/**
 * Translates raw socket / protocol errors and kick reasons into plain English.
 * Raw error codes are only ever kept for the developer log drawer.
 */

const NETWORK_HINTS: Array<[RegExp, string]> = [
  [/ECONNREFUSED/i, 'Nothing is answering at that address. Check the server IP and port.'],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, 'That server address could not be found. Check the spelling.'],
  [/ETIMEDOUT|ETIMEDOUT_/i, 'The server did not answer in time. It may be restarting.'],
  [/ECONNRESET|socket hang up|EPIPE/i, 'The server closed the connection. Reconnecting shortly.'],
  [/EHOSTUNREACH|ENETUNREACH/i, 'The server cannot be reached from this network.'],
  [/handshake.*timed out|timeout/i, 'The server did not finish the login handshake.'],
  [/unsupported protocol|version/i, 'This server runs a different Minecraft version. Set the version in More Options.'],
  [/too many|rate limit/i, 'The server is limiting connections. Waiting before retrying.'],
  [/password|credentials|401|403/i, 'The account was not accepted. Check the username and login password.'],
  [/white[- ]?list/i, 'This server has a whitelist. Ask the owner to add the bot username.'],
  [/full/i, 'The server is full. It will retry when a slot frees up.']
];

const KICK_HINTS: Array<[RegExp, string]> = [
  [/white[- ]?list/i, 'Kicked: this server has a whitelist. Ask the owner to add the bot.'],
  [/not authenticated|premium|online mode/i, 'Kicked: this server needs a real Microsoft account, not an offline username.'],
  [/banned/i, 'Kicked: this account is banned from the server.'],
  [/server (is )?(full|closed)/i, 'Kicked: the server is full or closed. Retrying later.'],
  [/restart/i, 'Kicked: the server is restarting. Reconnecting shortly.'],
  [/afk|idle/i, 'Kicked for being idle. Try a more active AFK preset.'],
  [/duplicate|already (logged|connected)/i, 'Kicked: another player is using this username.'],
  [/flying|moved too quickly/i, 'Kicked by the anticheat. Try the Gentle preset.'],
  [/timed? ?out/i, 'Kicked: connection timed out. Reconnecting shortly.']
];

export function friendlyNetworkError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  for (const [pattern, hint] of NETWORK_HINTS) {
    if (pattern.test(raw)) return hint;
  }
  return 'Could not connect to the server. It may be offline or restarting.';
}

export function friendlyKickReason(reason: string): string {
  const raw = reason || '';
  for (const [pattern, hint] of KICK_HINTS) {
    if (pattern.test(raw)) return hint;
  }
  const cleaned = raw.replace(/§./g, '').trim();
  if (!cleaned) return 'The server disconnected the bot. Retrying shortly.';
  // Raw diagnostics belong in the developer log, not in a status badge.
  if (/^(EXIT_CODE|ERR_|ECONN|ETIMEDOUT|ENOTFOUND|Error:)/i.test(cleaned) || /^[A-Z_]+ \d+$/.test(cleaned)) {
    return 'The server disconnected the bot. Retrying shortly.';
  }
  const short = cleaned.length > 140 ? `${cleaned.slice(0, 137)}…` : cleaned;
  return `Kicked: ${short}`;
}

/** Strips the section sign colour codes for places where plain text is needed. */
export function stripColors(text: string): string {
  return text.replace(/§./g, '');
}

/** Shows only the host part of an address for compact labels. */
export function compactAddress(host: string, port: number, edition: 'java' | 'bedrock'): string {
  const defaultPort = edition === 'bedrock' ? 19132 : 25565;
  return port === defaultPort ? host : `${host}:${port}`;
}

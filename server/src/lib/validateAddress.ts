/**
 * Turns whatever a player types into a usable server address.
 *
 * Accepts `play.example.net`, `play.example.net:25566`, `minecraft://...`,
 * or an IPv4 address. Hostnames are validated strictly so a crafted value
 * can never reach a shell or an unexpected port.
 */
export interface ParsedAddress {
  host: string;
  port: number;
}

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export function parseServerAddress(raw: string, edition: 'java' | 'bedrock', portOverride?: number | null): ParsedAddress {
  const defaultPort = edition === 'bedrock' ? 19132 : 25565;
  let value = (raw ?? '').trim().toLowerCase();
  value = value.replace(/^minecraft:\/\//, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');

  let host = value;
  let port = defaultPort;

  // Bracketed IPv6 is not something a non-technical player needs; reject politely.
  if (value.startsWith('[')) {
    throw new Error('Please enter a normal server address like play.example.net');
  }

  const lastColon = value.lastIndexOf(':');
  if (lastColon > -1 && value.indexOf(':') === lastColon) {
    const portPart = value.slice(lastColon + 1);
    if (/^\d{1,5}$/.test(portPart)) {
      host = value.slice(0, lastColon);
      port = Number(portPart);
    } else {
      throw new Error('The port must be a number, for example play.example.net:25565');
    }
  }

  if (!host) throw new Error('Please enter the server address, for example play.example.net');
  if (!IPV4.test(host) && !HOSTNAME.test(host)) {
    throw new Error('That does not look like a server address. Try something like play.example.net');
  }
  if (IPV4.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some((n) => n > 255)) throw new Error('That IP address is not valid.');
  }

  if (portOverride) {
    if (!Number.isInteger(portOverride) || portOverride < 1 || portOverride > 65535) {
      throw new Error('The port must be between 1 and 65535.');
    }
    port = portOverride;
  }

  if (port < 1 || port > 65535) throw new Error('The port must be between 1 and 65535.');

  return { host, port };
}

const USERNAME = /^[A-Za-z0-9_]{3,16}$/;

export function validateUsername(username: string): string {
  const value = (username ?? '').trim();
  if (!USERNAME.test(value)) {
    throw new Error('Usernames are 3-16 characters and use only letters, numbers and underscores.');
  }
  return value;
}

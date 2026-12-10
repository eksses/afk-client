import { randomUUID } from 'node:crypto';
import { encryptSecret } from '../lib/secrets.js';
import { compactAddress } from '../lib/friendly.js';
import { parseServerAddress, validateUsername } from '../lib/validateAddress.js';
import { BotManager } from '../engine/BotManager.js';
import type { IDataStore } from '../db/repositories.js';
import type { BotInput, BotRecord, PublicBot } from '../types.js';

export function toPublicBot(record: BotRecord, manager?: BotManager): PublicBot {
  const live = manager?.getLive(record.id) ?? null;
  const status = live?.status ?? record.status;
  return {
    id: record.id,
    name: record.name,
    edition: record.edition,
    host: record.host,
    port: record.port,
    address: compactAddress(record.host, record.port, record.edition),
    username: record.username,
    runMode: record.runMode,
    status,
    statusDetail: live?.detail ?? record.statusDetail,
    version: record.version,
    authType: record.authType,
    hasPassword: Boolean(record.passwordEnc),
    joinCommand: record.joinCommand,
    hasProxy: Boolean(record.proxyUrl),
    afkPreset: record.afkPreset,
    autoEat: record.autoEat,
    autoAuth: record.autoAuth,
    autoReconnect: record.autoReconnect,
    createdAt: record.createdAt,
    lastSeenAt: record.lastSeenAt,
    live
  };
}

export interface NormalizedBotInput {
  name: string;
  edition: 'java' | 'bedrock';
  host: string;
  port: number;
  username: string;
  runMode: 'pc' | 'cloud';
  version: string | null;
  authType: 'offline' | 'microsoft' | 'xbox';
  passwordEnc: string | null | undefined;
  joinCommand: string | null;
  proxyUrl: string | null;
  afkPreset: BotRecord['afkPreset'];
  autoEat: boolean;
  autoAuth: boolean;
  autoReconnect: boolean;
}

/**
 * Validates and normalises a create/update payload.
 * `existing` being set means this is a PATCH, so a blank password keeps the old one.
 */
export function normalizeBotInput(input: BotInput, existing?: BotRecord): NormalizedBotInput {
  const name = (input.name ?? '').trim();
  if (name.length === 0) throw new Error('Give the bot a name so you can recognise it later.');
  if (name.length < 2 || name.length > 40) {
    throw new Error('Bot names need between 2 and 40 characters.');
  }
  if (!input.edition || !['java', 'bedrock'].includes(input.edition)) {
    throw new Error('Choose Java or Bedrock edition.');
  }
  if (!input.runMode || !['pc', 'cloud'].includes(input.runMode)) {
    throw new Error('Choose where this bot should run.');
  }

  // Keep a custom port when the address itself did not change; derive it again
  // when the player edits the host (e.g. adding :25566 by hand).
  const hostUnchanged = existing && existing.host === input.host.trim().toLowerCase().replace(/^.*:\/\//, '').replace(/\/.*$/, '');
  const portHint =
    input.port === undefined || input.port === null
      ? hostUnchanged
        ? existing!.port
        : null
      : input.port;
  const { host, port } = parseServerAddress(input.host, input.edition, portHint);
  const username = validateUsername(input.username);

  const authType =
    input.authType ?? (input.edition === 'java' ? 'offline' : 'offline');
  if (!['offline', 'microsoft', 'xbox'].includes(authType)) {
    throw new Error('Unknown sign-in method.');
  }
  if (input.edition === 'java' && authType === 'xbox') {
    throw new Error('Xbox sign-in is for Bedrock only.');
  }
  if (input.edition === 'bedrock' && authType === 'microsoft') {
    throw new Error('Bedrock bots use Xbox sign-in or offline mode.');
  }

  const join = (input.joinCommand ?? '').trim();
  if (join && !join.startsWith('/')) {
    throw new Error('The join command must start with "/", for example /server survival');
  }
  if (join.length > 120) throw new Error('That join command is too long.');

  const proxy = (input.proxyUrl ?? '').trim();
  if (proxy && !/^(socks5?|https?):\/\//i.test(proxy) && !/^[\w.-]+:\d{2,5}$/.test(proxy)) {
    throw new Error('Proxy addresses look like socks5://host:1080');
  }

  const passwordEnc =
    input.password === undefined || input.password === null
      ? existing
        ? undefined // keep the stored secret
        : null
      : input.password.trim() === ''
        ? null
        : encryptSecret(input.password.trim());

  const preset = input.afkPreset ?? existing?.afkPreset ?? 'look_jump';
  if (!['look_jump', 'sneak_walk', 'auto_swing', 'still'].includes(preset)) {
    throw new Error('Unknown AFK preset.');
  }

  return {
    name,
    edition: input.edition,
    host,
    port,
    username,
    runMode: input.runMode,
    version: (input.version ?? '').trim() || null,
    authType: authType as 'offline' | 'microsoft' | 'xbox',
    passwordEnc,
    joinCommand: join || null,
    proxyUrl: proxy || null,
    afkPreset: preset,
    autoEat: input.autoEat ?? existing?.autoEat ?? true,
    autoAuth: input.autoAuth ?? existing?.autoAuth ?? true,
    autoReconnect: input.autoReconnect ?? existing?.autoReconnect ?? true
  };
}

export async function createBot(store: IDataStore, userId: string, input: BotInput): Promise<BotRecord> {
  const normalized = normalizeBotInput(input);
  const now = new Date().toISOString();
  const record: BotRecord = {
    id: randomUUID(),
    userId,
    name: normalized.name,
    edition: normalized.edition,
    host: normalized.host,
    port: normalized.port,
    username: normalized.username,
    runMode: normalized.runMode,
    status: 'offline',
    statusDetail: null,
    version: normalized.version,
    authType: normalized.authType,
    passwordEnc: normalized.passwordEnc ?? null,
    joinCommand: normalized.joinCommand,
    proxyUrl: normalized.proxyUrl,
    afkPreset: normalized.afkPreset,
    autoEat: normalized.autoEat,
    autoAuth: normalized.autoAuth,
    autoReconnect: normalized.autoReconnect,
    createdAt: now,
    updatedAt: now,
    lastSeenAt: null
  };
  return store.bots.create(record);
}

export async function updateBot(store: IDataStore, record: BotRecord, input: BotInput): Promise<BotRecord> {
  const normalized = normalizeBotInput({ ...input, name: input.name || record.name }, record);
  const patch: Partial<BotRecord> = { ...normalized };
  if (normalized.passwordEnc === undefined) delete patch.passwordEnc;
  patch.updatedAt = new Date().toISOString();
  const updated = await store.bots.update(record.id, patch);
  if (!updated) throw new Error('This bot no longer exists.');
  return updated;
}

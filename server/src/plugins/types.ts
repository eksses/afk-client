/**
 * Plugin contract shared by the sandbox, the API and the UI renderer.
 *
 * Plugin authors write plain JavaScript. They never receive `require`, `fs`,
 * `child_process`, `process` or any other host object: everything they can do
 * is listed here, gated by a declared permission the user sees before install.
 */

export const PERMISSION_CATALOG = {
  'bot:chat': {
    label: 'Send chat messages',
    detail: 'Can send messages and run in-game commands as this bot.'
  },
  'bot:movement': {
    label: 'Move and jump the bot',
    detail: 'Can jump, look around and walk in short bursts.'
  },
  'bot:events': {
    label: 'Read bot activity',
    detail: 'Can read chat, health, hunger, position and join/leave events.'
  },
  'storage:botKV': {
    label: 'Save settings for this bot',
    detail: 'A small private store, separate for every bot. Other bots cannot read it.'
  },
  'net:fetch': {
    label: 'Make web requests',
    detail: 'Can send HTTPS requests. http:// and file:// are blocked.'
  },
  'ui:slot': {
    label: 'Show a panel on the bot page',
    detail: 'Can add a card or widget to this bot’s page.'
  }
} as const;

export type Permission = keyof typeof PERMISSION_CATALOG;

export const ALL_PERMISSIONS = Object.keys(PERMISSION_CATALOG) as Permission[];

/** UI blocks a plugin can place on the bot page. */
export const UI_SLOTS = ['bot.page.panel', 'bot.page.top', 'bot.page.consoleFooter'] as const;
export type UiSlot = (typeof UI_SLOTS)[number];

export type FieldType = 'number' | 'text' | 'password' | 'boolean' | 'select' | 'url';

export interface ConfigField {
  key: string;
  label: string;
  type: FieldType;
  default?: string | number | boolean;
  hint?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  required?: boolean;
}

export interface UiBlockDescriptor {
  id: string;
  title: string;
  slot: UiSlot;
  icon?: string;
  /** Buttons the block can send. Declared up front so the host can validate. */
  actions?: { name: string; label: string; icon?: string; variant?: 'primary' | 'secondary' }[];
}

export interface PluginManifest {
  id: string;
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  entry: string;
  permissions: Permission[];
  config: ConfigField[];
  ui: UiBlockDescriptor[];
  homepage?: string;
  license?: string;
  checksum?: string;
  minAppVersion?: string;
}

export type PluginSourceType = 'official' | 'community' | 'upload' | 'url';

export interface PluginRecord {
  id: string;
  slug: string;
  name: string;
  version: string;
  sourceType: PluginSourceType;
  repoUrl: string | null;
  verified: boolean;
  manifest: PluginManifest;
  code: string;
  permissions: Permission[];
  ui: UiBlockDescriptor[];
  checksum: string;
  installedAt: string;
  /** null = available to every account on this installation (official plugins) */
  ownerUserId: string | null;
}

export interface RepositoryRecord {
  id: string;
  name: string;
  url: string;
  type: 'official' | 'community';
  enabled: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  pluginCount: number;
  isBuiltIn: boolean;
  /** null = shared with the whole installation (the built-in catalogue). */
  ownerUserId: string | null;
}

export interface BotPluginRecord {
  id: string;
  botId: string;
  pluginId: string;
  enabled: boolean;
  config: Record<string, unknown>;
  runtimeState: 'active' | 'disabled' | 'errored' | 'idle';
  lastError: string | null;
  updatedAt: string;
}

/** A repository index file (`registry.json`). */
export interface RegistryIndex {
  name: string;
  description?: string;
  plugins: RegistryEntry[];
}

export interface RegistryEntry {
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  /** Relative to the registry URL. */
  manifest: string;
  checksum?: string;
}

// ─── Declarative UI ────────────────────────────────────────────────────

/**
 * A tiny, closed set of nodes. The renderer maps each one to a React
 * component, so no HTML or script can ever come from a plugin.
 * Text may contain {{state.key}} placeholders, which are interpolated as text.
 */
export type UiNode =
  | { type: 'row'; label: string; value: string; tone?: 'default' | 'live' | 'wait' | 'stop' }
  | { type: 'text'; value: string; muted?: boolean }
  | { type: 'badge'; label: string; value?: string; tone?: 'default' | 'live' | 'wait' | 'stop' }
  | { type: 'progress'; label: string; value: number | string; max?: number; tone?: 'default' | 'live' | 'wait' | 'stop' }
  | { type: 'divider' }
  | { type: 'list'; items: { label: string; detail?: string; value?: string }[]; empty?: string }
  | { type: 'button'; label: string; action: string; variant?: 'primary' | 'secondary'; confirm?: string }
  | { type: 'stat'; label: string; value: string; hint?: string };

export interface UiBlockState {
  [key: string]: string | number | boolean | null;
}

// ─── Sandbox protocol ─────────────────────────────────────────────────

export interface SandboxPluginSource {
  pluginId: string;
  botId: string;
  name: string;
  code: string;
  permissions: Permission[];
  config: Record<string, unknown>;
  /** Initial state declared by the manifest UI block. */
  initialState: UiBlockState;
}

export type SandboxCommand =
  | { t: 'plugin:load'; source: SandboxPluginSource }
  | { t: 'plugin:enable' }
  | { t: 'plugin:disable' }
  | { t: 'plugin:unload' }
  | { t: 'plugin:config'; config: Record<string, unknown> }
  | { t: 'plugin:action'; action: string; payload?: unknown; requestId: string }
  | { t: 'plugin:event'; name: string; payload: unknown };

export type SandboxEvent =
  | { t: 'plugin:state'; pluginId: string; state: UiBlockState }
  | { t: 'plugin:log'; pluginId: string; level: 'info' | 'warn' | 'error'; message: string }
  | { t: 'plugin:error'; pluginId: string; message: string; autoDisabled: boolean }
  | { t: 'plugin:actionResult'; pluginId: string; requestId: string; ok: boolean; error?: string }
  | { t: 'plugin:chat'; pluginId: string; text: string }
  | { t: 'plugin:movement'; pluginId: string; kind: 'jump' | 'look' | 'walk'; value?: unknown };

/**
 * Plugin types shared with the server's plugin API.
 *
 * Declarative UI only: a plugin can send rows, badges, progress bars, lists,
 * text and buttons. Nothing here can carry HTML, styles or a URL, so the
 * renderer is a fixed set of components rather than an interpreter.
 */

export type PluginTone = 'default' | 'live' | 'wait' | 'stop';

export type PluginNode =
  | { type: 'row'; label: string; value: string; tone?: PluginTone }
  | { type: 'text'; value: string; muted?: boolean }
  | { type: 'badge'; label: string; value?: string; tone?: PluginTone }
  | { type: 'progress'; label: string; value: number | string; max?: number; tone?: PluginTone }
  | { type: 'divider' }
  | { type: 'list'; items: { label: string; detail?: string; value?: string }[]; empty?: string }
  | { type: 'button'; label: string; action: string; variant?: 'primary' | 'secondary'; confirm?: string }
  | { type: 'stat'; label: string; value: string; hint?: string };

export type ConfigFieldType = 'number' | 'text' | 'password' | 'boolean' | 'select' | 'url';

export interface PluginConfigField {
  key: string;
  label: string;
  type: ConfigFieldType;
  default?: string | number | boolean;
  hint?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  required?: boolean;
}

export interface PluginPermission {
  key: string;
  label: string;
  detail: string;
}

export interface PluginUiBlock {
  id: string;
  title: string;
  slot: string;
  icon?: string;
  actions?: { name: string; label: string; icon?: string; variant?: 'primary' | 'secondary' }[];
}

/** A plugin installed for this account. */
export interface InstalledPlugin {
  id: string;
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  sourceType: 'official' | 'community' | 'upload' | 'url';
  verified: boolean;
  installedAt: string;
  owned: boolean;
  permissions: PluginPermission[];
  config: PluginConfigField[];
  ui: PluginUiBlock[];
  bindings: number;
}

/** A plugin switched on (or available) for one bot. */
export interface BotPlugin {
  id: string;
  pluginId: string;
  slug: string;
  name: string;
  version: string;
  icon: string;
  description: string;
  sourceType: InstalledPlugin['sourceType'];
  verified: boolean;
  enabled: boolean;
  runtimeState: 'active' | 'disabled' | 'errored' | 'idle';
  lastError: string | null;
  config: Record<string, unknown>;
  configFields: PluginConfigField[];
  ui: PluginUiBlock[];
  state: Record<string, unknown> | null;
  nodes: PluginNode[];
}

export interface AvailablePlugin {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  version: string;
  permissions: PluginPermission[];
  installed: boolean;
}

export interface BotPluginsResponse {
  running: boolean;
  plugins: BotPlugin[];
  available: AvailablePlugin[];
}

export interface PluginRepository {
  id: string;
  name: string;
  url: string;
  type: 'official' | 'community';
  enabled: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  pluginCount: number;
  isBuiltIn: boolean;
}

export interface CatalogueEntry {
  slug: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  manifest: string;
  checksum?: string;
}

export interface PluginCatalogue {
  name: string;
  description?: string;
  plugins: CatalogueEntry[];
}

/** The permission review returned before an install is saved. */
export interface PluginReview {
  manifest: {
    slug: string;
    name: string;
    version: string;
    author: string;
    description: string;
    icon: string;
  };
  permissions: PluginPermission[];
  warnings: string[];
  checksum: string;
  size: number;
  origin: { origin: 'archive' | 'url' | 'inline'; url?: string };
}

export interface PluginStreamEvent {
  t: string;
  pluginId: string;
  state?: Record<string, unknown>;
  level?: string;
  message?: string;
  text?: string;
  autoDisabled?: boolean;
  requestId?: string;
  ok?: boolean;
  error?: string;
}

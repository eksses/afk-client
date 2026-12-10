import type { Bot, ChatLine, PlanCard, Quota, ServerStatus, Template, User } from './types';
import type {
  BotPluginsResponse,
  InstalledPlugin,
  PluginCatalogue,
  PluginNode,
  PluginRepository,
  PluginReview
} from './plugins';

/**
 * API client. Same code path for browser, PWA, Tauri and Capacitor.
 * Base URL comes from VITE_API_URL when the app is not served by the API.
 */
const RAW_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';
export const API_BASE = RAW_BASE;

const TOKEN_KEY = 'afk.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set('content-type', 'application/json');
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api${path}`, { ...options, headers });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const data = text ? safeJson(text) : null;

  if (!response.ok) {
    const message = (data as { error?: string })?.error ?? 'Something went wrong. Please try again.';
    throw new ApiError(message, response.status, (data as { code?: string })?.code);
  }

  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface BotInput {
  name: string;
  edition: 'java' | 'bedrock';
  host: string;
  port?: number | null;
  username: string;
  runMode: 'pc' | 'cloud';
  version?: string | null;
  authType?: 'offline' | 'microsoft' | 'xbox';
  password?: string | null;
  joinCommand?: string | null;
  proxyUrl?: string | null;
  afkPreset?: string | null;
  autoEat?: boolean | null;
  autoAuth?: boolean | null;
  autoReconnect?: boolean | null;
}

export const api = {
  serverInfo: () => request<{ mode: string; billingEnabled: boolean; version: string }>('/auth/server-info'),

  signup: (body: { email: string; password: string; displayName: string }) =>
    request<{ token: string; user: User }>('/auth/signup', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  me: () => request<{ user: User }>('/auth/me'),
  updateMe: (body: { displayName?: string; currentPassword?: string; newPassword?: string }) =>
    request<{ user: User }>('/auth/me', { method: 'PATCH', body: JSON.stringify(body) }),

  status: () => request<ServerStatus>('/status'),
  pingServer: (body: { host: string; edition: 'java' | 'bedrock'; port?: number | null }) =>
    request<{
      reachable: boolean;
      latencyMs?: number;
      version?: string | null;
      players?: { online: number; max: number };
      motd?: string;
      note?: string;
      unverified?: boolean;
    }>('/ping', { method: 'POST', body: JSON.stringify(body) }),
  versions: () => request<{ versions: string[] }>('/versions'),
  templates: () => request<{ templates: Template[] }>('/templates'),

  listBots: () => request<{ bots: Bot[]; quota: Quota }>('/bots'),
  getBot: (id: string) => request<{ bot: Bot }>(`/bots/${id}`),
  createBot: (body: BotInput) => request<{ bot: Bot }>('/bots', { method: 'POST', body: JSON.stringify(body) }),
  updateBot: (id: string, body: Partial<BotInput>) =>
    request<{ bot: Bot }>(`/bots/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteBot: (id: string) => request<{ ok: true }>(`/bots/${id}`, { method: 'DELETE' }),
  startBot: (id: string) => request<{ ok: true; bot: Bot }>(`/bots/${id}/start`, { method: 'POST' }),
  stopBot: (id: string) => request<{ ok: true; bot: Bot }>(`/bots/${id}/stop`, { method: 'POST' }),
  sendChat: (id: string, message: string) =>
    request<{ ok: true; line: ChatLine }>(`/bots/${id}/chat`, { method: 'POST', body: JSON.stringify({ message }) }),
  chatHistory: (id: string, limit = 120) => request<{ lines: ChatLine[] }>(`/bots/${id}/chat?limit=${limit}`),
  logs: (id: string) => request<{ logs: string[] }>(`/bots/${id}/logs`),
  testMessage: (id: string, message: string) =>
    request<{ reply: string; online: boolean }>(`/bots/${id}/test`, {
      method: 'POST',
      body: JSON.stringify({ message })
    }),

  plans: () => request<{ billingEnabled: boolean; plans: PlanCard[] }>('/billing/plans'),
  checkout: (provider: 'stripe' | 'lemonsqueezy' = 'stripe') =>
    request<{ url: string; demo?: boolean }>('/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ provider })
    }),
  demoActivate: () =>
    request<{ user: User; licenseKey: string }>('/billing/demo-activate', { method: 'POST', body: '{}' }),
  activateLicense: (key: string) =>
    request<{ user: User }>('/billing/license/activate', { method: 'POST', body: JSON.stringify({ key }) }),

  /* ── plugins ──────────────────────────────────────────────────────── */
  listPlugins: () =>
    request<{ plugins: InstalledPlugin[]; repositories: PluginRepository[] }>('/plugins'),
  pluginCatalogue: () => request<PluginCatalogue>('/plugins/catalogue'),
  pluginDetail: (id: string) => request<{ plugin: InstalledPlugin }>(`/plugins/${encodeURIComponent(id)}`),
  deletePlugin: (id: string, force = false) =>
    request<{ ok: true }>(`/plugins/${encodeURIComponent(id)}${force ? '?force=1' : ''}`, { method: 'DELETE' }),

  /** First call returns the permission review; pass confirm to save it. */
  installPluginFile: (archive: string, confirmPermissions = false) =>
    request<{ review: PluginReview; needsConfirmation?: boolean; plugin?: InstalledPlugin; upgraded?: boolean }>(
      '/plugins/install',
      { method: 'POST', body: JSON.stringify({ archive, confirmPermissions }) }
    ),
  installPluginUrl: (url: string, checksum?: string, confirm = false) =>
    request<{ review: PluginReview; needsConfirmation?: boolean; plugin?: InstalledPlugin; upgraded?: boolean }>(
      '/plugins/install/url',
      { method: 'POST', body: JSON.stringify({ url, checksum, confirm }) }
    ),

  pluginRepositories: () => request<{ repositories: PluginRepository[] }>('/plugins/repositories'),
  addPluginRepository: (url: string) =>
    request<{ repository: PluginRepository; preview: { slug: string; name: string; description: string }[] }>(
      '/plugins/repositories',
      { method: 'POST', body: JSON.stringify({ url }) }
    ),
  syncPluginRepository: (id: string) =>
    request<{ ok: true; plugins: number }>(`/plugins/repositories/${id}/sync`, { method: 'POST' }),
  removePluginRepository: (id: string) =>
    request<{ ok: true }>(`/plugins/repositories/${id}`, { method: 'DELETE' }),
  installFromRepository: (id: string, slug: string) =>
    request<{ plugin: InstalledPlugin; review?: PluginReview; builtIn?: boolean }>(`/plugins/repositories/${id}/install`, {
      method: 'POST',
      body: JSON.stringify({ slug })
    }),

  botPlugins: (botId: string) => request<BotPluginsResponse>(`/plugins/bots/${botId}`),
  addBotPlugin: (botId: string, pluginId: string, config?: Record<string, unknown>) =>
    request<{ binding: { id: string } }>(`/plugins/bots/${botId}`, {
      method: 'POST',
      body: JSON.stringify({ pluginId, enabled: true, config })
    }),
  updateBotPlugin: (
    botId: string,
    pluginId: string,
    patch: { enabled?: boolean; config?: Record<string, unknown> }
  ) =>
    request<{ binding: { id: string } }>(`/plugins/bots/${botId}/${encodeURIComponent(pluginId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  removeBotPlugin: (botId: string, pluginId: string) =>
    request<{ ok: true }>(`/plugins/bots/${botId}/${encodeURIComponent(pluginId)}`, { method: 'DELETE' }),
  runPluginAction: (botId: string, pluginId: string, action: string, payload?: unknown) =>
    request<{ ok: true; requestId: string }>(
      `/plugins/bots/${botId}/${encodeURIComponent(pluginId)}/action`,
      { method: 'POST', body: JSON.stringify({ action, payload }) }
    ),
  pluginState: (botId: string, pluginId: string) =>
    request<{ state: Record<string, unknown> | null; nodes: PluginNode[] }>(
      `/plugins/bots/${botId}/${encodeURIComponent(pluginId)}/state`
    ),

  settings: () => request<{ settings: Record<string, string> }>('/settings'),
  saveSettings: (settings: Record<string, string>) =>
    request<{ settings: Record<string, string> }>('/settings', { method: 'PUT', body: JSON.stringify(settings) })
};

/** WebSocket URL that works behind Vite's dev proxy and in production. */
export function liveSocketUrl(token: string): string {
  if (API_BASE) {
    const url = new URL(API_BASE);
    const protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${url.host}/ws?token=${encodeURIComponent(token)}`;
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws?token=${encodeURIComponent(token)}`;
}

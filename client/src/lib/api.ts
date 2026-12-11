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

export interface SiteInfo {
  appName: string;
  allowSignups: boolean;
  maintenance: { active: boolean; message: string };
  supportEmail: string;
  loginNote: string;
  adsEnabled: boolean;
  adsense: { client: string; sidebar: string; inline: string } | null;
  sponsor: { sidebar: SponsorUnit | null; inline: SponsorUnit | null };
  emailConfigured: boolean;
  advertiseWith: string | null;
  /** False on a self-hosted install with no payment provider: there is no Pro. */
  billingEnabled: boolean;
  /** The operator opted into the free-upgrade demo path (AFK_ALLOW_DEMO=1). */
  demoBilling: boolean;
  /**
   * 'hosted' sells plans and enforces the free tier; 'single-tier' gives
   * everything away. Every screen reads this instead of guessing from a plan
   * name, so a hosted install and someone's own server are the same code.
   */
  installation: 'hosted' | 'single-tier';
  /** What a new account gets before paying. Numbers only, never usage. */
  freeTier: { cloudBotSlots: number; cloudHoursPerDay: number; localBots: number };
  /** True while the installer's bootstrap password is still in use (admins only). */
  defaultAdminPassword: boolean;
}

export interface SponsorUnit {
  id: string;
  title: string;
  body: string;
  cta: string;
  href: string;
  imageUrl: string;
  slot: 'sidebar' | 'inline';
  audience: 'free' | 'everyone';
  enabled: boolean;
}

export const api = {
  serverInfo: () =>
    request<{
      mode: string;
      billingEnabled: boolean;
      version: string;
      appName: string;
      allowSignups: boolean;
      loginNote: string;
      supportEmail: string;
    }>('/auth/server-info'),
  site: () => request<SiteInfo>('/site'),
  advertise: (body: { name: string; email: string; company?: string; message: string; budget?: string }) =>
    request<{ ok: true; delivered: boolean; note: string }>('/advertise', {
      method: 'POST',
      body: JSON.stringify(body)
    }),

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
  // No checkout: payment on this product is manual, so the only upgrade paths
  // are a key an administrator issued, or an administrator granting it directly.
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

/* ── admin ──────────────────────────────────────────────────────────── */

export interface AdminOverview {
  users: { total: number; admins: number; pro: number; paused: number; newToday: number; newThisWeek: number };
  bots: { total: number; running: number; online: number; cloud: number; local: number };
  plugins: { installed: number; bindings: number };
  usage: { cloudMinutesToday: number };
  runtime: { uptimeSeconds: number; memoryMb: number; node: string; platform: string; mode: string; isolation: string };
  email: { configured: boolean; fromEmail: string | null };
  ads: { enabled: boolean; units: number };
  security: { usingDefaultAdminPassword: boolean };
}

export interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  plan: 'free' | 'pro';
  isAdmin: boolean;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  bots: number;
  running: number;
}

export interface AdminAuditEntry {
  id: string;
  actorEmail: string;
  action: string;
  target: string | null;
  detail: string | null;
  createdAt: string;
}

export interface SmtpForm {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  username: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  hasPassword: boolean;
}

export interface AdUnitForm {
  id?: string;
  title: string;
  body: string;
  cta: string;
  href: string;
  imageUrl: string;
  slot: 'sidebar' | 'inline';
  audience: 'free' | 'everyone';
  weight: number;
  enabled: boolean;
  startAt: string;
  endAt: string;
}

export interface AdsForm {
  enabled: boolean;
  units: AdUnitForm[];
  contactEmail: string;
  contactNote: string;
  adsenseClient: string;
  adsenseSlotSidebar: string;
  adsenseSlotInline: string;
}

export interface SiteSettingsForm {
  appName: string;
  supportEmail: string;
  allowSignups: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  freeCloudMinutesPerDay: number;
  freeCloudBotSlots: number;
  maxLocalBots: number;
  defaultPlan: 'free' | 'pro';
  loginNote: string;
  /** Does this install sell plans? The owner's switch; money is manual. */
  selling: boolean;
}

/** A key an administrator issued. The record of a manual sale. */
export interface LicenseKeyRow {
  key: string;
  plan: string;
  note: string | null;
  issuedBy: string;
  issuedAt: string;
  redeemedBy: string | null;
  redeemedAt: string | null;
  revokedAt: string | null;
}

export const adminApi = {
  overview: () =>
    request<{
      overview: AdminOverview;
      appName: string;
      adminEmail: string;
      usingDefaultPassword: boolean;
      recent: AdminAuditEntry[];
    }>('/admin/overview'),
  me: () =>
    request<{
      id: string;
      email: string;
      username: string | null;
      displayName: string;
      createdAt: string;
      lastLoginAt: string | null;
      usingDefaultPassword: boolean;
    }>('/admin/me'),
  updateMe: (body: { displayName?: string; username?: string }) =>
    request<{ ok: true; username: string | null; displayName: string }>('/admin/me', {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ ok: true }>('/admin/me/password', { method: 'POST', body: JSON.stringify(body) }),
  changeEmail: (body: { email: string; password: string }) =>
    request<{ ok: true; email: string }>('/admin/me/email', { method: 'POST', body: JSON.stringify(body) }),

  users: (params: { search?: string; plan?: string; limit?: number; offset?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.search) query.set('search', params.search);
    if (params.plan) query.set('plan', params.plan);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    const suffix = query.toString();
    return request<{ users: AdminUserRow[]; total: number; limit: number; offset: number }>(
      `/admin/users${suffix ? `?${suffix}` : ''}`
    );
  },
  createUser: (body: {
    email: string;
    username?: string;
    displayName: string;
    password: string;
    plan?: 'free' | 'pro';
    isAdmin?: boolean;
  }) => request<{ user: User }>('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
  updateUser: (
    id: string,
    body: { displayName?: string; plan?: 'free' | 'pro'; isAdmin?: boolean; isActive?: boolean; password?: string }
  ) => request<{ user: User | null }>(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteUser: (id: string) => request<{ ok: true; botsRemoved: number }>(`/admin/users/${id}`, { method: 'DELETE' }),

  email: () => request<{ settings: SmtpForm }>('/admin/email'),
  saveEmail: (body: Partial<SmtpForm> & { password?: string; clearPassword?: boolean }) =>
    request<{ settings: SmtpForm }>('/admin/email', { method: 'PUT', body: JSON.stringify(body) }),
  verifyEmail: () => request<{ ok: boolean; error?: string }>('/admin/email/verify', { method: 'POST', body: '{}' }),
  testEmail: (to: string) =>
    request<{ ok: boolean; error?: string }>('/admin/email/test', { method: 'POST', body: JSON.stringify({ to }) }),

  ads: () => request<{ ads: AdsForm }>('/admin/ads'),
  saveAds: (body: Partial<AdsForm>) => request<{ ads: AdsForm }>('/admin/ads', { method: 'PUT', body: JSON.stringify(body) }),

  settings: () =>
    request<{ settings: SiteSettingsForm; smtp: SmtpForm; ads: AdsForm }>('/admin/settings'),
  saveSettings: (body: Partial<SiteSettingsForm>) =>
    request<{ settings: SiteSettingsForm }>('/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),

  audit: (limit = 50) => request<{ entries: AdminAuditEntry[] }>(`/admin/audit?limit=${limit}`),

  /** Manual sales: issue a key, revoke one, or grant Pro with no key at all. */
  licenses: () => request<{ keys: LicenseKeyRow[] }>('/admin/licenses'),
  issueLicense: (note?: string) =>
    request<{ key: LicenseKeyRow }>('/admin/licenses', {
      method: 'POST',
      body: JSON.stringify({ note, plan: 'pro' })
    }),
  revokeLicense: (key: string) =>
    request<{ ok: true }>('/admin/licenses/revoke', { method: 'POST', body: JSON.stringify({ key }) }),
  grantPro: (userId: string, note?: string) =>
    request<{ user: User }>('/admin/licenses/grant', {
      method: 'POST',
      body: JSON.stringify({ userId, note })
    }),
  diagnostics: () =>
    request<{ checks: { name: string; ok: boolean; detail: string }[]; at: string }>('/admin/diagnostics'),
  prune: () => request<{ ok: true }>('/admin/maintenance/prune', { method: 'POST', body: '{}' })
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

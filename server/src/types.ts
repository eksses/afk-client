export type Edition = 'java' | 'bedrock';
export type RunMode = 'pc' | 'cloud';
export type Plan = 'free' | 'pro';

export type BotStatus =
  | 'offline'
  | 'connecting'
  | 'online'
  | 'reconnecting'
  | 'needs_attention';

export type AfkPreset = 'look_jump' | 'sneak_walk' | 'auto_swing' | 'still';

export interface BotRecord {
  id: string;
  userId: string;
  name: string;
  edition: Edition;
  host: string;
  port: number;
  username: string;
  runMode: RunMode;
  status: BotStatus;
  statusDetail: string | null;
  version: string | null;
  authType: 'offline' | 'microsoft' | 'xbox';
  /** AES-GCM encrypted /login or /register password. Never sent to the client. */
  passwordEnc: string | null;
  joinCommand: string | null;
  proxyUrl: string | null;
  afkPreset: AfkPreset;
  autoEat: boolean;
  autoAuth: boolean;
  autoReconnect: boolean;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string | null;
}

/** Shape returned to the browser: no secrets, no raw protocol noise. */
export interface PublicBot {
  id: string;
  name: string;
  edition: Edition;
  host: string;
  port: number;
  address: string;
  username: string;
  runMode: RunMode;
  status: BotStatus;
  statusDetail: string | null;
  version: string | null;
  authType: 'offline' | 'microsoft' | 'xbox';
  hasPassword: boolean;
  joinCommand: string | null;
  hasProxy: boolean;
  afkPreset: AfkPreset;
  autoEat: boolean;
  autoAuth: boolean;
  autoReconnect: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  live: BotLiveState | null;
}

export interface BotLiveState {
  status: BotStatus;
  detail: string | null;
  health: number | null;
  food: number | null;
  position: { x: number; y: number; z: number } | null;
  playersOnline: number;
  sessionStartedAt: string | null;
  reconnects: number;
}

export interface ChatLine {
  id: string;
  botId: string;
  kind: 'chat' | 'system' | 'action';
  sender: string;
  message: string;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  email: string;
  /** Sign-in name. Defaults to the part of the email before the @. */
  username: string | null;
  displayName: string;
  passwordHash: string;
  plan: Plan;
  licenseKey: string | null;
  createdAt: string;
  /** Installations can have more than one admin; the first is created at boot. */
  isAdmin: boolean;
  /** False = sign-in blocked by an admin. */
  isActive: boolean;
  /** Set once an admin has changed the bootstrap password. */
  adminPasswordChangedAt: string | null;
  lastLoginAt: string | null;
}

export interface PublicUser {
  id: string;
  email: string;
  username: string | null;
  displayName: string;
  plan: Plan;
  isPro: boolean;
  createdAt: string;
  isAdmin: boolean;
  lastLoginAt: string | null;
}

export interface SessionEvent {
  id: string;
  botId: string;
  userId: string;
  kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect' | 'chat';
  message: string;
  createdAt: string;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  plan: Plan;
  status: 'active' | 'canceled' | 'past_due' | 'trialing';
  /**
   * How this plan was granted. Payment here is manual, so there are two honest
   * answers: an administrator granted it, or a licence key was redeemed.
   * 'stripe' and 'lemonsqueezy' are gone with the checkout they belonged to.
   */
  provider: 'admin' | 'license';
  providerRef: string | null;
  currentPeriodEnd: string | null;
  createdAt: string;
}

export interface QuotaSnapshot {
  mode: 'local' | 'cloud';
  cloudBotSlots: number;
  cloudBotsUsed: number;
  minutesUsedToday: number;
  minutesLimit: number | null;
  unlimited: boolean;
  resetsAt: string;
}

export interface BotInput {
  name: string;
  edition: Edition;
  host: string;
  port?: number | null;
  username: string;
  runMode: RunMode;
  version?: string | null;
  authType?: 'offline' | 'microsoft' | 'xbox';
  password?: string | null;
  joinCommand?: string | null;
  proxyUrl?: string | null;
  afkPreset?: AfkPreset;
  autoEat?: boolean;
  autoAuth?: boolean;
  autoReconnect?: boolean;
}

export interface DbInfo {
  mode: 'local' | 'cloud';
  relational: string;
  history: string;
  fallback: boolean;
  note: string;
}

/** Message sent by the engine to subscribers. */
export type EngineEvent =
  | { type: 'status'; status: BotStatus; detail: string | null }
  | { type: 'chat'; line: ChatLine }
  | { type: 'vitals'; health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }
  | { type: 'session'; kind: SessionEvent['kind']; message: string };

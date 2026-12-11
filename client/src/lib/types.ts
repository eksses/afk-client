export type Edition = 'java' | 'bedrock';
export type RunMode = 'pc' | 'cloud';
export type Plan = 'free' | 'pro';

export type BotStatus = 'offline' | 'connecting' | 'online' | 'reconnecting' | 'needs_attention';

export type AfkPreset = 'look_jump' | 'sneak_walk' | 'auto_swing' | 'still';

export interface LiveState {
  status: BotStatus;
  detail: string | null;
  health: number | null;
  food: number | null;
  position: { x: number; y: number; z: number } | null;
  playersOnline: number;
  sessionStartedAt: string | null;
  reconnects: number;
}

export interface Bot {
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
  live: LiveState | null;
}

export interface User {
  id: string;
  email: string;
  /** Sign-in name; defaults to the part of the email before the @. */
  username: string | null;
  displayName: string;
  plan: Plan;
  isPro: boolean;
  createdAt: string;
  isAdmin: boolean;
  lastLoginAt: string | null;
}

export interface ChatLine {
  id: string;
  botId: string;
  kind: 'chat' | 'system' | 'action';
  sender: string;
  message: string;
  createdAt: string;
}

export interface Quota {
  mode: 'local' | 'cloud';
  cloudBotSlots: number;
  cloudBotsUsed: number;
  minutesUsedToday: number;
  minutesLimit: number | null;
  unlimited: boolean;
  resetsAt: string;
}

export interface ServerStatus {
  ok: boolean;
  /**
   * The version this server is actually running, read from the build on disk.
   *
   * Optional because a server a few versions behind will not send it, and the
   * About panel falls back rather than claiming a version it does not know.
   */
  version?: string | null;
  uptimeSeconds: number;
  runtime: {
    node: string;
    platform: string;
    botsRunning: number;
    isolation: string;
    memoryMb: number;
  };
  database: {
    mode: 'local' | 'cloud';
    relational: string;
    history: string;
    fallback: boolean;
    note: string;
  };
  hosting: {
    mode: 'local' | 'cloud';
    modes: { id: 'pc' | 'cloud'; name: string; available: boolean; detail: string }[];
  };
  billingEnabled: boolean;
}

export interface Template {
  id: string;
  name: string;
  blurb: string;
  edition: Edition;
  icon: string;
  config: {
    afkPreset?: AfkPreset;
    autoReconnect?: boolean;
    autoEat?: boolean;
    autoAuth?: boolean;
    joinCommand?: string | null;
  };
}

export interface PlanCard {
  id: 'free' | 'pro';
  name: string;
  priceLabel: string;
  period: string;
  tagline: string;
  features: string[];
}

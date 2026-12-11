import { config } from '../config.js';
import type { Database } from '../db/index.js';
import type { Plan } from '../types.js';

/**
 * Installation settings the admin panel edits.
 *
 * Stored as JSON rows in `app_settings` rather than environment variables, so a
 * self-hosted install can change limits, ads and the product name without a
 * restart or a redeploy. Defaults come from the environment on first read.
 */

export const AD_SLOTS = ['sidebar', 'inline'] as const;

export interface AdUnit {
  id: string;
  title: string;
  body: string;
  cta: string;
  href: string;
  imageUrl: string;
  slot: (typeof AD_SLOTS)[number];
  /** Free accounts only, or everyone including Pro. */
  audience: 'free' | 'everyone';
  weight: number;
  enabled: boolean;
  startAt: string;
  endAt: string;
}

export interface AdConfig {
  enabled: boolean;
  units: AdUnit[];
  contactEmail: string;
  contactNote: string;
  /** Optional AdSense client id, e.g. ca-pub-1234567890123456 */
  adsenseClient: string;
  adsenseSlotSidebar: string;
  adsenseSlotInline: string;
}

export interface SiteConfig {
  appName: string;
  supportEmail: string;
  allowSignups: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  freeCloudMinutesPerDay: number;
  freeCloudBotSlots: number;
  maxLocalBots: number;
  defaultPlan: Plan;
  /** Shown on the login screen, optional. */
  loginNote: string;
  /**
   * Does this install sell plans, and enforce the free tier?
   *
   * The owner's decision, stored here rather than derived from environment
   * variables, so it can be changed from the admin panel without a restart and
   * cannot be half-configured. Money is manual: a key issued in the console is
   * the record of a sale.
   */
  selling: boolean;
}

export const SITE_DEFAULTS: SiteConfig = {
  appName: config.appName,
  supportEmail: '',
  allowSignups: true,
  maintenanceMode: false,
  maintenanceMessage: 'This server is being updated. Bots that are already running stay online.',
  freeCloudMinutesPerDay: config.quota.freeCloudMinutesPerDay,
  freeCloudBotSlots: config.quota.freeCloudBotSlots,
  maxLocalBots: config.engine.maxLocalBots,
  defaultPlan: 'free',
  loginNote: '',
  selling: config.billing.sellingDefault
};

export const AD_DEFAULTS: AdConfig = {
  enabled: false,
  units: [],
  contactEmail: '',
  contactNote: 'Sponsor cards are quiet, fixed height, and never block the page.',
  adsenseClient: '',
  adsenseSlotSidebar: '',
  adsenseSlotInline: ''
};

export const SITE_KEY = 'site.config';
export const AD_KEY = 'ads.config';

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

export async function readSite(db: Database): Promise<SiteConfig> {
  const saved = parseJson<Partial<SiteConfig>>((await db.store.admin?.settings.get(SITE_KEY)) ?? null);
  return saved ? { ...SITE_DEFAULTS, ...saved } : { ...SITE_DEFAULTS };
}

export async function readAds(db: Database): Promise<AdConfig> {
  const saved = parseJson<Partial<AdConfig>>((await db.store.admin?.settings.get(AD_KEY)) ?? null);
  return saved ? { ...AD_DEFAULTS, ...saved } : { ...AD_DEFAULTS };
}

/** Units that are live right now, for one audience. */
export function liveUnits(ads: AdConfig, plan: Plan, slot?: AdUnit['slot']): AdUnit[] {
  if (!ads.enabled) return [];
  const now = Date.now();
  return ads.units.filter((unit) => {
    if (!unit.enabled) return false;
    if (slot && unit.slot !== slot) return false;
    if (unit.audience === 'free' && plan === 'pro') return false;
    if (unit.startAt && Date.parse(unit.startAt) > now) return false;
    if (unit.endAt && Date.parse(unit.endAt) < now) return false;
    return true;
  });
}

/** Weighted pick, so several sponsors can share a slot fairly. */
export function pickUnit(units: AdUnit[]): AdUnit | null {
  if (!units.length) return null;
  const total = units.reduce((sum, unit) => sum + Math.max(1, unit.weight), 0);
  let roll = Math.random() * total;
  for (const unit of units) {
    roll -= Math.max(1, unit.weight);
    if (roll <= 0) return unit;
  }
  return units[units.length - 1] ?? null;
}

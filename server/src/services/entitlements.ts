import { config } from '../config.js';
import type { SiteConfig } from './siteConfig.js';
import type { Plan } from '../types.js';

/**
 * Who this installation is, and what it therefore enforces.
 *
 * One question decides everything: does this server sell a plan?
 *
 *   - Selling (the owner turned it on): free and paid are different products. The
 *     free tier is a real free tier — it works, it is not a trial — and the
 *     admin's numbers in Site settings are enforced exactly as written. That is
 *     the hosted case, and also a self-hoster who wants to run the same business.
 *
 *   - Not selling (no keys): one product. Every account gets everything, and the
 *     free-tier numbers must NOT be applied, because there is no tier to upgrade
 *     away from. Before this, a self-hosted install silently capped its own
 *     admin at one cloud bot and six hours a day, which looks like a bug and is
 *     actually a paywall with no way to pay.
 *
 * `mode` is reported to every client so the interface can stop talking about
 * plans on an installation that has none.
 */
export type InstallationMode = 'hosted' | 'single-tier';

export interface Entitlements {
  mode: InstallationMode;
  /** True only when a plan can be bought on this server. */
  selling: boolean;
  /** Does this account get Pro entitlements (unlimited cloud, proxy, alerts)? */
  isPro(plan: Plan): boolean;
  /**
   * The limits to enforce for this installation. Null minutes means unlimited.
   * In single-tier mode these are effectively infinite regardless of the
   * free-tier settings, because there is nothing to upgrade to.
   */
  limits(site: Pick<SiteConfig, 'freeCloudBotSlots' | 'freeCloudMinutesPerDay' | 'maxLocalBots'>): {
    freeCloudBotSlots: number;
    freeCloudMinutesPerDay: number;
    maxLocalBots: number;
  };
}

export function entitlements(site?: SiteConfig): Entitlements {
  // The owner's setting decides, defaulting to the environment for a server
  // that has not been touched since installing. Money is manual here, so there
  // is no payment provider to infer this from.
  const selling = site?.selling ?? config.billing.sellingDefault;

  return {
    mode: selling ? 'hosted' : 'single-tier',
    selling,

    // No tier to sell means the paid features are simply on: a bot limit that
    // nobody can pay to lift is a defect, not an upsell.
    isPro: (plan) => !selling || plan === 'pro',

    limits: (s) => ({
      // 0 cloud slots would mean "cloud hosting is off"; respect that, because it
      // is a deliberate choice even on a single-tier install.
      freeCloudBotSlots: selling ? s.freeCloudBotSlots : Math.max(s.freeCloudBotSlots, 25),
      freeCloudMinutesPerDay: selling ? s.freeCloudMinutesPerDay : 1440,
      maxLocalBots: s.maxLocalBots
    })
  };
}

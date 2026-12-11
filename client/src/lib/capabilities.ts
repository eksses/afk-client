import type { User } from './types';

/**
 * What the signed-in account is allowed to see and do.
 *
 * The server is the gate — `requireAdmin` re-reads the admin flag from the
 * database on every request, so nothing here is a security boundary. This
 * exists so the *interface* stops asking the same questions in ten places and
 * getting ten slightly different answers. Components ask a capability, not
 * `user.isAdmin`, and a new rule lands in one file.
 *
 * Two rules that matter:
 *
 *  - Admin means every admin capability, plus nothing about anyone's bots:
 *    an administrator runs the installation, not other people's play sessions.
 *  - Paid features exist only when a paid tier does. With no payment provider
 *    configured the install is single-tier, and Pro features are simply on.
 */
export interface Capabilities {
  /** Can open the admin panel at all. */
  isAdmin: boolean;

  /** Manage accounts: create, promote, suspend, reset a password. */
  canManageUsers: boolean;
  /** Change installation settings, maintenance mode, sign-ups. */
  canManageServer: boolean;
  /** Sponsors and ad slots. */
  canManageSponsors: boolean;
  /** Read the audit log. */
  canReadAudit: boolean;
  /** Mail server configuration — SMTP credentials never leave the server. */
  canConfigureEmail: boolean;
  /** The demo upgrade path, when the operator has explicitly allowed it. */
  canUseDemoUpgrade: boolean;

  /** This installation sells a plan, so "upgrade" is a real thing to offer. */
  showBilling: boolean;
  /** The operator explicitly allowed the free-upgrade demo (AFK_ALLOW_DEMO=1). */
  demoAllowed: boolean;
  /** This account has the paid plan (or there is only one tier, so it gets it). */
  isPaid: boolean;
  /** Pro-only controls: SOCKS5 per bot, sponsor-free layout, cloud slots. */
  canUsePaidFeatures: boolean;
  /** Show sponsor slots. A single-tier install shows none: nobody can pay them away. */
  showSponsors: boolean;

  /** One line for the account row: what to call this account in the interface. */
  roleLabel: string;
}

export interface CapabilityInput {
  user: User | null;
  /** `site.billingEnabled` — does a plan exist on this server at all. */
  billingEnabled: boolean;
  /** 'hosted' enforces the free tier; 'single-tier' gives everything away. */
  installation?: 'hosted' | 'single-tier';
  /** Paid features are on everywhere when there is no tier to sell. */
  singleTier: boolean;
  /** `site.demoBilling` — the operator opted in to the demo upgrade path. */
  demoAllowed?: boolean;
}

export function capabilitiesFor({
  user,
  billingEnabled,
  installation,
  singleTier,
  demoAllowed = false
}: CapabilityInput): Capabilities {
  // The server's word beats the boolean: a hosted install that has not loaded
  // its selling switch yet is still not a "free for everything" server.
  const hosted = installation ? installation === 'hosted' : billingEnabled;
  const isAdmin = Boolean(user?.isAdmin);
  // A hosted install honours the plan. A single-tier install has nothing to
  // withhold, so every paid feature is simply on for everyone.
  const isPaid = singleTier || Boolean(user?.isPro);

  return {
    isAdmin,

    canManageUsers: isAdmin,
    canManageServer: isAdmin,
    canManageSponsors: isAdmin,
    canReadAudit: isAdmin,
    canConfigureEmail: isAdmin,
    // Both conditions, and the second one is the important one: the server must
    // have said yes. "No payment provider" alone used to mean "anyone can have
    // Pro for free", which is how a self-hosted install shipped a paid tier.
    canUseDemoUpgrade: !hosted && demoAllowed,

    showBilling: hosted,
    demoAllowed: !hosted && demoAllowed,
    isPaid,
    canUsePaidFeatures: isPaid,
    // No tier means no upgrade, so a sponsor card would be an ad with no escape.
    showSponsors: !singleTier,

    roleLabel: isAdmin ? 'Administrator' : singleTier ? 'Full access' : isPaid ? 'Pro' : 'Free'
  };
}

/** Convenience for the common "is this Pro thing available to me" question. */
export function paidFeature<T>(caps: Capabilities, value: T, fallback: T): T {
  return caps.canUsePaidFeatures ? value : fallback;
}

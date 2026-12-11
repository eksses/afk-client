import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { capabilitiesFor, type Capabilities } from '../lib/capabilities';
import { useAuth } from './AuthContext';
import { useSite } from './SiteContext';

/**
 * The capabilities of the signed-in account, computed once per render of the
 * shell and shared. Components that used to reach for `user.isPro` or
 * `user.isAdmin` ask for a capability instead, so the product has one answer to
 * "who is this account and what may they see" rather than a dozen.
 */
const CapabilityContext = createContext<Capabilities | null>(null);

export function CapabilityProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { site } = useSite();

  const value = useMemo<Capabilities>(
    () =>
      capabilitiesFor({
        user,
        billingEnabled: Boolean(site.billingEnabled),
        installation: site.installation,
        singleTier: site.installation ? site.installation === 'single-tier' : !site.billingEnabled,
        demoAllowed: Boolean(site.demoBilling)
      }),
    [user, site.billingEnabled, site.installation, site.demoBilling]
  );

  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>;
}

export function useCapabilities(): Capabilities {
  const value = useContext(CapabilityContext);
  if (!value) throw new Error('useCapabilities must be used inside CapabilityProvider');
  return value;
}

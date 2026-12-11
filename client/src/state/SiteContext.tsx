import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, type SiteInfo } from '../lib/api';

/**
 * Installation settings, fetched once and shared.
 *
 * The admin panel can rename the product, close signups, put the server into
 * maintenance and switch sponsor cards on or off. This context is where the
 * shell learns that, so no component needs its own copy or its own request.
 */

const FALLBACK: SiteInfo = {
  appName: 'AFK Studio',
  allowSignups: true,
  maintenance: { active: false, message: '' },
  supportEmail: '',
  loginNote: '',
  adsEnabled: false,
  adsense: null,
  sponsor: { sidebar: null, inline: null },
  emailConfigured: false,
  advertiseWith: null,
  // Until the server says otherwise, assume the honest default for a
  // self-hosted box: one tier, nothing to buy. A missing field must never
  // resurrect an upgrade prompt.
  billingEnabled: false,
  demoBilling: false,
  installation: 'single-tier',
  freeTier: { cloudBotSlots: 1, cloudHoursPerDay: 6, localBots: 25 },
  defaultAdminPassword: false
};

interface SiteValue {
  site: SiteInfo;
  loading: boolean;
  refresh(): Promise<void>;
}

const SiteContext = createContext<SiteValue | null>(null);

export function SiteProvider({ children }: { children: ReactNode }) {
  const [site, setSite] = useState<SiteInfo>(FALLBACK);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const next = await api.site();
      setSite(next);
    } catch {
      // A public endpoint failing means the API is down; keep the fallback so
      // the shell still renders with sensible copy.
      setSite((current) => current);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Re-read after sign-in: sponsor units depend on the plan.
    if (getToken()) void refresh();
  }, [refresh]);

  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  // Keep the browser tab in step with the admin-set product name.
  useEffect(() => {
    document.title = site.appName;
  }, [site.appName]);

  const value = useMemo<SiteValue>(() => ({ site, loading, refresh }), [site, loading, refresh]);

  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>;
}

export function useSite(): SiteValue {
  const value = useContext(SiteContext);
  if (!value) throw new Error('useSite must be used inside SiteProvider');
  return value;
}

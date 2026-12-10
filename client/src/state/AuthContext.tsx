import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, getToken, setToken } from '../lib/api';
import type { User } from '../lib/types';

interface AuthValue {
  user: User | null;
  loading: boolean;
  billingEnabled: boolean;
  login(email: string, password: string): Promise<void>;
  signup(email: string, password: string, displayName: string): Promise<void>;
  logout(): void;
  refresh(): Promise<void>;
  setUser(user: User): void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [billingEnabled, setBillingEnabled] = useState(false);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUserState(null);
      setLoading(false);
      return;
    }
    try {
      const { user: fresh } = await api.me();
      setUserState(fresh);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setToken(null);
      setUserState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api
      .serverInfo()
      .then((info) => setBillingEnabled(info.billingEnabled))
      .catch(() => setBillingEnabled(false));
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.login({ email, password });
    setToken(result.token);
    setUserState(result.user);
  }, []);

  const signup = useCallback(async (email: string, password: string, displayName: string) => {
    const result = await api.signup({ email, password, displayName });
    setToken(result.token);
    setUserState(result.user);
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUserState(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      billingEnabled,
      login,
      signup,
      logout,
      refresh,
      setUser: setUserState
    }),
    [user, loading, billingEnabled, login, signup, logout, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

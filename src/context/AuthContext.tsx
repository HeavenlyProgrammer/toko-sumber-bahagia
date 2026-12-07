import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { Role } from '../shared/rbac';
import type { PricingRules } from '../shared/pricing';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  avatarUrl: string | null;
}

export interface StoreSettings {
  storeName: string;
  address: string;
  phone: string;
  ppnBps: number;
  maxManualDiscountBps: number;
  timezone: string;
  updatedAt?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  store: StoreSettings | null;
  pricingRules: PricingRules | null;
  unreadNotifications: number;
  needsSetup: boolean;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  setupOwner: (setupToken: string, password: string, supervisorPin: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [store, setStore] = useState<StoreSettings | null>(null);
  const [pricingRules, setPricingRules] = useState<PricingRules | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    try {
      const status = await apiFetch<{
        authenticated: boolean;
        needsSetup: boolean;
        store: StoreSettings;
        user?: AuthUser;
        pricingRules?: PricingRules;
        unreadNotifications?: number;
      }>('/api/auth/status');

      setStore(status.store);
      if (status.authenticated && status.user) {
        setUser(status.user);
        setPricingRules(status.pricingRules ?? null);
        setUnreadNotifications(status.unreadNotifications ?? 0);
        setNeedsSetup(false);
      } else {
        setUser(null);
        setPricingRules(null);
        setUnreadNotifications(0);
        setNeedsSetup(Boolean(status.needsSetup));
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiFetch<{ user: AuthUser; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      await refreshSession();
    },
    [refreshSession],
  );

  const setupOwner = useCallback(
    async (setupToken: string, password: string, supervisorPin: string) => {
      const res = await apiFetch<{ user: AuthUser; token: string }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ setupToken, password, supervisorPin }),
      });
      setAuthToken(res.token);
      setNeedsSetup(false);
      await refreshSession();
    },
    [refreshSession],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        store,
        pricingRules,
        unreadNotifications,
        needsSetup,
        loading,
        login,
        setupOwner,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus digunakan di dalam AuthProvider');
  return ctx;
}

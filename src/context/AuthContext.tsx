import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser } from '../types';
import { supabaseService } from '../lib/supabase';
import { getShiftHoursLabel } from '../utils/shiftHandoverCheck';

const AUTH_STORAGE_KEY = 'schivo_tpm_auth_user_v1';

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isSupervisor: boolean;
  loginMachinist: (employeeNumber: string) => Promise<{ ok: boolean; error?: string }>;
  loginSupervisor: (
    employeeNumber: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  syncActiveUserProfile: (nextUser: AuthUser) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeShiftHours(shift: AuthUser['shift']): string {
  return getShiftHoursLabel(shift);
}

function loadPersistedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthUser;
    if (parsed && parsed.employeeNumber && parsed.name && parsed.role) {
      return {
        ...parsed,
        shiftHours: normalizeShiftHours(parsed.shift),
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(loadPersistedUser);

  useEffect(() => {
    try {
      if (user) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [user]);

  const loginMachinist = async (employeeNumber: string) => {
    const res = await supabaseService.authenticateEmployee({
      employeeNumber,
      expectedRoleGroup: 'maquinista',
    });
    if (res.user) {
      setUser(res.user);
      return { ok: true };
    }
    return { ok: false, error: res.error };
  };

  const loginSupervisor = async (employeeNumber: string, password: string) => {
    const res = await supabaseService.authenticateEmployee({
      employeeNumber,
      password,
      expectedRoleGroup: 'supervisor',
    });
    if (res.user) {
      setUser(res.user);
      return { ok: true };
    }
    return { ok: false, error: res.error };
  };

  const syncActiveUserProfile = useCallback((nextUser: AuthUser) => {
    setUser((prev) => {
      if (!prev || prev.employeeNumber !== nextUser.employeeNumber) return prev;
      if (
        prev.name === nextUser.name &&
        prev.role === nextUser.role &&
        prev.shift === nextUser.shift &&
        prev.shiftHours === nextUser.shiftHours &&
        prev.area === nextUser.area &&
        prev.title === nextUser.title
      ) {
        return prev;
      }
      return { ...nextUser, shiftHours: normalizeShiftHours(nextUser.shift) };
    });
  }, []);

  const logout = () => {
    setUser(null);
  };

  const isSupervisor = user?.role === 'supervisor' || user?.role === 'admin';

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        isSupervisor,
        loginMachinist,
        loginSupervisor,
        syncActiveUserProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider');
  }
  return ctx;
}

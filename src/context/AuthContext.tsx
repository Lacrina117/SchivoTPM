import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser, Department } from '../types/database';
import {
  DEPARTMENTS,
  canUserReportPlantIncidents,
  canUserViewMachineHistory,
  canUserViewPlantIncidents,
} from '../types/database';
import {
  isSupabaseConfigured,
  setActiveSessionToken,
  supabaseService,
} from '../lib/supabase';
import { clearSensitiveLocalSessionArtifacts } from '../lib/offlineDb';
import { getShiftHoursLabel } from '../utils/shiftHandoverCheck';

const AUTH_STORAGE_KEY = 'schivo_tpm_auth_user_v1';
const INACTIVITY_TIMEOUT_MS = 45 * 60 * 1000; // 45 minutos en pantallas interactivas
const SERVER_SESSION_REVALIDATE_MS = 5 * 60 * 1000; // Re-validación Zero Trust cada 5 min

export function isLiveBoardPath(pathname?: string): boolean {
  const path =
    pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  return path === '/tablero-en-vivo' || path.startsWith('/tablero-en-vivo/');
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isSupervisor: boolean;
  isSuperAdmin: boolean;
  canReportPlantIncidents: boolean;
  canViewPlantIncidents: boolean;
  canViewMachineHistory: boolean;
  activeDepartment: Department;
  setActiveDepartment: (department: Department) => void;
  loginMachinist: (
    employeeNumber: string,
    password: string,
    department: Department
  ) => Promise<{ ok: boolean; error?: string }>;
  loginSupervisor: (
    employeeNumber: string,
    password: string,
    department: Department
  ) => Promise<{ ok: boolean; error?: string }>;
  syncActiveUserProfile: (nextUser: AuthUser) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeShiftHours(shift: AuthUser['shift']): string {
  return getShiftHoursLabel(shift);
}

function normalizeDept(raw: unknown): Department {
  if (typeof raw === 'string' && (DEPARTMENTS as string[]).includes(raw)) {
    return raw as Department;
  }
  return 'Maquinado';
}

function loadPersistedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthUser;
    // Zero Trust: when Supabase is configured, reject any persisted session missing a server sessionToken
    if (
      isSupabaseConfigured &&
      (typeof parsed?.sessionToken !== 'string' || parsed.sessionToken.trim().length < 32)
    ) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }
    if (parsed && parsed.employeeNumber && parsed.name && parsed.role) {
      const dept = normalizeDept(parsed.department);
      const activeDept = normalizeDept(parsed.activeDepartment ?? dept);
      return {
        ...parsed,
        department: dept,
        activeDepartment: parsed.role === 'super_admin' ? activeDept : dept,
        shiftHours: normalizeShiftHours(parsed.shift),
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const initial = loadPersistedUser();
    setActiveSessionToken(initial?.sessionToken ?? null);
    return initial;
  });

  useEffect(() => {
    setActiveSessionToken(user?.sessionToken ?? null);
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

  const logout = useCallback(() => {
    setUser((prev) => {
      if (prev?.sessionToken) {
        void supabaseService.logoutSession(prev.sessionToken);
      } else {
        setActiveSessionToken(null);
      }
      return null;
    });
    void clearSensitiveLocalSessionArtifacts();
  }, []);

  // Zero Trust: Server-side session verification on mount, storage tamper, reconnect & periodic heartbeat.
  // Never trusts localStorage role/department; always overwrites with authoritative server profile or forces logout.
  const verifyServerSession = useCallback(async () => {
    if (!isSupabaseConfigured || !user?.sessionToken) return;
    const result = await supabaseService.validateSession(user.sessionToken);
    if (!result.ok) {
      logout();
      return;
    }
    if (result.profile) {
      const serverProf = result.profile;
      const serverDept = normalizeDept(serverProf.department);
      setUser((prev) => {
        if (!prev || prev.sessionToken !== user.sessionToken) return prev;
        const nextActiveDept =
          serverProf.role === 'super_admin' ? prev.activeDepartment ?? serverDept : serverDept;
        const nextShiftHours = normalizeShiftHours(serverProf.shift);
        if (
          prev.employeeNumber === serverProf.employeeNumber &&
          prev.name === serverProf.name &&
          prev.role === serverProf.role &&
          prev.department === serverDept &&
          prev.activeDepartment === nextActiveDept &&
          prev.shift === serverProf.shift &&
          prev.shiftHours === nextShiftHours &&
          prev.title === serverProf.title &&
          (prev.area ?? undefined) === (serverProf.area ?? undefined)
        ) {
          return prev;
        }
        return {
          ...prev,
          id: serverProf.id,
          employeeNumber: serverProf.employeeNumber,
          name: serverProf.name,
          role: serverProf.role,
          title: serverProf.title,
          shift: serverProf.shift,
          shiftHours: nextShiftHours,
          department: serverDept,
          activeDepartment: nextActiveDept,
          area: serverProf.area,
        };
      });
    }
  }, [user?.sessionToken, logout]);

  useEffect(() => {
    if (!user?.sessionToken || !isSupabaseConfigured) return;
    void verifyServerSession();

    const intervalId = window.setInterval(() => {
      void verifyServerSession();
    }, SERVER_SESSION_REVALIDATE_MS);

    const handleOnline = () => {
      void verifyServerSession();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
    };
  }, [user?.sessionToken, verifyServerSession]);

  // Multi-tab session sync & anti-tamper: re-validates with server whenever storage changes
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_STORAGE_KEY) return;
      const next = loadPersistedUser();
      setActiveSessionToken(next?.sessionToken ?? null);
      setUser(next);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const loginMachinist = async (
    employeeNumber: string,
    password: string,
    department: Department
  ) => {
    const res = await supabaseService.authenticateEmployee({
      employeeNumber,
      password,
      expectedRoleGroup: 'maquinista',
      department,
    });
    if (res.user) {
      setActiveSessionToken(res.user.sessionToken ?? null);
      setUser(res.user);
      return { ok: true };
    }
    return { ok: false, error: res.error };
  };

  const loginSupervisor = async (
    employeeNumber: string,
    password: string,
    department: Department
  ) => {
    const res = await supabaseService.authenticateEmployee({
      employeeNumber,
      password,
      expectedRoleGroup: 'supervisor',
      department,
    });
    if (res.user) {
      setActiveSessionToken(res.user.sessionToken ?? null);
      setUser(res.user);
      return { ok: true };
    }
    return { ok: false, error: res.error };
  };

  const setActiveDepartment = useCallback((department: Department) => {
    setUser((prev) => {
      if (!prev || prev.role !== 'super_admin') return prev;
      if (prev.activeDepartment === department) return prev;
      return { ...prev, activeDepartment: department };
    });
  }, []);

  const syncActiveUserProfile = useCallback((nextUser: AuthUser) => {
    setUser((prev) => {
      if (!prev || prev.employeeNumber !== nextUser.employeeNumber) return prev;
      const nextDept = normalizeDept(nextUser.department);
      const nextActiveDept =
        nextUser.role === 'super_admin'
          ? prev.activeDepartment ?? nextDept
          : nextDept;
      const normalizedShiftHours = normalizeShiftHours(nextUser.shift);

      if (
        prev.name === nextUser.name &&
        prev.role === nextUser.role &&
        prev.shift === nextUser.shift &&
        prev.shiftHours === normalizedShiftHours &&
        prev.department === nextDept &&
        prev.activeDepartment === nextActiveDept &&
        (prev.area ?? undefined) === (nextUser.area ?? undefined) &&
        prev.title === nextUser.title
      ) {
        return prev;
      }
      return {
        ...nextUser,
        sessionToken: prev.sessionToken,
        department: nextDept,
        activeDepartment: nextActiveDept,
        shiftHours: normalizedShiftHours,
      };
    });
  }, []);

  // Cierre de sesión automático por inactividad — EXENTO estrictamente en `/tablero-en-vivo`
  // para que la TV / monitor de piso permanezca encendido durante todo el turno sin cerrarse.
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;

    let idleTimer: number | null = null;
    let lastActivityAt = Date.now();

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const checkWallClockExpiry = (): boolean => {
      if (isLiveBoardPath()) {
        lastActivityAt = Date.now();
        clearIdleTimer();
        return false;
      }
      if (Date.now() - lastActivityAt >= INACTIVITY_TIMEOUT_MS) {
        clearIdleTimer();
        logout();
        return true;
      }
      return false;
    };

    const scheduleIdleCheck = () => {
      clearIdleTimer();
      lastActivityAt = Date.now();
      if (isLiveBoardPath()) {
        return;
      }
      idleTimer = window.setTimeout(() => {
        checkWallClockExpiry();
      }, INACTIVITY_TIMEOUT_MS);
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
      'mousemove',
      'popstate',
    ];

    const handleActivity = () => scheduleIdleCheck();
    const handleResumeCheck = () => {
      if (document.visibilityState === 'visible') {
        checkWallClockExpiry();
      }
    };

    activityEvents.forEach((evt) =>
      window.addEventListener(evt, handleActivity, { passive: true })
    );
    document.addEventListener('visibilitychange', handleResumeCheck);
    window.addEventListener('focus', handleResumeCheck);

    const routeCheckInterval = window.setInterval(() => {
      if (isLiveBoardPath()) {
        lastActivityAt = Date.now();
        clearIdleTimer();
      } else if (!checkWallClockExpiry() && idleTimer === null) {
        scheduleIdleCheck();
      }
    }, 15_000);

    scheduleIdleCheck();

    return () => {
      clearIdleTimer();
      window.clearInterval(routeCheckInterval);
      activityEvents.forEach((evt) => window.removeEventListener(evt, handleActivity));
      document.removeEventListener('visibilitychange', handleResumeCheck);
      window.removeEventListener('focus', handleResumeCheck);
    };
  }, [user, logout]);

  const isSuperAdmin = user?.role === 'super_admin';
  const isSupervisor =
    isSuperAdmin || user?.role === 'supervisor' || user?.role === 'admin';
  const canReportPlantIncidents = canUserReportPlantIncidents(user);
  const canViewPlantIncidents = canUserViewPlantIncidents(user);
  const canViewMachineHistory = canUserViewMachineHistory(user);
  const activeDepartment: Department = isSuperAdmin
    ? user?.activeDepartment ?? user?.department ?? 'Maquinado'
    : user?.department ?? 'Maquinado';

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        isSupervisor,
        isSuperAdmin,
        canReportPlantIncidents,
        canViewPlantIncidents,
        canViewMachineHistory,
        activeDepartment,
        setActiveDepartment,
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

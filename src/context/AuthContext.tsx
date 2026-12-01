import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthUser, Department } from '../types/database';
import {
  DEPARTMENTS,
  canUserReportPlantIncidents,
  canUserViewMachineHistory,
  canUserViewPlantIncidents,
} from '../types/database';
import { supabaseService } from '../lib/supabase';
import { getShiftHoursLabel } from '../utils/shiftHandoverCheck';

const AUTH_STORAGE_KEY = 'schivo_tpm_auth_user_v1';
const INACTIVITY_TIMEOUT_MS = 45 * 60 * 1000; // 45 minutos en pantallas interactivas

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

  // Multi-tab session sync: logging out or switching accounts in one tab updates all open tabs
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_STORAGE_KEY) return;
      setUser(loadPersistedUser());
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

  const logout = useCallback(() => {
    setUser((prev) => {
      if (prev?.sessionToken) {
        void supabaseService.logoutSession(prev.sessionToken);
      }
      return null;
    });
  }, []);

  // Cierre de sesión automático por inactividad — EXENTO estrictamente en `/tablero-en-vivo`
  // para que la TV / monitor de piso permanezca encendido durante todo el turno sin cerrarse.
  // Usa reloj de pared (`Date.now()`) para detectar inactividad incluso si la tablet entra en reposo.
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

    // Also periodically verify pathname changes from SPA history.pushState & wall-clock drift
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

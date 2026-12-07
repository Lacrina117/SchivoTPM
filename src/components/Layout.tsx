import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronLeft,
  CloudOff,
  Home,
  LogOut,
  Moon,
  QrCode,
  RefreshCw,
  Settings,
  ShieldAlert,
  Siren,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

function getPageTitle(pathname: string): { section: string; detail: string } {
  if (pathname === '/') return { section: 'Panel Operativo', detail: 'Resumen de planta' };
  if (pathname.startsWith('/scan')) return { section: 'Escáner & Estaciones', detail: 'Acceso rápido por QR' };
  if (pathname.startsWith('/audit/')) return { section: 'Ejecución TPM / 5S', detail: 'Inspección en estación' };
  if (pathname.startsWith('/maquina/')) return { section: 'Expediente Técnico', detail: 'Historial clínico de máquina' };
  if (pathname.startsWith('/tickets')) return { section: 'Hallazgos', detail: 'Tarjetas rojas y cierres' };
  if (pathname.startsWith('/admin')) return { section: 'Administración', detail: 'Personal, equipos y plantillas' };
  if (pathname.startsWith('/supervision')) return { section: 'Supervisión', detail: 'Control y reportes' };
  if (pathname.startsWith('/incidencias-planta')) return { section: 'Incidencias de Planta', detail: 'Reporte de infraestructura' };
  if (pathname.startsWith('/sqdcp')) return { section: 'Tablero SQDCP', detail: 'Gestión diaria de piso' };
  return { section: 'Schivo 360', detail: 'Operaciones' };
}

export const Layout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isDark, toggleTheme } = useTheme();
  const {
    user,
    isSupervisor,
    isSuperAdmin,
    canReportPlantIncidents,
    canViewPlantIncidents,
    activeDepartment,
    logout,
  } = useAuth();
  const {
    isOnline,
    isBrowserOnline,
    simulatedOffline,
    pendingSyncCount,
    isSyncing,
    toggleSimulatedOffline,
    syncNow,
    refreshFromCloud,
    findings,
    plantIncidents,
  } = useGemba();

  const [showNotifPopover, setShowNotifPopover] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showNotifPopover) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        notifContainerRef.current &&
        !notifContainerRef.current.contains(event.target as Node)
      ) {
        setShowNotifPopover(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowNotifPopover(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNotifPopover]);

  const navItems = useMemo(() => {
    if (isSuperAdmin) {
      return [
        { to: '/', label: 'Inicio', icon: Home, end: true },
        { to: '/tickets', label: 'Hallazgos', icon: AlertTriangle, end: false },
        { to: '/admin', label: 'Admin', icon: Settings, end: false },
        { to: '/supervision', label: 'Supervisión', icon: BarChart3, end: false },
      ];
    }
    if (isSupervisor) {
      return [
        { to: '/', label: 'Inicio', icon: Home, end: true },
        { to: '/scan', label: 'Escanear', icon: QrCode, end: false },
        { to: '/tickets', label: 'Hallazgos', icon: AlertTriangle, end: false },
        { to: '/admin', label: 'Admin', icon: Settings, end: false },
        { to: '/supervision', label: 'Supervisión', icon: BarChart3, end: false },
      ];
    }
    return [
      { to: '/scan', label: 'Hacer TPM', icon: QrCode, end: false },
      { to: '/', label: 'Inicio', icon: Home, end: true },
      { to: '/tickets', label: 'Hallazgos', icon: AlertTriangle, end: false },
    ];
  }, [isSuperAdmin, isSupervisor]);

  const mobileNavItems = useMemo(
    () => [
      ...navItems,
      { to: '/sqdcp', label: 'SQDCP', icon: Table2, end: false },
    ],
    [navItems]
  );

  const scopedFindings = useMemo(() => {
    const targetDept = isSuperAdmin ? activeDepartment : user?.department;
    if (!targetDept) return findings;
    return findings.filter((f) => (f.department ?? 'Maquinado') === targetDept);
  }, [findings, isSuperAdmin, activeDepartment, user?.department]);

  const openFindings = scopedFindings.filter((f) => f.status !== 'Resuelto');
  const openFindingsCount = openFindings.length;
  const openPlantIncidents = useMemo(
    () => (canViewPlantIncidents ? plantIncidents.filter((i) => i.status !== 'Resuelto') : []),
    [canViewPlantIncidents, plantIncidents]
  );
  const openPlantIncidentsCount = openPlantIncidents.length;
  const totalAlertCount = openFindingsCount + openPlantIncidentsCount;
  const isRootRoute = location.pathname === '/';
  const isAuditScreen = location.pathname.startsWith('/audit/');
  const pageMeta = getPageTitle(location.pathname);

  const handleSyncButtonClick = () => {
    // If simulated offline was manually enabled, re-enable online mode
    if (simulatedOffline) {
      toggleSimulatedOffline();
      return;
    }
    // Never flip simulatedOffline=true when genuinely offline (would block auto-sync on Wi-Fi recovery)
    if (!isBrowserOnline) {
      return;
    }
    if (pendingSyncCount > 0) {
      void syncNow();
    } else {
      void refreshFromCloud();
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-slate-900 dark:bg-[#080E1A] dark:text-slate-100 flex flex-col md:flex-row transition-colors duration-200">
      {/* Architectural Precision Dark Sidebar (768px+) */}
      <aside className="hidden md:flex md:flex-col md:w-60 lg:w-64 md:fixed md:inset-y-0 bg-[#091626] dark:bg-[#0B1220] text-slate-200 border-r border-white/[0.06] dark:border-slate-800/80 z-30">
        {/* Brand Mark */}
        <button
          type="button"
          onClick={() => navigate('/')}
          className="px-4 h-[60px] border-b border-white/[0.07] flex items-center gap-3 text-left hover:bg-white/[0.03] transition-colors cursor-pointer shrink-0"
        >
          <img
            src="/icon-192.png"
            alt="Schivo 360"
            className="w-8 h-8 rounded-lg object-cover shrink-0 ring-1 ring-white/15"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-white">Schivo 360</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#92C020] shrink-0" />
            </div>
            <p className="text-[11px] font-medium text-slate-400 truncate">
              Manufacturing Mexico
            </p>
          </div>
        </button>

        {/* Primary Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navegación principal">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            Operación
          </p>
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `group relative flex items-center justify-between h-11 px-3 rounded-lg text-[13.5px] font-medium transition-colors ${
                  isActive
                    ? 'bg-white/[0.09] text-white font-semibold'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#92C020]"
                    />
                  )}
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                        isActive ? 'text-[#92C020]' : 'text-slate-500 group-hover:text-slate-300'
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  {to === '/tickets' && openFindingsCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      {openFindingsCount}
                    </span>
                  )}
                  {to === '/supervision' && openPlantIncidentsCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      {openPlantIncidentsCount}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}

          {/* STRICT RBAC: Visible ONLY for role `supervisor` in `Maquinado` or `Calidad` */}
          {canReportPlantIncidents && (
            <div className="pt-4 mt-4 border-t border-white/[0.07]">
              <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                Escalación
              </p>
              <NavLink
                to="/incidencias-planta"
                className={({ isActive }) =>
                  `flex items-center gap-2.5 min-h-11 px-3 py-2 rounded-lg text-[13px] font-semibold transition-colors border ${
                    isActive
                      ? 'bg-rose-600 text-white border-rose-500'
                      : 'bg-rose-500/10 text-rose-300 border-rose-500/25 hover:bg-rose-600 hover:text-white hover:border-rose-500'
                  }`
                }
              >
                <Siren className="w-4 h-4 shrink-0" />
                <span className="leading-snug">Reportar Problema de Planta</span>
              </NavLink>
            </div>
          )}

          {/* GESTIÓN DIARIA — Tablero SQDCP (Visible for Operators, Leaders, Supervisors & Management) */}
          <div className="pt-4 mt-4 border-t border-white/[0.07]">
            <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              Gestión Diaria
            </p>
            <NavLink
              to="/sqdcp"
              className={({ isActive }) =>
                `group relative flex items-center justify-between h-11 px-3 rounded-lg text-[13.5px] font-medium transition-colors ${
                  isActive
                    ? 'bg-white/[0.09] text-white font-semibold'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#92C020]"
                    />
                  )}
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Table2
                      className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                        isActive ? 'text-[#92C020]' : 'text-slate-500 group-hover:text-slate-300'
                      }`}
                    />
                    <span className="truncate">Tablero SQDCP</span>
                  </span>
                </>
              )}
            </NavLink>
          </div>
        </nav>

        {/* Compact Authenticated User Footer */}
        <div className="p-3 border-t border-white/[0.07]">
          <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white truncate">
                  {user?.name}
                </p>
                <p className="text-[11px] text-slate-400 truncate mt-0.5">
                  <span className="font-mono text-slate-300">#{user?.employeeNumber}</span>
                  {' · '}
                  {isSuperAdmin ? activeDepartment : user?.department ?? 'Maquinado'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Cerrar sesión"
                aria-label="Cerrar sesión"
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[10.5px] text-slate-500 mt-1.5 pt-1.5 border-t border-white/[0.06] truncate">
              {user?.shiftHours}
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 w-full flex flex-col md:pl-60 lg:pl-64 min-h-screen overflow-x-clip">
        {/* Slim Translucent Utility Header */}
        <header className="sticky top-0 z-30 h-[60px] bg-white/90 dark:bg-[#0B1220]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
            {/* Left: Contextual Title (Desktop) / Compact Brand (Mobile) */}
            <div className="flex items-center gap-2.5 min-w-0">
              {!isRootRoute && (
                <button
                  type="button"
                  onClick={() => navigate(-1)}
                  aria-label="Regresar"
                  className="w-9 h-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate('/')}
                className="md:hidden flex items-center gap-2 text-left min-w-0 cursor-pointer"
              >
                <img
                  src="/icon-192.png"
                  alt="Schivo 360"
                  className="w-8 h-8 rounded-lg object-cover shrink-0 ring-1 ring-slate-200 dark:ring-slate-700"
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white leading-none">
                    Schivo 360
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {pageMeta.section}
                  </p>
                </div>
              </button>

              <div className="hidden md:flex items-center gap-2 text-sm min-w-0">
                <span className="font-semibold text-slate-900 dark:text-white truncate">
                  {pageMeta.section}
                </span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="text-slate-500 dark:text-slate-400 truncate text-[13px]">
                  {pageMeta.detail}
                </span>
              </div>
            </div>

            {/* Right: Utility Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {canReportPlantIncidents && (
                <button
                  type="button"
                  onClick={() => navigate('/incidencias-planta')}
                  title="Reportar Problema de Planta"
                  aria-label="Reportar Problema de Planta"
                  className="md:hidden h-9 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Siren className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Planta</span>
                </button>
              )}

              {/* Sync Status Pill */}
              <button
                type="button"
                onClick={handleSyncButtonClick}
                title={
                  simulatedOffline
                    ? 'Modo Offline simulado — Toca para reconectar y sincronizar'
                    : !isBrowserOnline
                      ? 'Sin conexión a internet — Se sincronizará automáticamente al recuperar red'
                      : pendingSyncCount > 0
                        ? `${pendingSyncCount} registro(s) pendientes — Toca para sincronizar`
                        : 'Sincronizado — Toca para actualizar datos desde la nube'
                }
                aria-label="Sincronización"
                className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer"
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    !isOnline || pendingSyncCount > 0
                      ? 'bg-amber-500'
                      : 'bg-[#84B819]'
                  }`}
                />
                {!isOnline ? (
                  <>
                    <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span className="hidden sm:inline">Offline</span>
                  </>
                ) : (
                  <>
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 ${
                        isSyncing ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="hidden sm:inline">
                      {pendingSyncCount > 0 ? `${pendingSyncCount} pend.` : 'En línea'}
                    </span>
                  </>
                )}
              </button>

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                title={isDark ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
                aria-label="Cambiar tema claro/oscuro"
                className="w-9 h-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
              >
                {isDark ? (
                  <Sun className="w-4 h-4 text-amber-400" />
                ) : (
                  <Moon className="w-4 h-4 text-slate-600" />
                )}
              </button>

              {/* Notifications Popover */}
              <div className="relative" ref={notifContainerRef}>
                <button
                  type="button"
                  onClick={() => setShowNotifPopover((prev) => !prev)}
                  title="Notificaciones de Piso"
                  aria-label="Notificaciones"
                  className="relative w-9 h-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  {totalAlertCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#0B1220]">
                      {totalAlertCount}
                    </span>
                  )}
                </button>

                {showNotifPopover && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-xl bg-white dark:bg-[#0F1928] text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-slate-800 shadow-xl overflow-hidden z-50">
                    <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        Alertas Activas ({totalAlertCount})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowNotifPopover(false)}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto">
                      {openPlantIncidents.slice(0, 3).map((inc) => (
                        <button
                          key={inc.id}
                          type="button"
                          onClick={() => {
                            setShowNotifPopover(false);
                            navigate('/supervision?tab=incidencias');
                          }}
                          className="w-full p-3.5 text-left hover:bg-rose-50/70 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              PLANTA · {inc.department}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                inc.severity === 'Critica'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                  : inc.severity === 'Alta'
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                    : 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                              }`}
                            >
                              {inc.severity === 'Critica' ? 'Crítica' : inc.severity}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white mt-1 line-clamp-1">
                            {inc.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                            {inc.operationalImpact}
                          </p>
                        </button>
                      ))}

                      {openFindings.length === 0 && openPlantIncidents.length === 0 ? (
                        <p className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
                          Sin alertas abiertas en este turno.
                        </p>
                      ) : (
                        openFindings.slice(0, 5).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setShowNotifPopover(false);
                              navigate('/tickets');
                            }}
                            className="w-full p-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] font-semibold text-[#0E2A47] dark:text-sky-400">
                                {item.assetCode}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  item.severity === 'Critica'
                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                    : item.severity === 'Media'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {item.severity === 'Critica' ? 'Crítica' : item.severity}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-900 dark:text-white mt-1 line-clamp-1">
                              {item.itemTitle}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                              {item.description}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNotifPopover(false);
                        navigate(isSupervisor ? '/supervision' : '/tickets');
                      }}
                      className="w-full h-10 bg-slate-50 dark:bg-slate-900/70 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {isSupervisor
                        ? 'Ir al Panel de Supervisión →'
                        : 'Ver todas las Tarjetas Rojas →'}
                    </button>
                  </div>
                )}
              </div>

              {/* Mobile-only Logout (Desktop uses clean sidebar footer) */}
              <button
                type="button"
                onClick={handleLogout}
                title={`Cerrar sesión (#${user?.employeeNumber ?? ''})`}
                aria-label="Salir"
                className="md:hidden w-9 h-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main
          className={`flex-1 min-w-0 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-7 ${
            isAuditScreen ? 'pb-28 md:pb-12' : 'pb-24 md:pb-12'
          }`}
        >
          <Outlet />
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation (< 768px) */}
      <nav
        aria-label="Navegación móvil inferior"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0B1220]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 px-2 pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className={`grid gap-1 py-1.5 max-w-lg mx-auto ${
            mobileNavItems.length >= 6
              ? 'grid-cols-6'
              : mobileNavItems.length === 5
                ? 'grid-cols-5'
                : mobileNavItems.length === 4
                  ? 'grid-cols-4'
                  : 'grid-cols-3'
          }`}
        >
          {mobileNavItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center min-h-13 rounded-lg text-[10.5px] font-medium transition-colors ${
                  isActive
                    ? 'text-[#0E2A47] dark:text-white font-semibold bg-slate-100/90 dark:bg-slate-800/80'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`
              }
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span className="truncate max-w-full px-0.5">{label}</span>
              {to === '/tickets' && openFindingsCount > 0 && (
                <span className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {openFindingsCount}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
};

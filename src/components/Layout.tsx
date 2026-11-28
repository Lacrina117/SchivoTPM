import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronLeft,
  CloudOff,
  Filter,
  Home,
  LogOut,
  Moon,
  QrCode,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sun,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { ShiftHandoverModal } from './ShiftHandoverModal';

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
    pendingSyncCount,
    isSyncing,
    toggleSimulatedOffline,
    syncNow,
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
  }, [isSupervisor]);

  const openFindings = findings.filter((f) => f.status !== 'Resuelto');
  const openFindingsCount = openFindings.length;
  const openPlantIncidents = useMemo(
    () => (canViewPlantIncidents ? plantIncidents.filter((i) => i.status !== 'Resuelto') : []),
    [canViewPlantIncidents, plantIncidents]
  );
  const openPlantIncidentsCount = openPlantIncidents.length;
  const totalAlertCount = openFindingsCount + openPlantIncidentsCount;
  const isRootRoute = location.pathname === '/';
  const isAuditScreen = location.pathname.startsWith('/audit/');

  const handleSyncButtonClick = () => {
    if (!isOnline) {
      toggleSimulatedOffline();
    } else if (pendingSyncCount > 0) {
      void syncNow();
    } else {
      toggleSimulatedOffline();
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#ECEFF1] text-[#0E2A47] dark:bg-slate-950 dark:text-slate-100 flex flex-col md:flex-row transition-colors duration-200">
      {/* Tablet & Desktop Left Sidebar (768px+) */}
      <aside className="hidden md:flex md:flex-col md:w-60 lg:w-68 md:fixed md:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-30 shadow-sm">
        <div className="px-4 lg:px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white border-b border-white/10 dark:border-slate-800 flex items-center gap-3 min-h-[72px]">
          <div className="w-10 h-10 rounded-xl bg-[#92C020] text-[#0E2A47] flex items-center justify-center shrink-0 shadow-sm">
            <ShieldCheck className="w-6 h-6 stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-extrabold tracking-tight leading-tight truncate">
              Schivo Manufacturing
            </p>
            <p className="text-[11px] text-[#C2D6E2] font-medium truncate">
              Mexico SA de CV • TPM
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-2" aria-label="Navegación principal">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center justify-between min-h-14 px-4 rounded-xl font-extrabold text-sm lg:text-base transition-all border ${
                  isActive
                    ? to === '/supervision'
                      ? 'bg-[#0E2A47] text-white border-[#0E2A47] shadow-xs dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                      : 'bg-[#C2D6E2]/65 text-[#0E2A47] border-[#2E75B6]/40 shadow-xs dark:bg-[#2E75B6]/20 dark:text-white dark:border-[#2E75B6]/50'
                    : 'text-slate-600 dark:text-slate-300 border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#0E2A47] dark:hover:text-white'
                }`
              }
            >
              <span className="flex items-center gap-3">
                <Icon className="w-5 h-5 shrink-0" />
                {label}
              </span>
              {to === '/tickets' && openFindingsCount > 0 && (
                <span className="px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-[#E05252] text-white">
                  {openFindingsCount}
                </span>
              )}
              {to === '/supervision' && (
                <span className="flex items-center gap-1.5">
                  {openPlantIncidentsCount > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-black rounded-full bg-[#E05252] text-white">
                      {openPlantIncidentsCount}
                    </span>
                  )}
                  <span className="px-2 py-0.5 text-[10px] font-black rounded-md bg-[#92C020] text-[#0E2A47]">
                    {isSuperAdmin ? 'ADMIN' : 'LÍDER'}
                  </span>
                </span>
              )}
            </NavLink>
          ))}

          {/* STRICT RBAC: Visible ONLY for role `supervisor` in `Maquinado` or `Calidad` */}
          {canReportPlantIncidents && (
            <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800">
              <NavLink
                to="/incidencias-planta"
                className={({ isActive }) =>
                  `flex items-center justify-between min-h-14 px-3.5 rounded-xl font-black text-xs lg:text-sm transition-all border-2 ${
                    isActive
                      ? 'bg-[#E05252] text-white border-[#E05252] shadow-sm'
                      : 'bg-[#E05252]/10 text-[#b91c1c] dark:text-red-300 border-[#E05252]/40 hover:bg-[#E05252] hover:text-white'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Siren className="w-5 h-5 shrink-0" />
                  <span className="leading-tight">Reportar Problema de Planta</span>
                </span>
              </NavLink>
            </div>
          )}
        </nav>

        {/* Active Authenticated User Card */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {isSuperAdmin
                  ? 'Admin Principal'
                  : isSupervisor
                    ? 'Supervisor / Líder'
                    : 'Operador'}
              </span>
              <span className="text-[11px] font-mono font-extrabold text-[#2E75B6] dark:text-cyan-400">
                #{user?.employeeNumber}
              </span>
            </div>
            <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white truncate">
              {user?.name}
            </p>
            <p className="text-[11px] font-bold text-[#2E75B6] dark:text-cyan-400 mt-0.5 truncate">
              {isSuperAdmin
                ? `Acceso Total · ${activeDepartment}`
                : `Depto: ${user?.department ?? 'Maquinado'}${user?.area ? ` · ${user.area}` : ''}`}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              {user?.shiftHours}
            </p>
            <button
              type="button"
              onClick={handleLogout}
              className="mt-3 w-full min-h-12 rounded-xl bg-white hover:bg-[#E05252] hover:text-white dark:bg-slate-900 dark:hover:bg-[#E05252] border border-slate-300 dark:border-slate-700 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar Sesión</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 w-full flex flex-col md:pl-60 lg:pl-68 min-h-screen overflow-x-clip">
        {/* Fixed Corporate Navy Header */}
        <header className="sticky top-0 z-30 bg-[#0E2A47] dark:bg-[#091A2C] text-white border-b border-[#0E2A47] dark:border-slate-800 shadow-md">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 min-h-[72px] py-2 flex items-center justify-between gap-2">
            {/* Left: Back button + Brand */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {!isRootRoute && (
                <button
                  type="button"
                  onClick={() => navigate(-1)}
                  aria-label="Regresar"
                  className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center shrink-0 transition-all cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
              >
                {isRootRoute && (
                  <div className="md:hidden w-9 h-9 rounded-lg bg-[#92C020] text-[#0E2A47] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5 stroke-[2.5]" />
                  </div>
                )}
                <div className="min-w-0">
                  <h1 className="text-sm sm:text-lg font-extrabold tracking-tight text-white leading-tight truncate">
                    <span className="sm:hidden">Schivo TPM</span>
                    <span className="hidden sm:inline">Schivo Manufacturing</span>
                  </h1>
                  <p className="hidden sm:block text-xs text-[#C2D6E2] font-medium truncate">
                    Mexico SA de CV • TPM &amp; Gemba
                  </p>
                </div>
              </button>
            </div>

            {/* Right: Mobile Plant Incident Button (Leaders Maquinado/Calidad only), Theme Toggle, Sync, Filters, Notifications, Logout */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {canReportPlantIncidents && (
                <button
                  type="button"
                  onClick={() => navigate('/incidencias-planta')}
                  title="Reportar Problema de Planta"
                  aria-label="Reportar Problema de Planta"
                  className="md:hidden h-10 px-2.5 rounded-xl bg-[#E05252] hover:bg-[#c83e3e] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <Siren className="w-4 h-4 shrink-0" />
                  <span className="hidden xs:inline sm:inline">Planta</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleTheme}
                title={isDark ? 'Cambiar a Modo Claro Corporativo' : 'Cambiar a Modo Oscuro Turno Nocturno'}
                aria-label="Cambiar tema claro/oscuro"
                className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                {isDark ? (
                  <Sun className="w-5 h-5 text-[#F59E0B]" />
                ) : (
                  <Moon className="w-5 h-5 text-[#C2D6E2]" />
                )}
              </button>

              <button
                type="button"
                onClick={handleSyncButtonClick}
                title={
                  !isOnline
                    ? 'Modo Offline — Toca para reconectar y sincronizar'
                    : pendingSyncCount > 0
                      ? `${pendingSyncCount} registro(s) pendientes — Toca para sincronizar`
                      : 'Sincronizado — Toca para simular modo Offline'
                }
                aria-label="Sincronización"
                className="relative h-10 sm:h-12 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {!isOnline ? (
                  <CloudOff className="w-5 h-5 text-[#F59E0B]" />
                ) : (
                  <RefreshCw
                    className={`w-5 h-5 ${
                      isSyncing
                        ? 'animate-spin text-[#C2D6E2]'
                        : pendingSyncCount > 0
                          ? 'text-[#F59E0B]'
                          : 'text-[#92C020]'
                    }`}
                  />
                )}
                <span
                  className={`w-2.5 h-2.5 rounded-full ring-2 ring-[#0E2A47] dark:ring-[#091A2C] ${
                    !isOnline || pendingSyncCount > 0 ? 'bg-[#F59E0B]' : 'bg-[#74B85B]'
                  }`}
                />
                {pendingSyncCount > 0 && (
                  <span className="hidden sm:inline text-xs font-extrabold text-[#F59E0B]">
                    {pendingSyncCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => navigate(isSupervisor ? '/supervision' : '/tickets')}
                title={isSupervisor ? 'Panel de Supervisión' : 'Filtros de Hallazgos'}
                aria-label="Filtros"
                className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/20 text-white hidden sm:flex items-center justify-center transition-colors cursor-pointer"
              >
                <Filter className="w-5 h-5" />
              </button>

              <div className="relative" ref={notifContainerRef}>
                <button
                  type="button"
                  onClick={() => setShowNotifPopover((prev) => !prev)}
                  title="Notificaciones de Piso"
                  aria-label="Notificaciones"
                  className="relative w-11 h-11 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Bell className="w-5 h-5" />
                  {totalAlertCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-[#E05252] text-white text-[10px] font-black flex items-center justify-center ring-2 ring-[#0E2A47]">
                      {totalAlertCount}
                    </span>
                  )}
                </button>

                {showNotifPopover && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-2xl bg-white dark:bg-slate-900 text-[#0E2A47] dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden z-50">
                    <div className="px-4 py-3 bg-[#C2D6E2] dark:bg-slate-800 flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#0E2A47] dark:text-white">
                        Alertas Activas ({totalAlertCount})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowNotifPopover(false)}
                        className="p-1 rounded-lg hover:bg-black/10 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                      {openPlantIncidents.slice(0, 3).map((inc) => (
                        <button
                          key={inc.id}
                          type="button"
                          onClick={() => {
                            setShowNotifPopover(false);
                            navigate('/supervision?tab=incidencias');
                          }}
                          className="w-full p-3.5 text-left bg-[#E05252]/6 hover:bg-[#E05252]/12 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 font-mono text-xs font-extrabold text-[#E05252]">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              PLANTA · {inc.department}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                                inc.severity === 'Critica'
                                  ? 'bg-[#E05252] text-white'
                                  : inc.severity === 'Alta'
                                    ? 'bg-[#F59E0B] text-[#0E2A47]'
                                    : 'bg-[#2E75B6] text-white'
                              }`}
                            >
                              {inc.severity === 'Critica' ? 'CRÍTICA' : inc.severity.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-xs font-black mt-1 line-clamp-1">{inc.title}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                            {inc.operationalImpact}
                          </p>
                        </button>
                      ))}

                      {openFindings.length === 0 && openPlantIncidents.length === 0 ? (
                        <p className="p-4 text-xs text-slate-500 text-center">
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
                            className="w-full p-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                                {item.assetCode}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-extrabold text-white ${
                                  item.severity === 'Critica'
                                    ? 'bg-[#E05252]'
                                    : item.severity === 'Media'
                                      ? 'bg-[#F59E0B]'
                                      : 'bg-[#4F7CAC]'
                                }`}
                              >
                                {item.severity === 'Critica' ? 'CRÍTICA' : item.severity}
                              </span>
                            </div>
                            <p className="text-xs font-bold mt-1 line-clamp-1">{item.itemTitle}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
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
                      className="w-full min-h-11 bg-[#ECEFF1] dark:bg-slate-800/80 text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      {isSupervisor
                        ? 'Ir al Panel de Supervisión →'
                        : 'Ver todas las Tarjetas Rojas →'}
                    </button>
                  </div>
                )}
              </div>

              {/* Logout Button -> Closes session and returns to /login */}
              <button
                type="button"
                onClick={handleLogout}
                title={`Cerrar sesión (#${user?.employeeNumber ?? ''})`}
                aria-label="Salir"
                className="h-11 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-[#E05252] text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <LogOut className="w-5 h-5" />
                <span className="hidden md:inline text-xs font-extrabold">Salir</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main
          className={`flex-1 min-w-0 max-w-7xl w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6 ${
            isAuditScreen ? 'pb-28 md:pb-10' : 'pb-24 md:pb-10'
          }`}
        >
          <Outlet />
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation (< 768px; Tablets 768px+ use spacious left sidebar) */}
      <nav
        aria-label="Navegación móvil inferior"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/98 dark:bg-slate-900/98 backdrop-blur border-t border-slate-200 dark:border-slate-800 px-1.5 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(14,42,71,0.08)]"
      >
        <div
          className={`grid gap-1 py-1.5 max-w-lg mx-auto ${
            isSupervisor ? 'grid-cols-5' : 'grid-cols-3'
          }`}
        >
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center min-h-14 rounded-xl text-[11px] font-extrabold transition-colors ${
                  isActive
                    ? 'bg-[#C2D6E2]/70 text-[#0E2A47] dark:bg-[#2E75B6]/25 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-[#0E2A47] dark:hover:text-slate-200'
                }`
              }
            >
              <Icon className="w-5 h-5 mb-1" />
              <span className="truncate max-w-full px-0.5">{label}</span>
              {to === '/tickets' && openFindingsCount > 0 && (
                <span className="absolute top-1.5 right-2 min-w-5 h-5 px-1 rounded-full bg-[#E05252] text-white text-[10px] font-black flex items-center justify-center">
                  {openFindingsCount}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      {/* Automatic Shift Handover Alarm Modal (Supervisors / Leaders only) */}
      <ShiftHandoverModal />
    </div>
  );
};

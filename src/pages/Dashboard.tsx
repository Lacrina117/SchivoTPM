import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudOff,
  Cpu,
  FileDown,
  FileSpreadsheet,
  QrCode,
  RefreshCw,
  Search,
  Siren,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { KPICard } from '../components/KPICard';
import { HourlyComplianceBoard } from '../components/HourlyComplianceBoard';
import { ScheduleCalendar } from '../components/ScheduleCalendar';
import { PlantIncidentAlertBanner } from '../components/PlantIncidentAlertBanner';
import { useGemba } from '../context/GembaContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { CURRENT_OPERATOR } from '../data/mockData';
import { exportAuditRunToPdf, exportAuditsToCsv } from '../utils/reportExporter';
import {
  DEPARTMENTS,
  isOperationalDepartment,
  type PlantArea,
  type SupervisionDepartmentFilter,
  type WeeklyCompliancePoint,
} from '../types/database';

function formatSpanishDateHeading(): string {
  const d = new Date();
  const weekday = d.toLocaleDateString('es-MX', { weekday: 'long' });
  const month = d.toLocaleDateString('es-MX', { month: 'long' });
  const day = d.getDate();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return `${cap(weekday)}, ${cap(month)} ${day}`;
}

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const {
    user,
    isSupervisor,
    isSuperAdmin,
    canReportPlantIncidents,
    canViewPlantIncidents,
    setActiveDepartment,
  } = useAuth();
  const {
    profiles,
    assets: allAssets,
    templates,
    findings: allFindings,
    auditRuns: allAuditRuns,
    plantIncidents,
    isOnline,
    pendingSyncCount,
    isSyncing,
    lastSyncedAt,
    syncNow,
    deleteAuditRun,
    clearAuditHistory,
  } = useGemba();

  // Super Admin defaults to "Toda la Planta" on Inicio and can switch freely across all 5 areas
  const [selectedDepartment, setSelectedDepartment] = useState<SupervisionDepartmentFilter>(
    isSuperAdmin ? 'Toda la Planta' : user?.department ?? 'Maquinado'
  );

  const effectiveDepartment: SupervisionDepartmentFilter = isSuperAdmin
    ? selectedDepartment
    : user?.department ?? 'Maquinado';

  const handleSelectDepartment = (dept: SupervisionDepartmentFilter) => {
    if (!isSuperAdmin) return;
    setSelectedDepartment(dept);
    if (dept !== 'Toda la Planta') {
      setActiveDepartment(dept);
    }
  };

  const assets = useMemo(
    () =>
      effectiveDepartment === 'Toda la Planta'
        ? allAssets
        : allAssets.filter((a) => (a.department ?? 'Maquinado') === effectiveDepartment),
    [allAssets, effectiveDepartment]
  );

  const findings = useMemo(
    () =>
      effectiveDepartment === 'Toda la Planta'
        ? allFindings
        : allFindings.filter((f) => (f.department ?? 'Maquinado') === effectiveDepartment),
    [allFindings, effectiveDepartment]
  );

  const auditRuns = useMemo(
    () =>
      effectiveDepartment === 'Toda la Planta'
        ? allAuditRuns
        : allAuditRuns.filter((r) => (r.department ?? 'Maquinado') === effectiveDepartment),
    [allAuditRuns, effectiveDepartment]
  );

  const isSelectedDeptConfiguring =
    effectiveDepartment !== 'Toda la Planta' && !isOperationalDepartment(effectiveDepartment);

  const weeklyData = useMemo<WeeklyCompliancePoint[]>(() => {
    if (assets.length === 0 && auditRuns.length === 0) return [];
    const now = new Date();
    const days: { key: string; label: string }[] = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const label =
        offset === 0
          ? 'Hoy'
          : d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' });
      days.push({ key, label });
    }

    const runsByDayArea = new Map<string, number[]>();
    auditRuns.forEach((run) => {
      const iso = run.createdAtIso ?? run.answers?.[0]?.answeredAt;
      let dayKey = days[days.length - 1].key;
      if (iso) {
        const parsed = new Date(iso);
        if (!Number.isNaN(parsed.getTime())) {
          dayKey = `${parsed.getFullYear()}-${parsed.getMonth()}-${parsed.getDate()}`;
        }
      }
      const mapKey = `${dayKey}|${run.area}`;
      const list = runsByDayArea.get(mapKey) ?? [];
      list.push(run.score);
      runsByDayArea.set(mapKey, list);
    });

    const avgOrZero = (dayKey: string, area: PlantArea) => {
      const scores = runsByDayArea.get(`${dayKey}|${area}`);
      if (!scores || scores.length === 0) return 0;
      return Math.round(scores.reduce((acc, s) => acc + s, 0) / scores.length);
    };

    const pointsWithData = days
      .map(({ key, label }) => ({
        day: label,
        'GROB 350': avgOrZero(key, 'GROB 350'),
        'Nakamura-Tome': avgOrZero(key, 'Nakamura-Tome'),
      }))
      .filter((p) => p['GROB 350'] > 0 || p['Nakamura-Tome'] > 0);

    if (pointsWithData.length > 0) return pointsWithData;

    const computeAreaAvg = (area: PlantArea) => {
      const areaAssets = assets.filter((a) => a.area === area && a.lastAuditAt !== 'Sin recorrido');
      if (areaAssets.length === 0) return 0;
      return Math.round(
        areaAssets.reduce((acc, item) => acc + item.lastCompliance, 0) / areaAssets.length
      );
    };

    const todayPoint: WeeklyCompliancePoint = {
      day: 'Hoy',
      'GROB 350': computeAreaAvg('GROB 350'),
      'Nakamura-Tome': computeAreaAvg('Nakamura-Tome'),
    };

    return todayPoint['GROB 350'] > 0 || todayPoint['Nakamura-Tome'] > 0 ? [todayPoint] : [];
  }, [assets, auditRuns]);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRoundId, setExpandedRoundId] = useState<string | null>(null);
  const [deletingRunId, setDeletingRunId] = useState<string | null>(null);
  const [isClearingHistory, setIsClearingHistory] = useState(false);

  const operationalCount = assets.filter((a) => a.status === 'Operativa').length;
  const faultCount = assets.filter((a) => a.status === 'Con Falla').length;
  const warningCount = assets.filter((a) => a.status === 'Advertencia').length;

  const auditedAssets = assets.filter((a) => a.lastAuditAt !== 'Sin recorrido');
  const avgCompliance =
    auditedAssets.length > 0
      ? Math.round(
          auditedAssets.reduce((acc, a) => acc + a.lastCompliance, 0) / auditedAssets.length
        )
      : 0;

  const openFindings = findings.filter((f) => f.status !== 'Resuelto');
  const criticalOpenCount = openFindings.filter((f) => f.severity === 'Critica').length;

  const avgResponseMinutes =
    findings.length > 0
      ? Math.round(
          findings.reduce((acc, f) => acc + (f.responseMinutes ?? 12), 0) / findings.length
        )
      : null;

  const dateHeading = useMemo(() => formatSpanishDateHeading(), []);

  // Build scheduled shift rounds grouped cleanly by template & area
  const scheduledRounds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return templates
      .map((tpl) => {
        const isMachineDedicated = tpl.id.startsWith('machine-tpl-');
        const matchingAssets = isMachineDedicated
          ? assets.filter((a) => a.defaultTemplateId === tpl.id || `machine-tpl-${a.id}` === tpl.id)
          : assets.filter((a) => tpl.applicableAreas.includes(a.area));
        const pendingAssets = matchingAssets.filter(
          (a) =>
            a.status !== 'Operativa' ||
            a.lastCompliance < 95 ||
            a.lastAuditAt === 'Sin recorrido' ||
            a.lastAuditAt.startsWith('Ayer')
        );
        const listForRound = pendingAssets.length > 0 ? pendingAssets : matchingAssets.slice(0, 3);

        const stripColor =
          tpl.category === 'TPM' || tpl.category === '5S'
            ? 'bg-[#92C020]'
            : tpl.category === 'LPA'
              ? 'bg-[#2E75B6]'
              : 'bg-[#F59E0B]';

        const isDayNow = new Date().getHours() >= 7 && new Date().getHours() < 19;
        const scheduleWindow = isDayNow
          ? 'Turno Día · 7:00 AM – 7:00 PM'
          : 'Turno Noche · 7:00 PM – 7:00 AM';

        return {
          template: tpl,
          stripColor,
          scheduleWindow,
          pendingCount: listForRound.length,
          machines: listForRound,
        };
      })
      .filter((round) => round.machines.length > 0 || effectiveDepartment === 'Toda la Planta')
      .filter((round) => {
        if (!q) return true;
        return (
          round.template.name.toLowerCase().includes(q) ||
          round.template.category.toLowerCase().includes(q) ||
          round.machines.some(
            (m) =>
              m.code.toLowerCase().includes(q) ||
              m.name.toLowerCase().includes(q) ||
              m.area.toLowerCase().includes(q)
          )
        );
      });
  }, [templates, assets, searchQuery, effectiveDepartment]);

  const activeName = user?.name ?? CURRENT_OPERATOR.name;
  const activeShift = user?.shiftHours ?? CURRENT_OPERATOR.shift;
  const activePlant = user?.plant ?? CURRENT_OPERATOR.plant;
  const firstName = activeName.split(' ')[0];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Corporate Steel-Blue Sub-Header / Welcome Banner */}
      <section className="-mx-3.5 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-4 bg-[#C2D6E2] dark:bg-slate-800 border-b border-slate-300/80 dark:border-slate-700">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-slate-100 tracking-tight">
              Hola, {firstName}
            </h2>
            <p className="text-xs sm:text-sm font-bold text-[#0E2A47]/80 dark:text-slate-300 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {user && <span className="font-mono">#{user.employeeNumber}</span>}
              <span>•</span>
              <span>{activeShift}</span>
              <span className="hidden sm:inline">•</span>
              <span className="w-full sm:w-auto">{activePlant}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-extrabold border ${
                !isOnline
                  ? 'bg-[#F59E0B]/20 border-[#F59E0B] text-[#78350f] dark:text-amber-200'
                  : pendingSyncCount > 0
                    ? 'bg-white/80 dark:bg-slate-900 border-[#2E75B6]/40 text-[#0E2A47] dark:text-slate-200'
                    : 'bg-white/80 dark:bg-slate-900 border-[#74B85B]/50 text-[#2b6318] dark:text-[#74B85B]'
              }`}
            >
              {!isOnline ? (
                <>
                  <CloudOff className="w-4 h-4 text-[#F59E0B]" />
                  <span>Modo Offline ({pendingSyncCount} en cola)</span>
                </>
              ) : pendingSyncCount > 0 ? (
                <>
                  <RefreshCw className={`w-4 h-4 text-[#2E75B6] ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{pendingSyncCount} pend. sincronizar</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#74B85B]" />
                  <span>Sincronizado · {lastSyncedAt}</span>
                </>
              )}
            </span>

            {canReportPlantIncidents && (
              <button
                type="button"
                onClick={() => navigate('/incidencias-planta')}
                className="min-h-10 px-3.5 rounded-xl bg-[#E05252] hover:bg-[#c83e3e] text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
              >
                <Siren className="w-4 h-4 shrink-0" />
                <span>Reportar Problema de Planta</span>
              </button>
            )}

            {pendingSyncCount > 0 && isOnline && (
              <button
                type="button"
                onClick={() => void syncNow()}
                disabled={isSyncing}
                className="min-h-10 px-3.5 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] text-white text-xs font-extrabold cursor-pointer transition-colors"
              >
                {isSyncing ? 'Sincronizando...' : 'Sincronizar'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ACTIVE CRITICAL PLANT INCIDENTS BANNER (Visible strictly to Maquinado/Calidad Leaders & super_admin) */}
      {canViewPlantIncidents && (
        <PlantIncidentAlertBanner
          incidents={plantIncidents}
          onViewIncidents={() => navigate('/supervision?tab=incidencias')}
        />
      )}

      {/* SUPER_ADMIN DEPARTMENT SELECTOR ON INICIO (Todas las áreas o área específica) */}
      {isSuperAdmin && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#0E2A47]/20 dark:border-[#2E75B6]/40 shadow-sm p-3.5 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-[#0E2A47] dark:text-cyan-400 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#2E75B6]" />
              Vista por Departamento (Admin Principal)
            </span>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              Mostrando:{' '}
              <strong className="text-[#0E2A47] dark:text-white">{effectiveDepartment}</strong>
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {(['Toda la Planta', ...DEPARTMENTS] as SupervisionDepartmentFilter[]).map((dept) => {
              const isSelected = effectiveDepartment === dept;
              const isConfig = dept !== 'Toda la Planta' && !isOperationalDepartment(dept);
              const deptRunsCount =
                dept === 'Toda la Planta'
                  ? allAuditRuns.length
                  : allAuditRuns.filter((r) => (r.department ?? 'Maquinado') === dept).length;
              const deptOpenCount =
                dept === 'Toda la Planta'
                  ? allFindings.filter((f) => f.status !== 'Resuelto').length
                  : allFindings.filter(
                      (f) => f.status !== 'Resuelto' && (f.department ?? 'Maquinado') === dept
                    ).length;

              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() => handleSelectDepartment(dept)}
                  className={`min-h-11 px-3.5 rounded-xl border-2 text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#0E2A47] border-[#0E2A47] text-white shadow-sm dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                      : 'bg-[#ECEFF1] border-slate-200 text-[#0E2A47] hover:bg-[#C2D6E2]/70 dark:bg-slate-950 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{dept}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                    title="Auditorías registradas"
                  >
                    {deptRunsCount}
                  </span>
                  {deptOpenCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[#E05252] text-white text-[10px] font-black">
                      {deptOpenCount}
                    </span>
                  )}
                  {isConfig && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                        isSelected
                          ? 'bg-[#F59E0B] text-[#0E2A47]'
                          : 'bg-[#F59E0B]/20 text-[#92400e] dark:text-amber-300'
                      }`}
                    >
                      En config.
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {isSelectedDeptConfiguring && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#F59E0B]/45 shadow-sm p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#92400e] dark:text-amber-300 text-[11px] font-black uppercase">
              Módulo operativo en configuración · {effectiveDepartment}
            </span>
            <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
              {effectiveDepartment} aún no tiene máquinas operativas asignadas ({profiles.filter((p) => (p.department ?? 'Maquinado') === effectiveDepartment).length} usuario(s) registrados).
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Puedes dar de alta a sus líderes y personal desde el panel de Supervisión.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/supervision')}
            className="min-h-11 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <Users className="w-4 h-4" />
            <span>Ir a Supervisión de {effectiveDepartment}</span>
          </button>
        </section>
      )}

      {/* Wide Rounded Search Bar (Right Magnifying Glass) + Quick QR CTA */}
      <section className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar máquina, área o TPM..."
            className="w-full min-h-13 sm:min-h-14 pl-5 pr-13 rounded-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] focus:ring-2 focus:ring-[#2E75B6]/20 shadow-sm text-sm sm:text-base font-medium text-[#0E2A47] dark:text-white placeholder:text-slate-400 outline-none"
          />
          <Search className="w-5 h-5 text-[#2E75B6] dark:text-slate-400 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        <button
          type="button"
          onClick={() => navigate('/scan')}
          className="min-h-13 sm:min-h-14 px-6 rounded-2xl bg-[#0E2A47] hover:bg-[#163d66] dark:bg-[#2E75B6] dark:hover:bg-[#245f96] text-white font-extrabold text-sm sm:text-base shadow-sm flex items-center justify-center gap-2.5 shrink-0 transition-colors cursor-pointer"
        >
          <QrCode className="w-5 h-5 text-[#92C020] dark:text-white" />
          <span>Iniciar Recorrido / Escanear QR</span>
        </button>
      </section>

      {/* Date-Grouped Scheduled Rounds (Mobile/Tablet-First iGo&See Cards) */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-[#2E75B6]" />
            <h3 className="text-base sm:text-lg font-black text-[#0E2A47] dark:text-white">
              {dateHeading}
            </h3>
          </div>
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            {scheduledRounds.length} recorrido(s) programado(s)
          </span>
        </div>

        {scheduledRounds.length === 0 ? (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-8 text-center space-y-3">
            <Cpu className="w-10 h-10 text-[#2E75B6] mx-auto" />
            {templates.length > 0 && searchQuery.trim() ? (
              <>
                <h4 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                  Sin resultados para &ldquo;{searchQuery.trim()}&rdquo;
                </h4>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                  No se encontraron máquinas ni recorridos TPM con ese criterio de búsqueda.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="min-h-11 px-5 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm cursor-pointer"
                >
                  Limpiar Búsqueda
                </button>
              </>
            ) : (
              <>
                <h4 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                  Base de Planta en Limpio — Sin Máquinas ni TPMs Cargados
                </h4>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                  {isSupervisor
                    ? 'Aún no has dado de alta máquinas ni sus pasos de TPM / 5S. Ve a Admin para registrar tus equipos (ej. GROB 1) y a tus maquinistas.'
                    : 'Tu Supervisor / Líder aún no ha dado de alta las máquinas y pasos de TPM para este turno.'}
                </p>
                {isSupervisor && (
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className="min-h-12 px-5 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm cursor-pointer"
                  >
                    Ir a Admin para Agregar Máquinas y Personal
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {scheduledRounds.map((round) => {
            const isExpanded = expandedRoundId === round.template.id;
            return (
              <article
                key={round.template.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between"
              >
                {/* Lime / Corporate Blue / Amber Top Strip */}
                <div className={`h-2 w-full ${round.stripColor}`} />

                <div className="p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-md bg-[#ECEFF1] dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 text-[11px] font-extrabold uppercase tracking-wide">
                          {round.template.category}
                        </span>
                        <span className="text-xs font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {round.scheduleWindow}
                        </span>
                      </div>
                      <h4 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white mt-1.5">
                        {round.template.name}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {round.template.items.length} puntos · ~{round.template.estimatedMinutes} min ·{' '}
                        {round.template.applicableAreas.join(', ')}
                      </p>
                    </div>
                  </div>

                  {/* Clickable Blue Pending Machines Counter + Direct QR Scan CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedRoundId(isExpanded ? null : round.template.id)
                      }
                      className="min-h-12 px-3.5 rounded-xl bg-[#C2D6E2]/55 hover:bg-[#C2D6E2] dark:bg-slate-800 dark:hover:bg-slate-700 text-[#2E75B6] dark:text-[#60a5fa] font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>
                        {round.pendingCount} máquina{round.pendingCount === 1 ? '' : 's'} pendientes
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate('/scan')}
                      className="min-h-12 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Escanear QR</span>
                    </button>
                  </div>

                  {/* Expandable Machine List for Direct Audit Launch */}
                  {isExpanded && (
                    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {round.machines.map((machine) => (
                        <div
                          key={machine.id}
                          className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                              {machine.code}
                            </span>
                            <p className="text-xs font-bold text-[#0E2A47] dark:text-slate-100 truncate">
                              {machine.name}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/audit/${machine.id}/${round.template.id}`)
                            }
                            className="min-h-10 px-3 rounded-lg bg-[#92C020] hover:brightness-95 text-[#0E2A47] text-xs font-black flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                            <span>Iniciar</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        )}
      </section>

      {/* 4 Shift KPI Cards */}
      <section aria-label="Indicadores clave del turno" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KPICard
          title="% Cumplimiento TPM (Turno)"
          value={`${avgCompliance}%`}
          subtitle="Meta Schivo: ≥ 92% por turno"
          icon={CheckCircle2}
          accent={avgCompliance >= 92 ? 'emerald' : 'amber'}
          badge={avgCompliance >= 92 ? 'En Meta' : 'Atención'}
        />
        <KPICard
          title="Máquinas Operativas vs Falla"
          value={`${operationalCount} / ${assets.length}`}
          subtitle={`${faultCount} con paro · ${warningCount} en advertencia`}
          icon={Cpu}
          accent={faultCount > 0 ? 'red' : 'emerald'}
          badge={faultCount > 0 ? `${faultCount} Paro` : '100% OK'}
        />
        <KPICard
          title="Hallazgos / Tarjetas Rojas"
          value={String(openFindings.length)}
          subtitle={
            criticalOpenCount > 0
              ? `${criticalOpenCount} crítico(s) deteniendo equipo`
              : 'Sin paros críticos activos'
          }
          icon={AlertOctagon}
          accent={criticalOpenCount > 0 ? 'red' : openFindings.length > 0 ? 'amber' : 'emerald'}
          badge={criticalOpenCount > 0 ? 'Urgente' : 'Controlado'}
        />
        <KPICard
          title="Tiempo Promedio de Respuesta"
          value={avgResponseMinutes !== null ? `${avgResponseMinutes} min` : '—'}
          subtitle={
            avgResponseMinutes !== null
              ? 'MTTR de reacción Mantenimiento'
              : 'Sin hallazgos registrados'
          }
          icon={Clock}
          accent="cyan"
          badge="Meta < 15m"
        />
      </section>

      {/* Hourly Visual Compliance Board (Green / Red / Gray + TOTAL + Blue '+' Notes) */}
      <HourlyComplianceBoard departmentFilter={effectiveDepartment} />

      {/* Desktop / Supervisor Programming Calendar (Mes | Semana | Día) */}
      <ScheduleCalendar departmentFilter={effectiveDepartment} />

      {/* Weekly Compliance Chart */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
        <div className="h-1.5 bg-[#92C020]" />
        <div className="p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                Cumplimiento Semanal por Área (%)
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Comparativa diaria de GROB 350 y Nakamura-Tome
              </p>
            </div>
            <span className="inline-flex items-center px-3 py-1 rounded-lg bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-bold text-[#0E2A47] dark:text-slate-300 self-start sm:self-auto">
              Últimos 7 días
            </span>
          </div>

          {weeklyData.length === 0 ? (
            <div className="rounded-xl bg-[#ECEFF1]/60 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 py-12 px-4 text-center">
              <p className="text-sm font-bold text-slate-600 dark:text-slate-400">
                Aún no hay auditorías registradas para graficar cumplimiento por área.
              </p>
            </div>
          ) : (
            <div className="w-full min-w-0 h-72 sm:h-80">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={weeklyData} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={isDark ? '#1e293b' : '#e2e8f0'}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="day"
                    stroke={isDark ? '#94a3b8' : '#64748b'}
                    tick={{ fill: isDark ? '#cbd5e1' : '#0E2A47', fontSize: 12, fontWeight: 700 }}
                    axisLine={{ stroke: isDark ? '#334155' : '#cbd5e1' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    stroke={isDark ? '#94a3b8' : '#64748b'}
                    tick={{ fill: isDark ? '#94a3b8' : '#475569', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(14,42,71,0.05)' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#091A2C' : '#ffffff',
                      borderColor: isDark ? '#334155' : '#cbd5e1',
                      borderRadius: '12px',
                      color: isDark ? '#f8fafc' : '#0E2A47',
                      fontSize: '13px',
                      fontWeight: 600,
                    }}
                  />
                  <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px', fontWeight: 700 }} />
                  <Bar dataKey="GROB 350" fill="#2E75B6" radius={[6, 6, 0, 0]} maxBarSize={28} />
                  <Bar
                    dataKey="Nakamura-Tome"
                    fill="#92C020"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Audit History with Formal PDF & CSV Export */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
        <div className="h-1.5 bg-[#0E2A47] dark:bg-[#2E75B6]" />
        <div className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                Historial de Auditorías del Turno — {effectiveDepartment}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Exporta reportes oficiales de Schivo Manufacturing en PDF o CSV para Excel
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                disabled={auditRuns.length === 0}
                onClick={() => exportAuditsToCsv(auditRuns)}
                className="min-h-12 px-4 rounded-xl bg-[#ECEFF1] hover:bg-[#C2D6E2] dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-emerald-300 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#74B85B]" />
                <span>Exportar CSV (Excel)</span>
              </button>

              {isSuperAdmin && auditRuns.length > 0 && (
                <button
                  type="button"
                  disabled={isClearingHistory}
                  onClick={async () => {
                    if (
                      !window.confirm(
                        `¿Eliminar TODO el historial de auditorías (${auditRuns.length} registro(s))? Esta acción no se puede deshacer.`
                      )
                    ) {
                      return;
                    }
                    setIsClearingHistory(true);
                    try {
                      await clearAuditHistory();
                    } finally {
                      setIsClearingHistory(false);
                    }
                  }}
                  className="min-h-12 px-4 rounded-xl bg-[#E05252]/12 hover:bg-[#E05252] text-[#b52b2b] hover:text-white dark:text-red-300 dark:hover:text-white border border-[#E05252]/40 disabled:opacity-50 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isClearingHistory ? 'Eliminando...' : 'Limpiar Historial'}</span>
                </button>
              )}
            </div>
          </div>

          {auditRuns.length === 0 ? (
            <div className="rounded-xl bg-[#ECEFF1]/65 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-bold text-slate-600 dark:text-slate-400">
                Aún no se han registrado auditorías TPM en este turno.
              </p>
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {auditRuns.slice(0, 6).map((run) => {
              const tpl = templates.find((t) => t.id === run.templateId);
              return (
                <div
                  key={run.id}
                  className="rounded-xl bg-[#ECEFF1]/65 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                          {run.id}
                        </span>
                        <span className="text-xs font-extrabold text-[#0E2A47] dark:text-white">
                          {run.assetCode}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-extrabold text-[#0E2A47] dark:text-slate-300">
                          {run.department ?? 'Maquinado'}
                        </span>
                      </div>
                      <p className="text-sm font-extrabold text-[#0E2A47] dark:text-slate-100 mt-0.5">
                        {run.assetName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {run.templateName}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-black border shrink-0 ${
                        run.score >= 92
                          ? 'bg-[#74B85B]/15 border-[#74B85B]/40 text-[#2b6318] dark:text-[#74B85B]'
                          : run.score >= 80
                            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300'
                            : 'bg-[#E05252]/15 border-[#E05252]/40 text-[#b52b2b] dark:text-red-300'
                      }`}
                    >
                      {run.score}%
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {run.operatorName} · {run.completedAt}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void exportAuditRunToPdf(run, tpl)}
                        className="min-h-10 px-3 rounded-lg bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>

                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingRunId === run.id}
                          onClick={async () => {
                            if (
                              !window.confirm(
                                `¿Eliminar el registro ${run.id} (${run.assetCode} — ${run.operatorName}) del historial?`
                              )
                            ) {
                              return;
                            }
                            setDeletingRunId(run.id);
                            try {
                              await deleteAuditRun(run.id);
                            } finally {
                              setDeletingRunId(null);
                            }
                          }}
                          title="Eliminar auditoría (Solo Admin)"
                          aria-label={`Eliminar auditoría ${run.id}`}
                          className="w-10 h-10 rounded-lg bg-[#E05252]/12 hover:bg-[#E05252] text-[#E05252] hover:text-white border border-[#E05252]/35 disabled:opacity-50 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </div>
      </section>
    </div>
  );
};

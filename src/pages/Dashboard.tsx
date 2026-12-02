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
import { ArchivedEvidenceCard } from '../components/ArchivedEvidenceCard';
import { ChangeReasonModal } from '../components/ChangeReasonModal';
import { useGemba } from '../context/GembaContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { CURRENT_OPERATOR } from '../data/mockData';
import { exportAuditRunToPdf, exportAuditsToCsv } from '../utils/reportExporter';
import {
  DEPARTMENTS,
  formatTemplateRevision,
  getAssetActiveFaultText,
  isAssetStopped,
  isOperationalDepartment,
  type AuditRun,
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

function formatAuditTimestamp(createdAtIso?: string, fallbackLabel?: string): string {
  if (!createdAtIso) return fallbackLabel || '—';
  const parsed = new Date(createdAtIso);
  if (Number.isNaN(parsed.getTime())) return fallbackLabel || '—';
  const now = new Date();
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) return `Hoy ${hh}:${mm}`;
  if (diffDays === 1) return `Ayer ${hh}:${mm}`;
  const dayNum = parsed.getDate();
  const monthShort = parsed
    .toLocaleDateString('es-MX', { month: 'short' })
    .replace('.', '');
  return `${dayNum} ${monthShort} · ${hh}:${mm}`;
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
      .filter(
        ({ key }) =>
          runsByDayArea.has(`${key}|GROB 350`) || runsByDayArea.has(`${key}|Nakamura-Tome`)
      )
      .map(({ key, label }) => ({
        day: label,
        'GROB 350': avgOrZero(key, 'GROB 350'),
        'Nakamura-Tome': avgOrZero(key, 'Nakamura-Tome'),
      }));

    if (pointsWithData.length > 0) return pointsWithData;

    const hasAuditedGrob = assets.some(
      (a) => a.area === 'GROB 350' && a.lastAuditAt !== 'Sin recorrido'
    );
    const hasAuditedNaka = assets.some(
      (a) => a.area === 'Nakamura-Tome' && a.lastAuditAt !== 'Sin recorrido'
    );
    if (!hasAuditedGrob && !hasAuditedNaka) return [];

    const computeAreaAvg = (area: PlantArea) => {
      const areaAssets = assets.filter((a) => a.area === area && a.lastAuditAt !== 'Sin recorrido');
      if (areaAssets.length === 0) return 0;
      return Math.round(
        areaAssets.reduce((acc, item) => acc + item.lastCompliance, 0) / areaAssets.length
      );
    };

    return [
      {
        day: 'Hoy',
        'GROB 350': computeAreaAvg('GROB 350'),
        'Nakamura-Tome': computeAreaAvg('Nakamura-Tome'),
      },
    ];
  }, [assets, auditRuns]);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRoundId, setExpandedRoundId] = useState<string | null>(null);
  const [deletingRunId, setDeletingRunId] = useState<string | null>(null);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [historyFeedback, setHistoryFeedback] = useState<string | null>(null);
  const [pendingArchiveAction, setPendingArchiveAction] = useState<
    | { type: 'single'; run: AuditRun }
    | { type: 'clear'; scopeLabel: string; count: number }
    | null
  >(null);

  const handleConfirmArchiveAction = async (reason: string) => {
    if (!pendingArchiveAction) return;
    setHistoryFeedback(null);
    if (pendingArchiveAction.type === 'clear') {
      setIsClearingHistory(true);
      try {
        const targetDept =
          effectiveDepartment === 'Toda la Planta' ? undefined : effectiveDepartment;
        const res = await clearAuditHistory(targetDept, reason);
        if (!res.ok) {
          setHistoryFeedback(res.error ?? 'No se pudo archivar el historial de auditorías.');
        }
      } finally {
        setIsClearingHistory(false);
        setPendingArchiveAction(null);
      }
    } else {
      const { run } = pendingArchiveAction;
      setDeletingRunId(run.id);
      try {
        const res = await deleteAuditRun(run.id, reason);
        if (!res.ok) {
          setHistoryFeedback(res.error ?? 'No se pudo archivar la auditoría.');
        }
      } finally {
        setDeletingRunId(null);
        setPendingArchiveAction(null);
      }
    }
  };

  const operationalCount = assets.filter((a) => a.status === 'Operativa').length;
  const faultCount = assets.filter((a) => isAssetStopped(a)).length;
  const warningCount = assets.filter((a) => a.status === 'Advertencia').length;

  // Exclude stopped machines (exempt from TPM) from TPM compliance KPI denominator
  const auditedAssets = assets.filter(
    (a) => !isAssetStopped(a) && a.lastAuditAt !== 'Sin recorrido'
  );
  const avgCompliance =
    auditedAssets.length > 0
      ? Math.round(
          auditedAssets.reduce((acc, a) => acc + a.lastCompliance, 0) / auditedAssets.length
        )
      : 0;

  const openFindings = findings.filter((f) => f.status !== 'Resuelto');
  const criticalOpenCount = openFindings.filter((f) => f.severity === 'Critica').length;

  const findingsWithResponse = findings.filter(
    (f) => typeof f.responseMinutes === 'number' && !Number.isNaN(f.responseMinutes)
  );
  const avgResponseMinutes =
    findingsWithResponse.length > 0
      ? Math.round(
          findingsWithResponse.reduce((acc, f) => acc + (f.responseMinutes ?? 0), 0) /
            findingsWithResponse.length
        )
      : null;

  const dateHeading = useMemo(() => formatSpanishDateHeading(), []);

  // Build scheduled shift rounds grouped cleanly by template & area
  const scheduledRounds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return templates
      .map((tpl) => {
        const isMachineDedicated = tpl.id.startsWith('machine-tpl-');
        const directlyLinkedAssets = assets.filter(
          (a) =>
            (a.templateId || a.defaultTemplateId) === tpl.id ||
            (isMachineDedicated && `machine-tpl-${a.id}` === tpl.id)
        );
        const matchingAssets =
          isMachineDedicated || directlyLinkedAssets.length > 0
            ? directlyLinkedAssets
            : assets.filter(
                (a) =>
                  (a.department ?? 'Maquinado') === (tpl.department ?? 'Maquinado') &&
                  tpl.applicableAreas.includes(a.area)
              );
        const activeMatchingAssets = matchingAssets.filter((a) => !isAssetStopped(a));
        const pendingAssets = activeMatchingAssets.filter(
          (a) =>
            a.status !== 'Operativa' ||
            a.lastCompliance < 95 ||
            a.lastAuditAt === 'Sin recorrido' ||
            a.lastAuditAt.startsWith('Ayer')
        );
        const listForRound =
          pendingAssets.length > 0 ? pendingAssets : activeMatchingAssets.slice(0, 3);
        const stoppedMatchingAssets = matchingAssets.filter((a) => isAssetStopped(a));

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
          pendingCount: pendingAssets.length,
          machines: listForRound,
          stoppedMachines: stoppedMatchingAssets,
        };
      })
      .filter(
        (round) =>
          round.machines.length > 0 ||
          round.stoppedMachines.length > 0 ||
          effectiveDepartment === 'Toda la Planta'
      )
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
  const firstName = activeName.split(' ')[0];

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {dateHeading}
          </p>
          <h2 className="text-2xl sm:text-[26px] font-bold text-slate-900 dark:text-white tracking-[-0.025em] leading-tight">
            Hola, {firstName}
          </h2>
          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {user && (
              <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                #{user.employeeNumber}
              </span>
            )}
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>{activeShift}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg text-xs font-medium border ${
              !isOnline
                ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300'
                : pendingSyncCount > 0
                  ? 'bg-white dark:bg-[#0F1928] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                  : 'bg-white dark:bg-[#0F1928] border-slate-200/90 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {!isOnline ? (
              <>
                <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Offline ({pendingSyncCount})</span>
              </>
            ) : pendingSyncCount > 0 ? (
              <>
                <RefreshCw className={`w-3.5 h-3.5 text-[#0E2A47] dark:text-sky-400 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{pendingSyncCount} pend.</span>
              </>
            ) : (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-[#84B819]" />
                <span>Sincronizado · {lastSyncedAt}</span>
              </>
            )}
          </span>

          {canReportPlantIncidents && (
            <button
              type="button"
              onClick={() => navigate('/incidencias-planta')}
              className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Siren className="w-3.5 h-3.5 shrink-0" />
              <span>Reportar Problema</span>
            </button>
          )}

          {pendingSyncCount > 0 && isOnline && (
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={isSyncing}
              className="h-9 px-3.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer transition-colors"
            >
              {isSyncing ? 'Sincronizando...' : 'Sincronizar'}
            </button>
          )}

          {!isSuperAdmin && (
            <button
              type="button"
              onClick={() => navigate('/scan')}
              className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs sm:text-[13px] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-[#92C020] dark:text-white" />
              <span>Escanear QR</span>
            </button>
          )}
        </div>
      </section>

      {/* ACTIVE CRITICAL PLANT INCIDENTS BANNER */}
      {canViewPlantIncidents && (
        <PlantIncidentAlertBanner
          incidents={plantIncidents}
          onViewIncidents={() => navigate('/supervision?tab=incidencias')}
        />
      )}

      {/* SUPER_ADMIN COMPACT INLINE DEPARTMENT FILTER */}
      {isSuperAdmin && (
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5 mr-1 shrink-0">
              <Building2 className="w-3.5 h-3.5" />
              Área:
            </span>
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
                  className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    isSelected
                      ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                      : isConfig
                        ? 'bg-transparent border-slate-200/80 dark:border-slate-800 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:bg-white dark:hover:bg-slate-900'
                        : 'bg-white dark:bg-[#0F1928] border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{dept}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      isSelected ? 'text-white/75' : 'text-slate-400 dark:text-slate-500'
                    }`}
                    title="Auditorías registradas"
                  >
                    {deptRunsCount}
                  </span>
                  {deptOpenCount > 0 && (
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" title={`${deptOpenCount} hallazgos abiertos`} />
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {isSelectedDeptConfiguring && (
        <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-amber-200/90 dark:border-amber-500/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              Módulo en configuración · {effectiveDepartment}
            </span>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {effectiveDepartment} aún no tiene máquinas operativas asignadas ({profiles.filter((p) => (p.department ?? 'Maquinado') === effectiveDepartment).length} usuario(s) registrados).
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Puedes dar de alta a sus líderes y personal desde el panel de Supervisión.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/supervision')}
            className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
          >
            <Users className="w-4 h-4" />
            <span>Ir a Supervisión de {effectiveDepartment}</span>
          </button>
        </section>
      )}

      {/* 4 Shift KPI Cards (Immediately visible above the fold) */}
      <section aria-label="Indicadores clave del turno" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KPICard
          title="Cumplimiento TPM (Turno)"
          value={auditedAssets.length > 0 ? `${avgCompliance}%` : '—'}
          subtitle="Meta Schivo: ≥ 92% por turno"
          icon={CheckCircle2}
          accent={
            auditedAssets.length === 0
              ? 'cyan'
              : avgCompliance >= 92
                ? 'emerald'
                : 'amber'
          }
          badge={
            auditedAssets.length === 0
              ? 'Sin recorridos'
              : avgCompliance >= 92
                ? 'En meta'
                : 'Atención'
          }
        />
        <KPICard
          title="Máquinas Operativas"
          value={`${operationalCount} / ${assets.length}`}
          subtitle={`${faultCount} con paro · ${warningCount} en advertencia`}
          icon={Cpu}
          accent={assets.length === 0 ? 'cyan' : faultCount > 0 ? 'red' : 'emerald'}
          badge={
            assets.length === 0
              ? 'Sin equipos'
              : faultCount > 0
                ? `${faultCount} Paro`
                : 'Operando'
          }
        />
        <KPICard
          title="Tarjetas Rojas Abiertas"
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

      {/* Clean 3-Step Onboarding Guide when plant/department has no machines or audits yet */}
      {assets.length === 0 && auditRuns.length === 0 && !isSelectedDeptConfiguring ? (
        <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#84B819] font-semibold">
                Puesta en marcha · {effectiveDepartment}
              </p>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight mt-0.5">
                Configura tu planta en 3 pasos
              </h3>
              <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
                Al registrar tu primera máquina se activarán automáticamente el tablero hora por hora, el calendario y las gráficas de cumplimiento.
              </p>
            </div>
            {isSupervisor && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs shrink-0 cursor-pointer transition-colors self-start sm:self-auto"
              >
                Abrir Administración
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* Step 1: Personnel */}
            <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-400">01</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      profiles.length > 0
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {profiles.length > 0 ? `${profiles.length} registrado(s)` : 'Pendiente'}
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Alta de personal
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Registra operadores y supervisores con su número de empleado, turno y área asignada.
                </p>
              </div>
              {isSupervisor && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline text-left cursor-pointer"
                >
                  Gestionar personal →
                </button>
              )}
            </div>

            {/* Step 2: Machines & QR */}
            <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-400">02</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-amber-800 dark:text-amber-300">
                    Siguiente paso
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Máquinas, pasos TPM y QR
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Da de alta tus estaciones (ej. GROB 1), define sus puntos de inspección e imprime sus etiquetas QR.
                </p>
              </div>
              {isSupervisor && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline text-left cursor-pointer"
                >
                  Agregar máquinas →
                </button>
              )}
            </div>

            {/* Step 3: First Floor Audit */}
            <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-400">03</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                    En espera
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Primer recorrido en piso
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Los operadores y líderes escanean el QR en máquina para ejecutar su TPM y reportar hallazgos en vivo.
                </p>
              </div>
              {!isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/scan')}
                  className="text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline text-left cursor-pointer"
                >
                  Ir al escáner QR →
                </button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <>
      {/* Scheduled Rounds + Inline Search */}
      <section className="space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarDays className="w-4 h-4 text-slate-400" />
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
              Recorridos Programados
            </h3>
            <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
              ({scheduledRounds.length})
            </span>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar máquina, área o TPM..."
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-colors"
            />
          </div>
        </div>

        {scheduledRounds.length === 0 ? (
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-7 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center shrink-0">
                <Cpu className="w-5 h-5 text-slate-500 dark:text-slate-400" />
              </div>
              <div className="space-y-1">
                {templates.length > 0 && searchQuery.trim() ? (
                  <>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Sin resultados para &ldquo;{searchQuery.trim()}&rdquo;
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No se encontraron máquinas ni recorridos TPM con ese criterio de búsqueda.
                    </p>
                  </>
                ) : (
                  <>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Sin máquinas ni recorridos TPM configurados
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl leading-relaxed">
                      {isSupervisor
                        ? 'Registra tus equipos (ej. GROB 1) y sus puntos de revisión en Administración para comenzar a operar en piso.'
                        : 'Tu Supervisor / Líder aún no ha dado de alta las máquinas y pasos de TPM para este turno.'}
                    </p>
                  </>
                )}
              </div>
            </div>

            {templates.length > 0 && searchQuery.trim() ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs shrink-0 cursor-pointer transition-colors"
              >
                Limpiar búsqueda
              </button>
            ) : (
              isSupervisor && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs shrink-0 cursor-pointer transition-colors"
                >
                  Configurar en Admin
                </button>
              )
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {scheduledRounds.map((round) => {
              const isExpanded = expandedRoundId === round.template.id;
              return (
                <article
                  key={round.template.id}
                  className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        <span className={`w-2 h-2 rounded-full ${round.stripColor}`} />
                        {round.template.category}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {round.scheduleWindow}
                      </span>
                    </div>
                    <h4 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                      {round.template.name}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {round.template.items.length} puntos · ~{round.template.estimatedMinutes} min ·{' '}
                      {round.template.applicableAreas.join(', ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedRoundId(isExpanded ? null : round.template.id)
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100/90 hover:bg-slate-200/80 dark:bg-slate-800/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>
                        {`${round.pendingCount} ${
                          round.pendingCount === 1
                            ? 'máquina pendiente'
                            : 'máquinas pendientes'
                        }`}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {!isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => navigate('/scan')}
                        className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Escanear QR</span>
                      </button>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      {round.machines.length === 0 && round.stoppedMachines.length === 0 ? (
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-dashed border-slate-200 dark:border-slate-800 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Aún no hay máquinas vinculadas a esta plantilla.
                          </p>
                          {isSupervisor && (
                            <button
                              type="button"
                              onClick={() => navigate('/admin')}
                              className="h-7 px-2.5 rounded-md bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-[11px] font-semibold cursor-pointer transition-colors"
                            >
                              Asignar en Admin
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          {round.machines.map((machine) => (
                            <div
                              key={machine.id}
                              className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-sky-400">
                                  {machine.code}
                                </span>
                                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {machine.name}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  navigate(`/audit/${machine.id}/${round.template.id}`)
                                }
                                className="h-8 px-3 rounded-md bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                <span>Iniciar</span>
                              </button>
                            </div>
                          ))}
                          {round.stoppedMachines.map((machine) => {
                            const faultText = getAssetActiveFaultText(
                              machine,
                              findings.filter(
                                (f) =>
                                  f.assetId === machine.id &&
                                  f.status !== 'Resuelto' &&
                                  (f.status as string) !== 'Cerrado'
                              )
                            );
                            return (
                              <div
                                key={machine.id}
                                className="rounded-lg bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/35 px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <span className="font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                    {machine.code} · Exenta de TPM
                                  </span>
                                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                    {machine.name}
                                  </p>
                                  <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300 truncate">
                                    Detenida por falla: {faultText}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => navigate('/tickets')}
                                  className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
                                >
                                  Hallazgo
                                </button>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Hourly Visual Compliance Board */}
      <HourlyComplianceBoard departmentFilter={effectiveDepartment} />

      {/* Desktop / Supervisor Programming Calendar */}
      <ScheduleCalendar departmentFilter={effectiveDepartment} />

      {/* Weekly Compliance Chart */}
      <section className="bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
          <div>
            <h3 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Cumplimiento Semanal por Área (%)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {effectiveDepartment === 'Maquinado' || effectiveDepartment === 'Toda la Planta'
                ? 'Comparativa diaria de GROB 350 y Nakamura-Tome'
                : `Tendencia diaria de cumplimiento en ${effectiveDepartment}`}
            </p>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 text-[11px] font-medium text-slate-600 dark:text-slate-300 self-start sm:self-auto">
            Últimos 7 días
          </span>
        </div>

        {weeklyData.length === 0 ? (
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 py-10 px-4 text-center">
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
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
                  tick={{ fill: isDark ? '#cbd5e1' : '#334155', fontSize: 12, fontWeight: 500 }}
                  axisLine={{ stroke: isDark ? '#1e293b' : '#e2e8f0' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  stroke={isDark ? '#94a3b8' : '#64748b'}
                  tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip
                  cursor={{ fill: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.03)' }}
                  contentStyle={{
                    backgroundColor: isDark ? '#0B1220' : '#ffffff',
                    borderColor: isDark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    color: isDark ? '#f8fafc' : '#0f172a',
                    fontSize: '12px',
                    fontWeight: 500,
                    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.1)',
                  }}
                />
                <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px', fontWeight: 500 }} />
                <Bar dataKey="GROB 350" fill="#0E2A47" radius={[5, 5, 0, 0]} maxBarSize={28} />
                <Bar
                  dataKey="Nakamura-Tome"
                  fill="#84B819"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={28}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Audit History with Formal PDF & CSV Export */}
      <section className="bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Historial de Auditorías — {effectiveDepartment}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Reportes oficiales exportables en PDF o CSV para Excel
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              disabled={auditRuns.length === 0}
              onClick={() => exportAuditsToCsv(auditRuns)}
              className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Exportar CSV</span>
            </button>

            {isSuperAdmin && auditRuns.length > 0 && (
              <button
                type="button"
                disabled={isClearingHistory}
                onClick={() => {
                  const scopeLabel =
                    effectiveDepartment === 'Toda la Planta'
                      ? 'de TODA LA PLANTA'
                      : `del departamento de ${effectiveDepartment}`;
                  setPendingArchiveAction({
                    type: 'clear',
                    scopeLabel,
                    count: auditRuns.length,
                  });
                }}
                className="h-9 px-3.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 disabled:opacity-40 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isClearingHistory ? 'Archivando...' : 'Archivar Historial'}</span>
              </button>
            )}
          </div>
        </div>

        {historyFeedback && (
          <div className="rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <span>{historyFeedback}</span>
            <button
              type="button"
              onClick={() => setHistoryFeedback(null)}
              className="text-xs font-semibold underline cursor-pointer shrink-0"
            >
              Cerrar
            </button>
          </div>
        )}

        {auditRuns.length === 0 ? (
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center">
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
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
                  className="rounded-lg bg-slate-50/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] font-semibold text-[#0E2A47] dark:text-sky-400">
                          {run.assetCode}
                        </span>
                        <span className="text-[11px] text-slate-400">·</span>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {run.department ?? 'Maquinado'}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 truncate">
                        {run.assetName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {run.templateName}{' '}
                        <span className="font-mono text-[10px] text-[#2E75B6] dark:text-sky-400">
                          ({run.documentCode ?? 'FOR-TPM-01'} ·{' '}
                          {formatTemplateRevision(run.templateVersion)})
                        </span>
                      </p>
                      {run.evidenceArchived && (
                        <div className="mt-2">
                          <ArchivedEvidenceCard
                            archiveReference={run.archiveReference}
                            compact
                          />
                        </div>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold border shrink-0 ${
                        run.score >= 92
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                          : run.score >= 80
                            ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300'
                            : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {run.score}%
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200/70 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {run.operatorName} · {formatAuditTimestamp(run.createdAtIso, run.completedAt)}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          void exportAuditRunToPdf(run, tpl).catch(() => {
                            setHistoryFeedback('No se pudo generar el PDF de la auditoría.');
                          });
                        }}
                        className="h-8 px-2.5 rounded-md bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>

                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingRunId === run.id}
                          onClick={() => setPendingArchiveAction({ type: 'single', run })}
                          title="Archivar auditoría (Soft Delete — Solo Admin)"
                          aria-label={`Archivar auditoría ${run.id}`}
                          className="w-8 h-8 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}

      <ChangeReasonModal
        isOpen={Boolean(pendingArchiveAction)}
        title={
          pendingArchiveAction?.type === 'clear'
            ? 'Archivar Historial de Auditorías (Soft Delete)'
            : 'Archivar Registro de Auditoría (Soft Delete)'
        }
        subtitle={
          pendingArchiveAction?.type === 'clear'
            ? `Se ocultarán ${pendingArchiveAction.count} registro(s) ${pendingArchiveAction.scopeLabel} de la vista operativa, conservándolos íntegros en base de datos para trazabilidad ISO.`
            : pendingArchiveAction
              ? `Se archivará el folio ${pendingArchiveAction.run.id} (${pendingArchiveAction.run.assetCode} — ${pendingArchiveAction.run.operatorName}) sin borrado físico.`
              : undefined
        }
        badge={
          pendingArchiveAction?.type === 'single'
            ? `${pendingArchiveAction.run.id} · ${pendingArchiveAction.run.assetCode}`
            : pendingArchiveAction
              ? `${pendingArchiveAction.count} registros`
              : undefined
        }
        confirmLabel="Confirmar Archivo (Soft Delete)"
        variant="danger"
        suggestedReasons={[
          'Registro de prueba / capacitación de operador',
          'Auditoría duplicada en el mismo turno',
          'Cierre de periodo y archivo de registros operativos',
        ]}
        isSubmitting={isClearingHistory || Boolean(deletingRunId)}
        onCancel={() => setPendingArchiveAction(null)}
        onConfirm={(reason) => handleConfirmArchiveAction(reason)}
      />
    </div>
  );
};

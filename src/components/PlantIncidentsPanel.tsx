import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudOff,
  Droplets,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  Flame,
  FlaskConical,
  Fuel,
  Image as ImageIcon,
  KeyRound,
  Lock,
  PlayCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  PLANT_INCIDENT_CATEGORY_LIST,
  isAssetMechanicalFault,
  type PlantIncident,
  type PlantIncidentStatus,
  type PlantIncidentType,
  type PowerOutageWarmupChoice,
  type SupervisionDepartmentFilter,
} from '../types/database';
import { exportPlantIncidentsToCsv } from '../utils/reportExporter';
import {
  PlantIncidentLiveTimer,
  formatDurationHuman,
  getIncidentElapsedSeconds,
} from './PlantIncidentLiveTimer';

type IncidentPeriodFilter = 'Diario' | 'Semanal' | 'Mensual';

interface PlantIncidentsPanelProps {
  selectedDepartment: SupervisionDepartmentFilter;
  onNotify?: (message: string) => void;
}

function getCategoryVisual(type: PlantIncidentType) {
  switch (type) {
    case 'falta_agua':
      return {
        icon: Droplets,
        iconBg: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
        borderAccent: 'border-l-[#E05252]',
      };
    case 'apagon_luz':
      return {
        icon: Zap,
        iconBg: 'bg-[#E05252]/15 text-[#E05252] dark:text-red-300',
        borderAccent: 'border-l-[#E05252]',
      };
    case 'bajo_combustible':
      return {
        icon: Fuel,
        iconBg: 'bg-[#F59E0B]/15 text-[#b45309] dark:text-amber-300',
        borderAccent: 'border-l-[#F59E0B]',
      };
    case 'falta_quimico':
      return {
        icon: FlaskConical,
        iconBg: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
        borderAccent: 'border-l-[#2E75B6]',
      };
  }
}

function isIncidentInPeriod(incident: PlantIncident, period: IncidentPeriodFilter): boolean {
  const ts = Date.parse(incident.createdAtIso);
  if (Number.isNaN(ts)) return true;
  const now = new Date();
  const incDate = new Date(ts);

  if (period === 'Diario') {
    return (
      incDate.getFullYear() === now.getFullYear() &&
      incDate.getMonth() === now.getMonth() &&
      incDate.getDate() === now.getDate()
    );
  }
  const days = period === 'Semanal' ? 7 : 30;
  const diffMs = now.getTime() - ts;
  return diffMs >= -60_000 && diffMs <= days * 24 * 60 * 60 * 1000;
}

function formatDateTimeShort(iso?: string, fallback?: string): string {
  if (!iso) return fallback || '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback || '—';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const PlantIncidentsPanel: React.FC<PlantIncidentsPanelProps> = ({
  selectedDepartment,
  onNotify,
}) => {
  const navigate = useNavigate();
  const { user, isSuperAdmin, canReportPlantIncidents } = useAuth();
  const { assets, plantIncidents, updatePlantIncidentStatus, resolvePlantIncident } = useGemba();

  const [typeFilter, setTypeFilter] = useState<'Todas' | PlantIncidentType>('Todas');
  const [statusFilter, setStatusFilter] = useState<'Todos' | PlantIncidentStatus>('Todos');
  const [periodFilter, setPeriodFilter] = useState<IncidentPeriodFilter>('Semanal');

  const [closingIncident, setClosingIncident] = useState<PlantIncident | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [signaturePassword, setSignaturePassword] = useState('');
  const [showSignaturePassword, setShowSignaturePassword] = useState(false);
  const [batchWarmupChoice, setBatchWarmupChoice] = useState<PowerOutageWarmupChoice | ''>('');
  const [perMachineWarmupOverrides, setPerMachineWarmupOverrides] = useState<
    Record<string, PowerOutageWarmupChoice>
  >({});
  const [showPerMachineChoices, setShowPerMachineChoices] = useState(false);
  const [closeModalError, setCloseModalError] = useState<string | null>(null);
  const [isProcessingId, setIsProcessingId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);

  // Scope by department: super_admin respects selectedDepartment; leaders see plant incidents (or filtered to Maquinado/Calidad)
  const scopedIncidents = useMemo(() => {
    if (isSuperAdmin) {
      if (selectedDepartment === 'Toda la Planta') return plantIncidents;
      return plantIncidents.filter((inc) => inc.department === selectedDepartment);
    }
    return plantIncidents;
  }, [plantIncidents, isSuperAdmin, selectedDepartment]);

  const filteredIncidents = useMemo(() => {
    return scopedIncidents.filter((inc) => {
      const okType = typeFilter === 'Todas' || inc.type === typeFilter;
      const okStatus = statusFilter === 'Todos' || inc.status === statusFilter;
      const okPeriod = isIncidentInPeriod(inc, periodFilter);
      return okType && okStatus && okPeriod;
    });
  }, [scopedIncidents, typeFilter, statusFilter, periodFilter]);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const activeCount = scopedIncidents.filter((i) => i.status !== 'Resuelto').length;
  const criticalOpenCount = scopedIncidents.filter(
    (i) => i.status !== 'Resuelto' && i.severity === 'Critica'
  ).length;
  const resolvedInPeriodCount = filteredIncidents.filter((i) => i.status === 'Resuelto').length;

  useEffect(() => {
    if (activeCount === 0 && !closingIncident) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeCount, closingIncident]);

  const closingAffectedMachines = useMemo(() => {
    if (!closingIncident || closingIncident.type !== 'apagon_luz') return [];
    return assets
      .filter(
        (a) =>
          a.status === 'Detenida por Planta' &&
          a.activePlantIncidentId === closingIncident.id
      )
      .sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));
  }, [assets, closingIncident]);

  const closingProtectedMechanicalMachines = useMemo(() => {
    if (!closingIncident || closingIncident.type !== 'apagon_luz') return [];
    return assets.filter(
      (a) => (a.department ?? 'Maquinado') === 'Maquinado' && isAssetMechanicalFault(a)
    );
  }, [assets, closingIncident]);

  const closingElapsedMinutesExact = useMemo(() => {
    if (!closingIncident) return 0;
    const anchorIso = closingIncident.startedAtIso ?? closingIncident.createdAtIso;
    return getIncidentElapsedSeconds(anchorIso, nowTick) / 60;
  }, [closingIncident, nowTick]);

  const closingPowerRule = useMemo<
    'under_40' | 'supervisor_40_60' | 'mandatory_over_60' | null
  >(() => {
    if (!closingIncident || closingIncident.type !== 'apagon_luz') return null;
    if (closingElapsedMinutesExact < 40) return 'under_40';
    if (closingElapsedMinutesExact <= 60) return 'supervisor_40_60';
    return 'mandatory_over_60';
  }, [closingIncident, closingElapsedMinutesExact]);

  const openCloseModal = (inc: PlantIncident) => {
    setClosingIncident(inc);
    setResolutionNotes('');
    setSignaturePassword('');
    setShowSignaturePassword(false);
    setBatchWarmupChoice('');
    setPerMachineWarmupOverrides({});
    setShowPerMachineChoices(false);
    setCloseModalError(null);
  };

  const totalDowntimeSeconds = useMemo(() => {
    return filteredIncidents.reduce((acc, inc) => {
      if (inc.status === 'Resuelto') {
        return acc + (inc.durationSeconds ?? (inc.durationMinutes ?? 0) * 60);
      }
      return acc + getIncidentElapsedSeconds(inc.startedAtIso ?? inc.createdAtIso, nowTick);
    }, 0);
  }, [filteredIncidents, nowTick]);

  const handleSetInAttention = async (inc: PlantIncident) => {
    setIsProcessingId(inc.id);
    try {
      const res = await updatePlantIncidentStatus(inc.id, 'En Atención');
      if (res.ok) {
        onNotify?.(`Incidencia ${inc.id} marcada como "En Atención".`);
      } else if (res.error) {
        onNotify?.(res.error);
      }
    } finally {
      setIsProcessingId(null);
    }
  };

  const handleConfirmResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingIncident) return;
    setCloseModalError(null);

    const isPowerOutage = closingIncident.type === 'apagon_luz';
    if (isPowerOutage) {
      if (closingPowerRule === 'supervisor_40_60') {
        const missingAny =
          closingAffectedMachines.length > 0
            ? closingAffectedMachines.some((m) => {
                const choice = perMachineWarmupOverrides[m.id] ?? batchWarmupChoice;
                return choice !== 'operate' && choice !== 'warmup';
              })
            : batchWarmupChoice !== 'operate' && batchWarmupChoice !== 'warmup';
        if (missingAny) {
          setCloseModalError(
            'Duración entre 40 y 60 minutos: selecciona la decisión de Warm-Up (Operar directo o Enviar a Warm-Up) antes de firmar.'
          );
          return;
        }
      }
      if (signaturePassword.trim().length < 4) {
        setCloseModalError(
          'Ingresa tu contraseña personal para completar la Firma Electrónica (21 CFR Part 11).'
        );
        return;
      }
    }

    setIsProcessingId(closingIncident.id);
    try {
      const res = await resolvePlantIncident(closingIncident.id, {
        resolutionNotes,
        resolvedBy: user ? `${user.name} (#${user.employeeNumber})` : undefined,
        signaturePassword: isPowerOutage ? signaturePassword.trim() : undefined,
        warmupDecisions:
          isPowerOutage && closingPowerRule === 'supervisor_40_60'
            ? {
                default: batchWarmupChoice || undefined,
                overrides: perMachineWarmupOverrides,
              }
            : undefined,
      });
      if (res.ok && res.incident) {
        const summarySuffix = res.decisionSummary ? ` · ${res.decisionSummary}` : '';
        onNotify?.(
          `Incidencia ${closingIncident.id} cerrada. Tiempo total de afectación: ${formatDurationHuman(res.incident.durationSeconds)}${summarySuffix}.`
        );
        setClosingIncident(null);
        setResolutionNotes('');
        setSignaturePassword('');
        setBatchWarmupChoice('');
        setPerMachineWarmupOverrides({});
        setCloseModalError(null);
      } else if (res.error) {
        setCloseModalError(res.error);
      }
    } finally {
      setIsProcessingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Actions */}
      <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 tracking-tight">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            Incidencias Generales de Planta
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Bitácora de infraestructura y suministros para respaldo de productividad (
            {isSuperAdmin ? `Vista: ${selectedDepartment}` : `Depto: ${user?.department ?? 'Maquinado'}`})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canReportPlantIncidents && (
            <button
              type="button"
              onClick={() => navigate('/incidencias-planta')}
              className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Reportar Problema</span>
            </button>
          )}

          <button
            type="button"
            disabled={filteredIncidents.length === 0}
            onClick={() => exportPlantIncidentsToCsv(filteredIncidents, periodFilter)}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Exportar CSV ({periodFilter})</span>
          </button>
        </div>
      </section>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Incidencias Activas
          </p>
          <p
            className={`text-2xl font-mono font-bold tabular-nums mt-1.5 ${
              activeCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
            }`}
          >
            {activeCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Abiertas o en atención
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Críticas Sin Resolver
          </p>
          <p
            className={`text-2xl font-mono font-bold tabular-nums mt-1.5 ${
              criticalOpenCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
            }`}
          >
            {criticalOpenCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Agua / Luz / Químico agotado
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Tiempo Afectación ({periodFilter})
          </p>
          <p className="text-2xl font-mono font-bold tabular-nums mt-1.5 text-slate-900 dark:text-white">
            {formatDurationHuman(totalDowntimeSeconds)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Respaldo de productividad
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Resueltas ({periodFilter})
          </p>
          <p className="text-2xl font-mono font-bold tabular-nums mt-1.5 text-emerald-600 dark:text-emerald-400">
            {resolvedInPeriodCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            De {filteredIncidents.length} filtrada(s)
          </p>
        </div>
      </div>

      {/* Filters Bar */}
      <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            Filtros de Historial
          </span>

          {/* Period Filter (Diario / Semanal / Mensual) */}
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5 border border-slate-200/80 dark:border-slate-800">
            {(['Diario', 'Semanal', 'Mensual'] as IncidentPeriodFilter[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriodFilter(p)}
                className={`h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  periodFilter === p
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>{p}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          {/* Type Filter */}
          <div className="space-y-1 lg:col-span-5">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
              Tipo de Incidencia
            </label>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'Todas' | PlantIncidentType)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
            >
              <option value="Todas">Todas las categorías</option>
              {PLANT_INCIDENT_CATEGORY_LIST.map((cat) => (
                <option key={cat.type} value={cat.type}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="space-y-1 lg:col-span-7">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
              Estado de Atención
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  { value: 'Todos', label: 'Todos' },
                  { value: 'Activo', label: 'Activos' },
                  { value: 'En Atención', label: 'En Atención' },
                  { value: 'Resuelto', label: 'Resueltos' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setStatusFilter(opt.value)}
                  className={`h-10 px-2.5 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors cursor-pointer ${
                    statusFilter === opt.value
                      ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Incidents List */}
      {filteredIncidents.length === 0 ? (
        <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-9 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 stroke-[1.75]" />
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            Sin incidencias registradas con los filtros actuales
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Cambia el rango de fechas ({periodFilter}) o filtros para revisar eventos anteriores.
          </p>
        </section>
      ) : (
        <div className="space-y-3.5">
          {filteredIncidents.map((inc) => {
            const visual = getCategoryVisual(inc.type);
            const Icon = visual.icon;
            const isOpen = inc.status !== 'Resuelto';
            const severityBadgeClass =
              inc.severity === 'Critica'
                ? 'bg-[#E05252] text-white'
                : inc.severity === 'Alta'
                  ? 'bg-[#F59E0B] text-[#0E2A47]'
                  : 'bg-[#2E75B6] text-white';
            const statusBadgeClass =
              inc.status === 'Activo'
                ? 'bg-[#E05252]/15 text-[#c93636] dark:text-red-300 border-[#E05252]/40'
                : inc.status === 'En Atención'
                  ? 'bg-[#F59E0B]/15 text-[#92400e] dark:text-amber-300 border-[#F59E0B]/40'
                  : 'bg-[#74B85B]/15 text-[#2b6318] dark:text-[#98db7f] border-[#74B85B]/40';

            return (
              <article
                key={inc.id}
                className={`rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-4 ${visual.borderAccent} shadow-sm overflow-hidden`}
              >
                <div className="p-4 sm:p-5 space-y-3">
                  {/* Top Row */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${visual.iconBg}`}
                      >
                        <Icon className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-black text-[#2E75B6] dark:text-cyan-400">
                            {inc.id}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${severityBadgeClass}`}
                          >
                            {inc.severity === 'Critica' ? 'CRÍTICA' : inc.severity.toUpperCase()}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${statusBadgeClass}`}
                          >
                            {inc.status === 'Activo' ? 'Activo / Abierto' : inc.status}
                          </span>
                          {!inc.synced && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#92400e] dark:text-amber-300 text-[10px] font-extrabold">
                              <CloudOff className="w-3 h-3" />
                              Pendiente sync
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-black text-[#0E2A47] dark:text-white leading-snug">
                          {inc.title}
                        </h3>

                        <p className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                          <span>
                            Depto: <strong className="text-[#0E2A47] dark:text-slate-200">{inc.department}</strong>
                          </span>
                          <span>•</span>
                          <span>{inc.shift}</span>
                          <span>•</span>
                          <span>Reportó: {inc.reportedBy}</span>
                          <span>•</span>
                          <span>Inicio: {formatDateTimeShort(inc.createdAtIso, inc.createdAt)}</span>
                        </p>
                      </div>
                    </div>

                    {/* Timer / Total Duration Badge */}
                    <div className="flex flex-col sm:items-end gap-1 shrink-0">
                      {isOpen ? (
                        <>
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {inc.type === 'apagon_luz'
                              ? 'Cronómetro de Apagón'
                              : 'Tiempo Activo'}
                          </span>
                          <PlantIncidentLiveTimer
                            createdAtIso={inc.createdAtIso}
                            highlight={inc.type === 'apagon_luz' || inc.severity === 'Critica'}
                          />
                        </>
                      ) : (
                        <>
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Tiempo Total de Afectación
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#74B85B]/15 text-[#2b6318] dark:text-[#98db7f] font-mono font-black text-xs">
                            <Clock className="w-3.5 h-3.5" />
                            {formatDurationHuman(
                              inc.durationSeconds ?? (inc.durationMinutes ?? 0) * 60
                            )}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Automatic Operational Impact Box */}
                  <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-start gap-2.5">
                    {inc.severity === 'Critica' ? (
                      <AlertOctagon className="w-4 h-4 text-[#E05252] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                    )}
                    <div className="text-xs text-[#0E2A47] dark:text-slate-200 leading-relaxed">
                      <span className="font-black uppercase text-[10px] tracking-wider text-slate-500 dark:text-slate-400 block">
                        Impacto Operativo Registrado (Gerencia)
                      </span>
                      <span className="font-bold">{inc.operationalImpact}</span>
                    </div>
                  </div>

                  {/* Chemical Specific Details */}
                  {inc.type === 'falta_quimico' && inc.chemicalName && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-purple-500/12 border border-purple-500/30 text-purple-800 dark:text-purple-200 font-extrabold">
                        Químico: {inc.chemicalName}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg font-extrabold ${
                          inc.chemicalStatus === 'agotado'
                            ? 'bg-[#E05252]/15 text-[#c93636] dark:text-red-300'
                            : 'bg-[#F59E0B]/15 text-[#92400e] dark:text-amber-300'
                        }`}
                      >
                        {inc.chemicalStatus === 'agotado'
                          ? 'Estado: Agotado (Crítico)'
                          : 'Estado: Por terminarse (Preventivo)'}
                      </span>
                    </div>
                  )}

                  {/* Notes & Optional Photo */}
                  {(inc.notes || inc.photoDataUrl) && (
                    <div className="flex flex-col sm:flex-row gap-3 items-start">
                      {inc.notes && (
                        <div className="flex-1 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
                          <span className="font-extrabold text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                            Notas del Líder
                          </span>
                          {inc.notes}
                        </div>
                      )}
                      {inc.photoDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              src: inc.photoDataUrl!,
                              title: `${inc.id} — ${inc.title}`,
                            })
                          }
                          className="group relative w-28 h-20 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 shrink-0 cursor-pointer"
                        >
                          <img
                            src={inc.photoDataUrl}
                            alt={inc.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold inline-flex items-center gap-1">
                            <ImageIcon className="w-3 h-3" />
                            Foto
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Attention / Resolution Traceability */}
                  {(inc.attendedBy || inc.resolvedBy) && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      {inc.attendedBy && (
                        <span>
                          <strong className="text-[#0E2A47] dark:text-slate-200">
                            En atención:
                          </strong>{' '}
                          {inc.attendedBy} ({formatDateTimeShort(inc.attendedAtIso, inc.attendedAt)})
                        </span>
                      )}
                      {inc.resolvedBy && (
                        <span>
                          <strong className="text-[#2b6318] dark:text-[#98db7f]">Resuelto:</strong>{' '}
                          {inc.resolvedBy} ({formatDateTimeShort(inc.resolvedAtIso, inc.resolvedAt)})
                        </span>
                      )}
                      {inc.resolutionNotes && (
                        <span className="w-full text-slate-700 dark:text-slate-300 font-medium">
                          <strong>Nota de cierre:</strong> {inc.resolutionNotes}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Action Buttons for Open Incidents */}
                  {isOpen && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2">
                      {inc.status === 'Activo' && (
                        <button
                          type="button"
                          disabled={isProcessingId === inc.id}
                          onClick={() => void handleSetInAttention(inc)}
                          className="min-h-11 px-4 rounded-xl bg-[#F59E0B] hover:bg-[#d97706] disabled:opacity-60 text-[#0E2A47] font-black text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <Wrench className="w-4 h-4" />
                          <span>Marcar En Atención</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isProcessingId === inc.id}
                        onClick={() => openCloseModal(inc)}
                        className="min-h-11 px-4 rounded-xl bg-[#74B85B] hover:bg-[#5ea145] disabled:opacity-60 text-white font-black text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <PlayCircle className="w-4 h-4" />
                        <span>
                          {inc.type === 'apagon_luz'
                            ? 'Marcar Estabilizado / Resuelto'
                            : 'Marcar como Resuelto'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Resolve Plant Incident Modal */}
      {closingIncident && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setClosingIncident(null)}
        >
          <div
            className="max-w-xl w-full my-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold tracking-tight flex items-center gap-2">
                  {closingIncident.type === 'apagon_luz' && (
                    <Zap className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span>
                    {closingIncident.type === 'apagon_luz'
                      ? 'Cerrar Falla Eléctrica y Definir Recuperación'
                      : 'Cerrar Incidencia de Planta'}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 truncate">
                  <span className="font-mono">{closingIncident.id}</span> · {closingIncident.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClosingIncident(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmResolve} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Duración de afectación (validada en servidor)
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Inicio:{' '}
                    {formatDateTimeShort(
                      closingIncident.startedAtIso ?? closingIncident.createdAtIso,
                      closingIncident.createdAt
                    )}
                  </p>
                </div>
                <PlantIncidentLiveTimer
                  createdAtIso={closingIncident.startedAtIso ?? closingIncident.createdAtIso}
                  highlight={closingIncident.type === 'apagon_luz'}
                />
              </div>

              {/* Power Outage Duration Rules (<40m / 40-60m / >60m) */}
              {closingIncident.type === 'apagon_luz' && (
                <div className="space-y-3">
                  {closingPowerRule === 'under_40' && (
                    <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-700/60 p-3.5 space-y-1">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Duración menor a 40 min — Sin Warm-Up requerido
                      </p>
                      <p className="text-xs text-emerald-900/90 dark:text-emerald-100/90 leading-relaxed">
                        Al confirmar con tu Firma Electrónica,{' '}
                        <strong>
                          {closingAffectedMachines.length > 0
                            ? `${closingAffectedMachines.length} máquina(s) en "Detenida por Planta"`
                            : 'todas las máquinas CNC en "Detenida por Planta"'}
                        </strong>{' '}
                        regresarán automáticamente a estado <strong>Operativa</strong> y cerrarán
                        su registro de tiempo muerto eléctrico.
                      </p>
                    </div>
                  )}

                  {closingPowerRule === 'supervisor_40_60' && (
                    <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-600/70 p-4 space-y-3">
                      <div className="space-y-1">
                        <p className="text-xs font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          Duración entre 40 y 60 min — Decisión obligatoria del Líder/Supervisor
                        </p>
                        <p className="text-xs text-amber-900/90 dark:text-amber-100/90 leading-relaxed">
                          Selecciona cómo se recuperarán las{' '}
                          <strong>
                            {closingAffectedMachines.length > 0
                              ? `${closingAffectedMachines.length} máquina(s) CNC`
                              : 'máquinas CNC'}
                          </strong>{' '}
                          afectadas por esta falla eléctrica antes de emitir tu Firma Electrónica:
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setBatchWarmupChoice('operate');
                            setCloseModalError(null);
                          }}
                          className={`text-left rounded-xl p-3.5 border-2 transition-all cursor-pointer ${
                            batchWarmupChoice === 'operate'
                              ? 'bg-emerald-600 border-emerald-700 text-white shadow-sm'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-emerald-400'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <PlayCircle className="w-4 h-4 shrink-0" />
                            <span className="text-xs sm:text-sm font-extrabold">
                              Opción A — Poner en Operación (Empezar a maquinar sin Warm-Up)
                            </span>
                          </div>
                          <p
                            className={`text-[11px] mt-1 ${
                              batchWarmupChoice === 'operate'
                                ? 'text-emerald-50'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Las máquinas regresan directamente a Operativa y queda registrado bajo
                            tu nombre que autorizaste arranque directo.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setBatchWarmupChoice('warmup');
                            setCloseModalError(null);
                          }}
                          className={`text-left rounded-xl p-3.5 border-2 transition-all cursor-pointer ${
                            batchWarmupChoice === 'warmup'
                              ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-sm'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-amber-400'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Flame className="w-4 h-4 shrink-0" />
                            <span className="text-xs sm:text-sm font-extrabold">
                              Opción B — Enviar a Warm-Up
                            </span>
                          </div>
                          <p
                            className={`text-[11px] mt-1 ${
                              batchWarmupChoice === 'warmup'
                                ? 'text-slate-900/90 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            Las máquinas pasan a &ldquo;En Warm-Up&rdquo; manteniendo el cronómetro
                            de tiempo muerto corriendo sin reinicio hasta que cada operador confirme
                            el término del calentamiento.
                          </p>
                        </button>
                      </div>

                      {closingAffectedMachines.length > 0 && (
                        <div className="pt-1 border-t border-amber-300/60 dark:border-amber-700/50">
                          <button
                            type="button"
                            onClick={() => setShowPerMachineChoices((prev) => !prev)}
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-300 hover:underline cursor-pointer"
                          >
                            {showPerMachineChoices ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            <span>
                              Personalizar decisión máquina por máquina (
                              {closingAffectedMachines.length} equipo(s))
                            </span>
                          </button>

                          {showPerMachineChoices && (
                            <div className="mt-2.5 space-y-2 max-h-44 overflow-y-auto pr-1">
                              {closingAffectedMachines.map((machine) => {
                                const effectiveChoice =
                                  perMachineWarmupOverrides[machine.id] ?? batchWarmupChoice;
                                return (
                                  <div
                                    key={machine.id}
                                    className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                        {machine.name}
                                      </p>
                                      <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                        {machine.code} · {machine.area}
                                      </p>
                                    </div>
                                    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPerMachineWarmupOverrides((prev) => ({
                                            ...prev,
                                            [machine.id]: 'operate',
                                          }));
                                          setCloseModalError(null);
                                        }}
                                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                                          effectiveChoice === 'operate'
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                        }`}
                                      >
                                        Operar
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPerMachineWarmupOverrides((prev) => ({
                                            ...prev,
                                            [machine.id]: 'warmup',
                                          }));
                                          setCloseModalError(null);
                                        }}
                                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                                          effectiveChoice === 'warmup'
                                            ? 'bg-amber-500 text-slate-950'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                        }`}
                                      >
                                        Warm-Up
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {closingPowerRule === 'mandatory_over_60' && (
                    <div className="rounded-xl bg-orange-50 dark:bg-orange-950/35 border-2 border-orange-400 dark:border-orange-600/70 p-3.5 space-y-1.5">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-orange-800 dark:text-orange-300 flex items-center gap-1.5">
                        <Flame className="w-4 h-4 shrink-0" />
                        Duración mayor a 60 min — Warm-Up Obligatorio Automático
                      </p>
                      <p className="text-xs text-orange-950/90 dark:text-orange-100/90 leading-relaxed">
                        Sin opción a omitir (forzado por servidor). Al firmar el cierre, las{' '}
                        <strong>
                          {closingAffectedMachines.length > 0
                            ? `${closingAffectedMachines.length} máquina(s)`
                            : 'todas las máquinas CNC'}
                        </strong>{' '}
                        en &ldquo;Detenida por Planta&rdquo; pasarán automáticamente a{' '}
                        <strong>En Warm-Up</strong> y el cronómetro de tiempo muerto continuará
                        corriendo sin interrupción hasta que cada operador confirme el término.
                      </p>
                    </div>
                  )}

                  {closingProtectedMechanicalMachines.length > 0 && (
                    <div className="rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <strong>Equipos protegidos con Tarjeta Roja mecánica:</strong>{' '}
                      {closingProtectedMechanicalMachines.map((m) => m.name).join(', ')} (permanecen
                      en <strong>Con Falla</strong> sin modificarse).
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Acción realizada / Nota de cierre (Opcional)
                </label>
                <textarea
                  rows={2}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder="Ej. Suministro eléctrico estabilizado por CFE / subestación verificada..."
                  className="w-full p-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6] resize-none"
                />
              </div>

              {/* Mandatory 21 CFR Part 11 Electronic Signature for Power Outage Closure */}
              {closingIncident.type === 'apagon_luz' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Firma Electrónica: {user?.name ?? 'Líder'} (#{user?.employeeNumber ?? '—'})
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#0E2A47] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#92C020]">
                      <KeyRound className="w-3 h-3" />
                      21 CFR Part 11
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="outage-esig-password"
                      className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                    >
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      Re-ingresa tu Contraseña para Firmar el Cierre{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="outage-esig-password"
                        type={showSignaturePassword ? 'text' : 'password'}
                        required
                        maxLength={128}
                        autoComplete="current-password"
                        value={signaturePassword}
                        onChange={(e) => {
                          setSignaturePassword(e.target.value);
                          setCloseModalError(null);
                        }}
                        placeholder="Contraseña personal del Líder / Supervisor"
                        className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2E75B6] focus:outline-none focus:ring-2 focus:ring-[#2E75B6]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignaturePassword((prev) => !prev)}
                        aria-label={showSignaturePassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {showSignaturePassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {closeModalError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                  {closeModalError}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setClosingIncident(null)}
                  className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    isProcessingId === closingIncident.id ||
                    (closingIncident.type === 'apagon_luz' &&
                      (signaturePassword.trim().length < 4 ||
                        (closingPowerRule === 'supervisor_40_60' &&
                          closingAffectedMachines.length > 0 &&
                          closingAffectedMachines.some((m) => {
                            const c = perMachineWarmupOverrides[m.id] ?? batchWarmupChoice;
                            return c !== 'operate' && c !== 'warmup';
                          }))))
                  }
                  className="flex-1 h-10 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
                >
                  {isProcessingId === closingIncident.id
                    ? 'Validando firma y aplicando...'
                    : closingIncident.type === 'apagon_luz'
                      ? 'Firmar y Confirmar Cierre Eléctrico'
                      : 'Confirmar Cierre y Guardar Duración'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-2xl w-full rounded-xl bg-white dark:bg-[#0F1928] overflow-hidden shadow-2xl border border-slate-200/20 dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#091626] text-white flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-semibold truncate">
                {lightboxImage.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="w-full max-h-[75vh] object-contain bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
};

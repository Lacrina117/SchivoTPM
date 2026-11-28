import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  CloudOff,
  Droplets,
  FileSpreadsheet,
  Filter,
  FlaskConical,
  Fuel,
  Image as ImageIcon,
  PlayCircle,
  Plus,
  ShieldAlert,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  PLANT_INCIDENT_CATEGORY_LIST,
  type PlantIncident,
  type PlantIncidentStatus,
  type PlantIncidentType,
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
  const { plantIncidents, updatePlantIncidentStatus, resolvePlantIncident } = useGemba();

  const [typeFilter, setTypeFilter] = useState<'Todas' | PlantIncidentType>('Todas');
  const [statusFilter, setStatusFilter] = useState<'Todos' | PlantIncidentStatus>('Todos');
  const [periodFilter, setPeriodFilter] = useState<IncidentPeriodFilter>('Semanal');

  const [closingIncident, setClosingIncident] = useState<PlantIncident | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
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

  const activeCount = scopedIncidents.filter((i) => i.status !== 'Resuelto').length;
  const criticalOpenCount = scopedIncidents.filter(
    (i) => i.status !== 'Resuelto' && i.severity === 'Critica'
  ).length;
  const resolvedInPeriodCount = filteredIncidents.filter((i) => i.status === 'Resuelto').length;

  const totalDowntimeSeconds = useMemo(() => {
    return filteredIncidents.reduce((acc, inc) => {
      if (inc.status === 'Resuelto') {
        return acc + (inc.durationSeconds ?? (inc.durationMinutes ?? 0) * 60);
      }
      return acc + getIncidentElapsedSeconds(inc.createdAtIso);
    }, 0);
  }, [filteredIncidents]);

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
    setIsProcessingId(closingIncident.id);
    try {
      const res = await resolvePlantIncident(closingIncident.id, {
        resolutionNotes,
        resolvedBy: user ? `${user.name} (#${user.employeeNumber})` : undefined,
      });
      if (res.ok && res.incident) {
        onNotify?.(
          `Incidencia ${closingIncident.id} cerrada. Tiempo total de afectación: ${formatDurationHuman(res.incident.durationSeconds)}.`
        );
        setClosingIncident(null);
        setResolutionNotes('');
      } else if (res.error) {
        onNotify?.(res.error);
      }
    } finally {
      setIsProcessingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Actions */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-black text-[#0E2A47] dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-[#E05252]" />
            Incidencias Generales de Planta
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Bitácora de eventos de infraestructura y suministros para respaldo de productividad (
            {isSuperAdmin ? `Vista: ${selectedDepartment}` : `Depto: ${user?.department ?? 'Maquinado'}`})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canReportPlantIncidents && (
            <button
              type="button"
              onClick={() => navigate('/incidencias-planta')}
              className="min-h-11 px-4 rounded-xl bg-[#E05252] hover:bg-[#c83e3e] text-white font-black text-xs sm:text-sm inline-flex items-center gap-2 shadow-sm cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Reportar Problema de Planta</span>
            </button>
          )}

          <button
            type="button"
            disabled={filteredIncidents.length === 0}
            onClick={() => exportPlantIncidentsToCsv(filteredIncidents, periodFilter)}
            className="min-h-11 px-4 rounded-xl bg-[#ECEFF1] hover:bg-[#C2D6E2]/70 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-emerald-300 font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#74B85B]" />
            <span>Exportar CSV ({periodFilter})</span>
          </button>
        </div>
      </section>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-sm">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Incidencias Activas
          </p>
          <p
            className={`text-2xl sm:text-3xl font-black mt-1 ${
              activeCount > 0 ? 'text-[#E05252]' : 'text-[#74B85B]'
            }`}
          >
            {activeCount}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
            Abiertas o en atención
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-sm">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Críticas Sin Resolver
          </p>
          <p
            className={`text-2xl sm:text-3xl font-black mt-1 ${
              criticalOpenCount > 0 ? 'text-[#E05252]' : 'text-[#0E2A47] dark:text-white'
            }`}
          >
            {criticalOpenCount}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
            Agua / Luz / Químico agotado
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-sm">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Tiempo Afectación ({periodFilter})
          </p>
          <p className="text-2xl sm:text-3xl font-black mt-1 text-[#2E75B6] dark:text-cyan-400">
            {formatDurationHuman(totalDowntimeSeconds)}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
            Respaldo de productividad
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-sm">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Resueltas ({periodFilter})
          </p>
          <p className="text-2xl sm:text-3xl font-black mt-1 text-[#74B85B]">
            {resolvedInPeriodCount}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
            De {filteredIncidents.length} filtrada(s)
          </p>
        </div>
      </div>

      {/* Filters Bar */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Filter className="w-4 h-4 text-[#2E75B6]" />
            Filtros de Historial de Incidencias
          </span>

          {/* Period Filter (Diario / Semanal / Mensual) */}
          <div className="inline-flex rounded-xl bg-[#ECEFF1] dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800">
            {(['Diario', 'Semanal', 'Mensual'] as IncidentPeriodFilter[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriodFilter(p)}
                className={`min-h-9 px-3 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  periodFilter === p
                    ? 'bg-[#0E2A47] dark:bg-[#2E75B6] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#0E2A47] dark:hover:text-white'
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
          <div className="space-y-1.5 lg:col-span-5">
            <label className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Tipo de Incidencia
            </label>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'Todas' | PlantIncidentType)}
              className="w-full h-11 px-3 py-2 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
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
          <div className="space-y-1.5 lg:col-span-7">
            <label className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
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
                  className={`min-h-11 px-2.5 rounded-xl text-xs font-extrabold border whitespace-nowrap transition-colors cursor-pointer ${
                    statusFilter === opt.value
                      ? 'bg-[#2E75B6] border-[#2E75B6] text-white'
                      : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-300 hover:bg-[#C2D6E2]/50'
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
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2 shadow-sm">
          <CheckCircle2 className="w-10 h-10 mx-auto text-[#74B85B]" />
          <p className="text-sm sm:text-base font-black text-[#0E2A47] dark:text-white">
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
                        onClick={() => {
                          setClosingIncident(inc);
                          setResolutionNotes('');
                        }}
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
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClosingIncident(null)}
        >
          <div
            className="max-w-lg w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black">Cerrar Incidencia de Planta</h3>
                <p className="text-xs text-[#C2D6E2]">
                  {closingIncident.id} · {closingIncident.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClosingIncident(null)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmResolve} className="p-5 space-y-4">
              <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Duración de Afectación a Registrar
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Inicio: {formatDateTimeShort(closingIncident.createdAtIso, closingIncident.createdAt)}
                  </p>
                </div>
                <PlantIncidentLiveTimer
                  createdAtIso={closingIncident.createdAtIso}
                  highlight={closingIncident.type === 'apagon_luz'}
                />
              </div>

              {closingIncident.type === 'apagon_luz' && (
                <div className="rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 px-3.5 py-2.5 text-xs font-bold text-[#92400e] dark:text-amber-200">
                  Recuerda: tras restablecer energía, las máquinas CNC requieren de 1 a 2 horas de
                  warm-up antes de recuperar productividad nominal.
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                  Acción realizada / Nota de cierre (Opcional)
                </label>
                <textarea
                  rows={3}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder="Ej. Suministro restablecido, cisterna llena, tanque de gas cambiado o químico surtido..."
                  className="w-full p-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setClosingIncident(null)}
                  className="min-h-12 px-4 rounded-xl bg-[#ECEFF1] dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 font-extrabold text-sm cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessingId === closingIncident.id}
                  className="flex-1 min-h-12 rounded-xl bg-[#74B85B] hover:bg-[#5ea145] disabled:opacity-60 text-white font-black text-sm cursor-pointer"
                >
                  {isProcessingId === closingIncident.id
                    ? 'Guardando cierre...'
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
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-2xl w-full rounded-2xl bg-white dark:bg-slate-900 overflow-hidden shadow-2xl border border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0E2A47] text-white flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-extrabold truncate">
                {lightboxImage.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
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

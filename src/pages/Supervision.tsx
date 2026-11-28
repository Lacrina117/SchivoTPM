import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileDown,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import {
  exportSupervisionReportToCsv,
  exportSupervisionReportToPdf,
  type SupervisionExportRow,
} from '../utils/reportExporter';
import {
  evaluatePreviousShiftHandover,
  isRunInCurrentShift,
  isRunToday,
  isRunWithinDays,
} from '../utils/shiftHandoverCheck';
import type { Asset, PlantArea, ShiftName } from '../types';

type PeriodView = 'Hoy' | 'Semanal' | 'Mensual';

interface FollowUpLog {
  assetId: string;
  action: string;
  recordedBy: string;
  recordedAt: string;
}

const AREAS: ('Todas' | PlantArea)[] = [
  'Todas',
  'Tornos CNC',
  'Centros de Maquinado',
  'Ensamble',
];

const SHIFTS: ('Todos' | ShiftName)[] = ['Todos', 'Turno Día', 'Turno Noche'];

const FOLLOWUP_STORAGE_KEY = 'schivo_supervision_followups_v1';

function loadFollowUps(): Record<string, FollowUpLog> {
  try {
    const raw = localStorage.getItem(FOLLOWUP_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, FollowUpLog>;
  } catch {
    // Ignore storage errors
  }
  return {};
}

export const Supervision: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { assets, auditRuns, findings, createQuickTicket, refreshFromCloud } = useGemba();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const initialShiftParam = searchParams.get('shift');
  const initialOnlyMissed = searchParams.get('onlyMissed') === '1';

  const [period, setPeriod] = useState<PeriodView>('Hoy');
  const [areaFilter, setAreaFilter] = useState<'Todas' | PlantArea>('Todas');
  const [shiftFilter, setShiftFilter] = useState<'Todos' | ShiftName>(
    initialShiftParam === 'Turno Día' || initialShiftParam === 'Turno Noche'
      ? initialShiftParam
      : 'Todos'
  );
  const [onlyMissedFilter, setOnlyMissedFilter] = useState<boolean>(initialOnlyMissed);
  const [assetFilter, setAssetFilter] = useState<string>('Todas');

  useEffect(() => {
    const paramShift = searchParams.get('shift');
    const paramMissed = searchParams.get('onlyMissed') === '1';
    if (paramShift === 'Turno Día' || paramShift === 'Turno Noche') {
      setShiftFilter(paramShift);
    }
    if (paramMissed) {
      setOnlyMissedFilter(true);
    }
  }, [searchParams]);

  const handoverReport = useMemo(
    () => evaluatePreviousShiftHandover(assets, auditRuns),
    [assets, auditRuns]
  );

  const [followUps, setFollowUps] = useState<Record<string, FollowUpLog>>(loadFollowUps);
  const [activeAlertAsset, setActiveAlertAsset] = useState<{
    asset: Asset;
    shift: ShiftName;
    responsibleName: string;
    employeeNumber: string;
    overdueLabel: string;
  } | null>(null);
  const [followUpNote, setFollowUpNote] = useState('');
  const [createEscalationTicket, setCreateEscalationTicket] = useState(true);
  const [isSavingFollowUp, setIsSavingFollowUp] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Build master supervision compliance dataset strictly from real live assets, runs & findings
  const masterRows = useMemo(() => {
    const inspectingPreviousShift =
      shiftFilter === handoverReport.windowInfo.previousShift || onlyMissedFilter;

    return assets.map((asset) => {
      const handoverOmission = handoverReport.omissions.find((o) => o.assetId === asset.id);
      const latestRunToday = auditRuns.find(
        (r) => r.assetId === asset.id && (isRunInCurrentShift(r) || isRunToday(r))
      );
      const hasCompletedToday = Boolean(latestRunToday);

      const openAssetFindings = findings.filter(
        (f) => f.assetId === asset.id && f.status !== 'Resuelto'
      );

      let tpmState: SupervisionExportRow['tpmState'] = 'Completado';
      if (!hasCompletedToday || (inspectingPreviousShift && Boolean(handoverOmission))) {
        tpmState = 'NO REALIZADO';
      } else if (
        asset.status !== 'Operativa' ||
        openAssetFindings.length > 0 ||
        (latestRunToday && latestRunToday.noCumpleCount > 0)
      ) {
        tpmState = 'Con Hallazgos';
      }

      const detectedShift: ShiftName =
        inspectingPreviousShift && handoverOmission
          ? handoverReport.windowInfo.previousShift
          : latestRunToday?.shift?.includes('Noche')
            ? 'Turno Noche'
            : handoverOmission && !hasCompletedToday
              ? handoverReport.windowInfo.previousShift
              : user?.shift ?? 'Turno Día';

      const responsibleName =
        latestRunToday?.operatorName ??
        handoverOmission?.responsibleName ??
        (asset.operator && asset.operator !== 'Por asignar' && asset.operator !== 'Sin asignar'
          ? asset.operator
          : 'Sin registro de operador');
      const employeeNumber =
        latestRunToday?.operatorEmployeeNumber ?? handoverOmission?.employeeNumber ?? '—';
      const deliveryTime = latestRunToday
        ? latestRunToday.completedAt
        : 'Sin registro en turno';

      const baseCompliance = hasCompletedToday
        ? latestRunToday?.score ?? asset.lastCompliance
        : 0;
      const runsWeekly = auditRuns.filter(
        (r) => r.assetId === asset.id && isRunWithinDays(r, 7)
      );
      const runsMonthly = auditRuns.filter(
        (r) => r.assetId === asset.id && isRunWithinDays(r, 30)
      );
      let compliancePercent = baseCompliance;
      let periodDetail = hasCompletedToday
        ? `Entregado (${openAssetFindings.length} hallazgo(s))`
        : 'Pendiente de realizar en turno';

      if (period === 'Semanal') {
        compliancePercent =
          runsWeekly.length > 0
            ? Math.round(
                runsWeekly.reduce((acc, r) => acc + r.score, 0) / runsWeekly.length
              )
            : 0;
        periodDetail = `${runsWeekly.length} registro(s) TPM en últimos 7 días`;
      } else if (period === 'Mensual') {
        compliancePercent =
          runsMonthly.length > 0
            ? Math.round(
                runsMonthly.reduce((acc, r) => acc + r.score, 0) / runsMonthly.length
              )
            : 0;
        periodDetail = `${runsMonthly.length} registro(s) TPM en últimos 30 días`;
      }

      const missingTags: string[] = [];
      if (handoverOmission?.missingTpm) missingTags.push('Falta TPM');
      if (handoverOmission?.missing5s) missingTags.push('Falta 5S');

      const overdueLabel =
        tpmState === 'NO REALIZADO'
          ? missingTags.length > 0
            ? `${missingTags.join(' · ')} (${handoverReport.windowInfo.previousShiftLabel})`
            : 'Sin TPM registrado en el turno actual'
          : undefined;

      return {
        asset,
        assetCode: asset.code,
        assetName: asset.name,
        area: asset.area,
        shift: detectedShift,
        tpmState,
        missingTpm: Boolean(handoverOmission?.missingTpm),
        missing5s: Boolean(handoverOmission?.missing5s),
        responsibleName,
        employeeNumber,
        deliveryTime,
        compliancePercent,
        periodDetail,
        overdueLabel,
      };
    });
  }, [assets, auditRuns, findings, period, user, handoverReport, shiftFilter, onlyMissedFilter]);

  // All missed TPM alerts for the top Critical Alert Center
  const missedTpmAlerts = useMemo(
    () => masterRows.filter((row) => row.tpmState === 'NO REALIZADO'),
    [masterRows]
  );

  // Filtered rows for Master Table & Exports
  const filteredRows = useMemo(() => {
    return masterRows.filter((row) => {
      const okArea = areaFilter === 'Todas' || row.area === areaFilter;
      const okShift = shiftFilter === 'Todos' || row.shift === shiftFilter;
      const okAsset = assetFilter === 'Todas' || row.asset.id === assetFilter;
      const okMissed = !onlyMissedFilter || row.tpmState === 'NO REALIZADO';
      return okArea && okShift && okAsset && okMissed;
    });
  }, [masterRows, areaFilter, shiftFilter, assetFilter, onlyMissedFilter]);

  const completedCount = filteredRows.filter((r) => r.tpmState === 'Completado').length;
  const findingsCount = filteredRows.filter((r) => r.tpmState === 'Con Hallazgos').length;
  const missedCount = filteredRows.filter((r) => r.tpmState === 'NO REALIZADO').length;
  const overallRate =
    filteredRows.length > 0
      ? Math.round(
          filteredRows.reduce((acc, r) => acc + r.compliancePercent, 0) / filteredRows.length
        )
      : 0;

  const periodLabel =
    period === 'Hoy' ? 'Hoy (Por Turno)' : period === 'Semanal' ? 'Semanal' : 'Mensual';

  const filterSummary = `Área: ${areaFilter} · Turno: ${shiftFilter} · Máquina: ${
    assetFilter === 'Todas'
      ? 'Todas'
      : assets.find((a) => a.id === assetFilter)?.code ?? assetFilter
  }`;

  const handleSaveFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAlertAsset || !followUpNote.trim() || isSavingFollowUp) return;

    setIsSavingFollowUp(true);
    try {
      const now = new Date();
      const stamp = `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const entry: FollowUpLog = {
        assetId: activeAlertAsset.asset.id,
        action: followUpNote.trim(),
        recordedBy: user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor',
        recordedAt: stamp,
      };

      const next = { ...followUps, [activeAlertAsset.asset.id]: entry };
      setFollowUps(next);
      try {
        localStorage.setItem(FOLLOWUP_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }

      if (createEscalationTicket) {
        const empSuffix =
          activeAlertAsset.employeeNumber && activeAlertAsset.employeeNumber !== '—'
            ? ` #${activeAlertAsset.employeeNumber}`
            : '';
        await createQuickTicket({
          assetId: activeAlertAsset.asset.id,
          category: 'TPM',
          itemTitle: `Omisión de TPM en Entrega de Turno (${activeAlertAsset.shift})`,
          description: `Seguimiento Supervisor: ${followUpNote.trim()} (Responsable turno: ${activeAlertAsset.responsibleName}${empSuffix}).`,
          severity: 'Media',
        });
      }

      setToastMsg(
        `Seguimiento registrado para ${activeAlertAsset.asset.code} (${activeAlertAsset.asset.name}).`
      );
      setFollowUpNote('');
      setActiveAlertAsset(null);
    } finally {
      setIsSavingFollowUp(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Steel-Blue Corporate Sub-Header */}
      <section className="-mx-3.5 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-4 bg-[#C2D6E2] dark:bg-slate-800 border-b border-slate-300/80 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0E2A47] text-[#92C020] text-[11px] font-black uppercase tracking-wider mb-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            Panel Exclusivo de Supervisión &amp; Líderes
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-white tracking-tight">
            Control de Entrega de Turno y Cumplimiento TPM
          </h1>
          <p className="text-xs sm:text-sm font-bold text-[#0E2A47]/80 dark:text-slate-300">
            Schivo Manufacturing Mexico SA de CV · Auditoría de responsables por turno ({user?.name} #{user?.employeeNumber})
          </p>
        </div>

        {/* Export Supervision Reports (PDF / Excel CSV) + Live Cloud Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={async () => {
              setIsRefreshing(true);
              try {
                await refreshFromCloud();
                setToastMsg('Datos actualizados en vivo desde Supabase.');
              } catch {
                setToastMsg('No se pudo conectar con Supabase. Mostrando datos locales.');
              } finally {
                setIsRefreshing(false);
              }
            }}
            className="min-h-12 px-4 rounded-xl bg-[#92C020] hover:brightness-95 text-[#0E2A47] font-black text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-all"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar En Vivo</span>
          </button>

          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={() =>
              exportSupervisionReportToPdf(
                filteredRows,
                periodLabel,
                filterSummary,
                user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor'
              )
            }
            className="min-h-12 px-4 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#2E75B6] dark:hover:bg-[#235d94] disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
          >
            <FileDown className="w-4 h-4" />
            <span>Exportar PDF ({period})</span>
          </button>

          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={() => exportSupervisionReportToCsv(filteredRows, periodLabel)}
            className="min-h-12 px-4 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-emerald-300 font-extrabold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#74B85B]" />
            <span>Exportar Excel (CSV)</span>
          </button>
        </div>
      </section>

      {toastMsg && (
        <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B] px-4 py-3 text-sm font-bold text-[#2b6318] dark:text-[#98db7f] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-[#74B85B] shrink-0" />
            {toastMsg}
          </span>
          <button type="button" onClick={() => setToastMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. CRITICAL SHIFT-HANDOFF ALERTS CENTER (TPM NO REALIZADO) */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#E05252]/65 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 bg-[#E05252] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-5 h-5 animate-pulse shrink-0" />
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wide">
                Alertas de Entrega de Turno (TPM Pendiente)
              </h2>
              <p className="text-[11px] sm:text-xs text-white/90 font-medium">
                Máquinas activas sin registro de TPM completado en el turno/día actual
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-white text-[#E05252] text-xs font-black">
            {missedTpmAlerts.length} Omisión(es) Crítica(s)
          </span>
        </div>

        <div className="p-4 sm:p-5">
          {missedTpmAlerts.length === 0 ? (
            <div className="rounded-xl bg-[#74B85B]/12 border border-[#74B85B]/40 p-4 flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-[#74B85B] shrink-0" />
              <div>
                <p className="text-sm font-extrabold text-[#2b6318] dark:text-[#98db7f]">
                  ¡100% de entregas de turno cubiertas!
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Todas las máquinas activas cuentan con su registro TPM del turno actual.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {missedTpmAlerts.map((alert) => {
                const loggedFollowUp = followUps[alert.asset.id];
                return (
                  <div
                    key={alert.asset.id}
                    className="rounded-xl bg-[#E05252]/8 dark:bg-[#E05252]/12 border border-[#E05252]/40 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black text-[#b52b2b] dark:text-red-300">
                              {alert.assetCode}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-[#F59E0B] text-[#0E2A47] text-[10px] font-black uppercase">
                              {alert.shift} Omitido
                            </span>
                          </div>
                          <h3 className="text-base font-black text-[#0E2A47] dark:text-white mt-0.5">
                            {alert.assetName}
                          </h3>
                          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Área: {alert.area}
                          </p>
                        </div>

                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E05252] text-white text-[11px] font-extrabold shrink-0">
                          <Clock className="w-3.5 h-3.5" />
                          Sin TPM
                        </span>
                      </div>

                      <div className="rounded-lg bg-white/80 dark:bg-slate-950/70 border border-[#E05252]/25 px-3 py-2 text-xs space-y-1">
                        <p className="text-[#0E2A47] dark:text-slate-200 font-bold flex items-center gap-1.5">
                          <UserCheck className="w-3.5 h-3.5 text-[#2E75B6]" />
                          Último maquinista asignado:{' '}
                          <span>
                            {alert.responsibleName}
                            {alert.employeeNumber && alert.employeeNumber !== '—'
                              ? ` (#${alert.employeeNumber})`
                              : ''}
                          </span>
                        </p>
                        <p className="text-[#b52b2b] dark:text-red-300 font-extrabold flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {alert.overdueLabel}
                        </p>
                      </div>

                      {loggedFollowUp && (
                        <div className="rounded-lg bg-[#74B85B]/15 border border-[#74B85B]/40 px-3 py-2 text-xs text-[#2b6318] dark:text-[#98db7f]">
                          <strong>Seguimiento ({loggedFollowUp.recordedAt}):</strong>{' '}
                          {loggedFollowUp.action}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAlertAsset({
                            asset: alert.asset,
                            shift: alert.shift,
                            responsibleName: alert.responsibleName,
                            employeeNumber: alert.employeeNumber,
                            overdueLabel: alert.overdueLabel ?? 'Vencido',
                          });
                          setFollowUpNote(loggedFollowUp?.action ?? '');
                        }}
                        className="min-h-12 flex-1 px-4 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#E05252] dark:hover:bg-[#c43d3d] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        <span>Registrar Seguimiento / Acción</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            alert.asset.defaultTemplateId
                              ? `/audit/${alert.asset.id}/${alert.asset.defaultTemplateId}`
                              : `/audit/${alert.asset.id}`
                          )
                        }
                        className="min-h-12 px-3.5 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-white font-extrabold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Wrench className="w-4 h-4" />
                        <span>Ejecutar TPM</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 2. TOTAL VIEW FILTERS (Hoy | Semanal | Mensual + Area, Machine, Shift) */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Period Tabs */}
          <div className="inline-flex rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-1">
            {(
              [
                { value: 'Hoy', label: 'Hoy (Por Turno)' },
                { value: 'Semanal', label: 'Semanal' },
                { value: 'Mensual', label: 'Mensual' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                className={`min-h-11 px-4 rounded-lg text-xs sm:text-sm font-extrabold transition-colors cursor-pointer ${
                  period === opt.value
                    ? 'bg-[#2E75B6] text-white shadow-xs'
                    : 'text-[#0E2A47] dark:text-slate-400 hover:bg-white/70 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Summary KPI Pills + Only Missed Toggle */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
            <button
              type="button"
              onClick={() => {
                const next = !onlyMissedFilter;
                setOnlyMissedFilter(next);
                if (!next && searchParams.has('onlyMissed')) {
                  searchParams.delete('onlyMissed');
                  setSearchParams(searchParams, { replace: true });
                }
              }}
              className={`min-h-10 px-3 rounded-lg border transition-colors cursor-pointer ${
                onlyMissedFilter
                  ? 'bg-[#E05252] border-[#E05252] text-white'
                  : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-slate-300'
              }`}
            >
              {onlyMissedFilter ? '✓ Solo Incumplimientos' : 'Filtrar Incumplimientos'}
            </button>
            <span className="px-3 py-1.5 rounded-lg bg-[#2E75B6]/15 text-[#2E75B6] dark:text-cyan-300 border border-[#2E75B6]/30">
              Promedio: {overallRate}%
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-[#74B85B]/15 text-[#2b6318] dark:text-[#74B85B] border border-[#74B85B]/35">
              {completedCount} Completados
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-[#F59E0B]/15 text-[#92400e] dark:text-amber-300 border border-[#F59E0B]/35">
              {findingsCount} Con Hallazgos
            </span>
            <span className="px-3 py-1.5 rounded-lg bg-[#E05252]/15 text-[#b52b2b] dark:text-red-300 border border-[#E05252]/35">
              {missedCount} NO REALIZADOS
            </span>
          </div>
        </div>

        {/* Additional Dropdown / Chip Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Filter className="w-3.5 h-3.5 text-[#2E75B6]" />
              Área de Planta
            </label>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value as 'Todas' | PlantArea)}
              className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
            >
              {AREAS.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-500 dark:text-slate-400 block">
              Máquina Específica
            </label>
            <select
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value)}
              className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
            >
              <option value="Todas">Todas las máquinas ({assets.length})</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-500 dark:text-slate-400 block">
              Turno (Día / Noche)
            </label>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value as 'Todos' | ShiftName)}
              className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
            >
              {SHIFTS.map((sh) => (
                <option key={sh} value={sh}>
                  {sh === 'Turno Día'
                    ? 'Turno Día (7:00 AM - 7:00 PM)'
                    : sh === 'Turno Noche'
                      ? 'Turno Noche (7:00 PM - 7:00 AM)'
                      : sh}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* 3. MASTER COMPLIANCE & ACCOUNTABILITY TABLE */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="h-1.5 bg-[#0E2A47] dark:bg-[#2E75B6]" />
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
              Tabla Maestra de Cumplimiento y Responsables — {periodLabel}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Las filas resaltadas en rojo indican omisión de TPM en la entrega de turno
            </p>
          </div>
          <span className="text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
            Mostrando {filteredRows.length} de {masterRows.length} equipos
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left border-collapse">
            <thead>
              <tr className="bg-[#C2D6E2]/55 dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 text-xs font-black uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                <th className="py-3.5 px-4">Máquina y Área</th>
                <th className="py-3.5 px-4">Turno</th>
                <th className="py-3.5 px-4">Estado del TPM</th>
                <th className="py-3.5 px-4">Responsable / Quién Realizó</th>
                <th className="py-3.5 px-4">Hora de Entrega / Detalle</th>
                <th className="py-3.5 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center space-y-2">
                    <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
                      {masterRows.length === 0
                        ? 'Aún no hay máquinas registradas en planta.'
                        : 'Ningún equipo coincide con los filtros activos.'}
                    </p>
                    {masterRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAreaFilter('Todas');
                          setAssetFilter('Todas');
                          setShiftFilter('Todos');
                          setOnlyMissedFilter(false);
                          if (searchParams.size > 0) {
                            setSearchParams({}, { replace: true });
                          }
                        }}
                        className="min-h-10 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white text-xs font-extrabold cursor-pointer"
                      >
                        Limpiar Filtros
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
              filteredRows.map((row) => {
                const isMissed = row.tpmState === 'NO REALIZADO';
                const badgeCls =
                  row.tpmState === 'Completado'
                    ? 'bg-[#74B85B] text-white'
                    : row.tpmState === 'Con Hallazgos'
                      ? 'bg-[#F59E0B] text-[#0E2A47]'
                      : 'bg-[#E05252] text-white';

                return (
                  <tr
                    key={row.asset.id}
                    className={`transition-colors ${
                      isMissed
                        ? 'bg-[#E05252]/10 dark:bg-[#E05252]/15 border-l-4 border-l-[#E05252]'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                          {row.assetCode}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          {row.area}
                        </span>
                      </div>
                      <p className="font-extrabold text-[#0E2A47] dark:text-white">
                        {row.assetName}
                      </p>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="px-2.5 py-1 rounded-lg bg-[#ECEFF1] dark:bg-slate-800 text-xs font-bold text-[#0E2A47] dark:text-slate-200 whitespace-nowrap">
                        {row.shift}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black whitespace-nowrap ${badgeCls}`}
                      >
                        {row.tpmState === 'NO REALIZADO' && <AlertOctagon className="w-3.5 h-3.5" />}
                        {row.tpmState}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <p
                        className={`font-extrabold ${
                          isMissed
                            ? 'text-[#b52b2b] dark:text-red-300'
                            : 'text-[#0E2A47] dark:text-white'
                        }`}
                      >
                        {row.responsibleName}
                      </p>
                      <p className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">
                        {row.employeeNumber && row.employeeNumber !== '—'
                          ? `Empleado #${row.employeeNumber}`
                          : 'Sin # de empleado'}
                        {isMissed ? ' (Responsable asignado)' : ''}
                      </p>
                    </td>

                    <td className="py-3.5 px-4">
                      <p className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                        {row.deliveryTime}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {period === 'Hoy'
                          ? row.overdueLabel ?? `Calificación: ${row.compliancePercent}%`
                          : `${row.periodDetail} (${row.compliancePercent}%)`}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      {isMissed ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveAlertAsset({
                              asset: row.asset,
                              shift: row.shift,
                              responsibleName: row.responsibleName,
                              employeeNumber: row.employeeNumber,
                              overdueLabel: row.overdueLabel ?? 'Vencido',
                            });
                            setFollowUpNote(followUps[row.asset.id]?.action ?? '');
                          }}
                          className="min-h-10 px-3 rounded-lg bg-[#E05252] hover:bg-[#c43d3d] text-white text-xs font-extrabold cursor-pointer"
                        >
                          Seguimiento
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(
                              row.asset.defaultTemplateId
                                ? `/audit/${row.asset.id}/${row.asset.defaultTemplateId}`
                                : `/audit/${row.asset.id}`
                            )
                          }
                          className="min-h-10 px-3 rounded-lg bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-extrabold cursor-pointer"
                        >
                          Auditar
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Follow-Up Action Modal */}
      {activeAlertAsset && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveAlertAsset(null)}
        >
          <div
            className="max-w-lg w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-black uppercase tracking-wider text-[#F59E0B]">
                  Acción de Supervisión · {activeAlertAsset.asset.code}
                </p>
                <h3 className="text-base font-extrabold">
                  Seguimiento TPM Omitido — {activeAlertAsset.asset.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveAlertAsset(null)}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFollowUp} className="p-5 space-y-4">
              <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1">
                <p className="font-bold text-[#0E2A47] dark:text-white">
                  Turno omitido: <span className="text-[#E05252]">{activeAlertAsset.shift}</span>
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Responsable asignado: <strong>{activeAlertAsset.responsibleName}</strong> (#
                  {activeAlertAsset.employeeNumber})
                </p>
                <p className="text-[#b52b2b] dark:text-red-300 font-bold">
                  {activeAlertAsset.overdueLabel}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs sm:text-sm font-extrabold text-[#0E2A47] dark:text-slate-200 block">
                  Nota de Seguimiento / Acción Inmediata *
                </label>
                <textarea
                  rows={3}
                  required
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  placeholder="Ej. Se notificó al líder de turno entrante para ejecutar TPM inmediato antes de liberar producción..."
                  className="w-full rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] px-4 py-3 text-sm text-[#0E2A47] dark:text-white outline-none resize-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-bold text-[#0E2A47] dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createEscalationTicket}
                  onChange={(e) => setCreateEscalationTicket(e.target.checked)}
                  className="w-4 h-4 accent-[#2E75B6]"
                />
                Generar también Ticket de Hallazgo en Tarjetas Rojas para trazabilidad
              </label>

              <button
                type="submit"
                disabled={isSavingFollowUp}
                className="w-full min-h-14 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-black text-sm sm:text-base cursor-pointer transition-colors"
              >
                {isSavingFollowUp
                  ? 'Guardando Seguimiento...'
                  : 'Guardar Seguimiento de Supervisión'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

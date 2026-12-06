import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Cpu,
  Flame,
  Maximize2,
  Minimize2,
  Moon,
  OctagonAlert,
  Radio,
  Siren,
  Sun,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  DEPARTMENTS,
  PLANT_INCIDENT_CATEGORIES,
  getAssetActiveFaultText,
  getWarmupRequirementLabel,
  isAssetInWarmup,
  isAssetMechanicalFault,
  isAssetPlantStopped,
  isAssetStopped,
  type Asset,
  type Department,
  type Finding,
  type SupervisionDepartmentFilter,
} from '../types/database';
import {
  evaluatePreviousShiftHandover,
  getCurrentShiftBounds,
  isRunInCurrentShift,
} from '../utils/shiftHandoverCheck';
import {
  formatElapsedClock,
  getElapsedMsSince,
  getIncidentElapsedSeconds,
} from '../components/PlantIncidentLiveTimer';

const POLL_INTERVAL_MS = 30_000;

function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function departmentToQuerySlug(dept: SupervisionDepartmentFilter): string {
  if (dept === 'Toda la Planta') return 'toda-la-planta';
  return stripAccents(dept).replace(/\s+/g, '-');
}

function parseDepartmentQuery(raw: string | null): SupervisionDepartmentFilter | null {
  if (!raw || !raw.trim()) return null;
  const norm = stripAccents(raw).replace(/[-_]+/g, ' ');
  if (norm === 'toda la planta' || norm === 'todas' || norm === 'all' || norm === 'planta') {
    return 'Toda la Planta';
  }
  const matched = DEPARTMENTS.find((d) => stripAccents(d) === norm);
  return matched ?? null;
}

function formatLiveTime(d: Date): string {
  return [
    String(d.getHours()).padStart(2, '0'),
    String(d.getMinutes()).padStart(2, '0'),
    String(d.getSeconds()).padStart(2, '0'),
  ].join(':');
}

function formatLiveDate(d: Date): string {
  const weekday = d.toLocaleDateString('es-MX', { weekday: 'long' });
  const day = d.getDate();
  const month = d.toLocaleDateString('es-MX', { month: 'long' });
  const year = d.getFullYear();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return `${cap(weekday)}, ${day} de ${month} de ${year}`;
}

type CardVisualState = 'plant_power' | 'critical' | 'warmup' | 'warning' | 'operational';

interface MachineLiveCardModel {
  asset: Asset;
  visualState: CardVisualState;
  hasTpmThisShift: boolean;
  latestShiftRunTime?: string;
  latestShiftScore?: number;
  criticalTicket?: Finding;
  warningTicket?: Finding;
  missedPreviousShift: boolean;
  downtimeStartIso?: string;
  activeFaultText?: string;
}

export const LiveBoard: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, isSuperAdmin, activeDepartment } = useAuth();
  const {
    assets,
    templates,
    auditRuns,
    findings,
    plantIncidents,
    isOnline,
    refreshFromCloud,
  } = useGemba();

  const [now, setNow] = useState<Date>(() => new Date());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'connecting' | 'fallback'>(
    isSupabaseConfigured ? 'connecting' : 'fallback'
  );
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date>(() => new Date());

  const refreshInFlightRef = useRef(false);

  // Determine department filter from URL (?area=maquinado or ?departamento=...) respecting supervisor scope
  const activeDeptFilter = useMemo<SupervisionDepartmentFilter>(() => {
    const queryParam = searchParams.get('area') ?? searchParams.get('departamento');
    const parsed = parseDepartmentQuery(queryParam);
    if (isSuperAdmin) {
      return parsed ?? activeDepartment ?? 'Maquinado';
    }
    const ownDept: Department = user?.department ?? 'Maquinado';
    if (parsed && parsed === ownDept) return parsed;
    return ownDept;
  }, [searchParams, isSuperAdmin, activeDepartment, user?.department]);

  // 1-second live digital clock + live downtime chronometers
  useEffect(() => {
    const clockTimer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(clockTimer);
  }, []);

  // Track browser fullscreen state
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Request Screen Wake Lock while Live Board is visible so TV/monitor does not sleep
  useEffect(() => {
    let wakeLockSentinel: { release: () => Promise<void> } | null = null;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          wakeLockSentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // Ignore browsers without Wake Lock support or permission denial
      }
    };
    void requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockSentinel) {
        void wakeLockSentinel.release().catch(() => {});
      }
    };
  }, []);

  const triggerLiveRefresh = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      await refreshFromCloud();
      setLastUpdatedAt(new Date());
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [refreshFromCloud]);

  // Supabase Realtime subscription (assets/machines, tickets, audit_runs/audits, plant_incidents)
  // + 30-second automatic polling fallback
  useEffect(() => {
    void triggerLiveRefresh();

    let debounceTimer: number | null = null;
    const scheduleDebouncedRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void triggerLiveRefresh();
      }, 500);
    };

    const pollInterval = window.setInterval(() => {
      void triggerLiveRefresh();
    }, POLL_INTERVAL_MS);

    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    if (supabase && isSupabaseConfigured) {
      setRealtimeStatus('connecting');
      const tablesToWatch = [
        'assets',
        'machines',
        'tickets',
        'audit_runs',
        'audits',
        'plant_incidents',
        'machine_power_downtime_logs',
      ];
      const nextChannel = supabase.channel('schivo-live-board-broadcast');
      nextChannel.on('broadcast', { event: 'sync' }, () => {
        scheduleDebouncedRefresh();
      });
      for (const tableName of tablesToWatch) {
        nextChannel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table: tableName },
          () => {
            scheduleDebouncedRefresh();
          }
        );
      }
      channel = nextChannel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeStatus('fallback');
        }
      });
    } else {
      setRealtimeStatus('fallback');
    }

    return () => {
      window.clearInterval(pollInterval);
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      if (channel && supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, [triggerLiveRefresh]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on unsupported browsers
    }
  };

  const handleExitLiveBoard = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen exit errors
    }
    navigate('/supervision');
  };

  // Department-scoped datasets
  const scopedAssets = useMemo(() => {
    if (activeDeptFilter === 'Toda la Planta') return assets;
    return assets.filter((a) => (a.department ?? 'Maquinado') === activeDeptFilter);
  }, [assets, activeDeptFilter]);

  const scopedAuditRuns = useMemo(() => {
    if (activeDeptFilter === 'Toda la Planta') return auditRuns;
    return auditRuns.filter((r) => (r.department ?? 'Maquinado') === activeDeptFilter);
  }, [auditRuns, activeDeptFilter]);

  const scopedFindings = useMemo(() => {
    if (activeDeptFilter === 'Toda la Planta') return findings;
    return findings.filter((f) => (f.department ?? 'Maquinado') === activeDeptFilter);
  }, [findings, activeDeptFilter]);

  const activePlantIncidents = useMemo(() => {
    return plantIncidents
      .filter((inc) => inc.status !== 'Resuelto')
      .filter((inc) =>
        activeDeptFilter === 'Toda la Planta'
          ? true
          : inc.department === activeDeptFilter || inc.type === 'apagon_luz'
      )
      .sort((a, b) => {
        const sevRank = (s: string) => (s === 'Critica' ? 0 : s === 'Alta' ? 1 : 2);
        const diff = sevRank(a.severity) - sevRank(b.severity);
        if (diff !== 0) return diff;
        return Date.parse(a.startedAtIso ?? a.createdAtIso) - Date.parse(b.startedAtIso ?? b.createdAtIso);
      });
  }, [plantIncidents, activeDeptFilter]);

  // Evaluate previous shift handover omissions
  const handoverOmittedAssetIds = useMemo(() => {
    const report = evaluatePreviousShiftHandover(scopedAssets, scopedAuditRuns, now, templates);
    return new Set(report.omissions.map((o) => o.assetId));
  }, [scopedAssets, scopedAuditRuns, now, templates]);

  // Build sorted high-contrast machine card models
  const machineCards = useMemo<MachineLiveCardModel[]>(() => {
    const cards = scopedAssets.map<MachineLiveCardModel>((asset) => {
      const plantStopped = isAssetPlantStopped(asset);
      const inWarmup = isAssetInWarmup(asset);
      const mechanicalFault = isAssetMechanicalFault(asset);
      const stopped = isAssetStopped(asset);
      const assetRunsCurrentShift = scopedAuditRuns.filter(
        (r) => r.assetId === asset.id && isRunInCurrentShift(r, now)
      );
      const latestShiftRun = assetRunsCurrentShift[0];
      const hasTpmThisShift = assetRunsCurrentShift.length > 0;

      const openTickets = scopedFindings.filter(
        (f) => f.assetId === asset.id && f.status !== 'Resuelto' && (f.status as string) !== 'Cerrado'
      );

      // Pick oldest open stopping/critical ticket so downtime reflects full uninterrupted stoppage duration
      const stoppingTickets = openTickets
        .filter((f) => Boolean(f.stoppedMachine) || f.severity === 'Critica')
        .sort((a, b) => {
          const ta = a.createdAtIso ? new Date(a.createdAtIso).getTime() : Number.MAX_SAFE_INTEGER;
          const tb = b.createdAtIso ? new Date(b.createdAtIso).getTime() : Number.MAX_SAFE_INTEGER;
          return ta - tb;
        });
      const criticalTicket = stoppingTickets[0];

      const warningTicket =
        openTickets.find((f) => !f.stoppedMachine && f.severity === 'Media') ??
        openTickets.find((f) => !f.stoppedMachine && f.severity === 'Leve');

      const isCriticalMechanical = mechanicalFault || (!plantStopped && !inWarmup && Boolean(criticalTicket));
      const isTpmExempt = stopped || isCriticalMechanical;
      // Stopped & Warm-Up machines are strictly EXEMPT from TPM and never marked as missed
      const missedPreviousShift =
        !isTpmExempt && !hasTpmThisShift && handoverOmittedAssetIds.has(asset.id);

      let visualState: CardVisualState = 'operational';
      if (plantStopped) {
        visualState = 'plant_power';
      } else if (isCriticalMechanical) {
        visualState = 'critical';
      } else if (inWarmup) {
        visualState = 'warmup';
      } else if (asset.status === 'Advertencia' || Boolean(warningTicket) || missedPreviousShift) {
        visualState = 'warning';
      }

      // ALWAYS anchor downtime strictly to the persisted DB timestamp (downtime_started_at || ticket.created_at)
      // NEVER use an in-memory counter or mount-time fallback that resets to 0 on reload.
      const downtimeStartIso =
        plantStopped || inWarmup
          ? asset.downtimeStartedAt || undefined
          : isCriticalMechanical
            ? asset.downtimeStartedAt ||
              criticalTicket?.createdAtIso ||
              openTickets[0]?.createdAtIso ||
              undefined
            : undefined;

      const activeFaultText = isTpmExempt
        ? getAssetActiveFaultText(asset, openTickets)
        : undefined;

      let latestShiftRunTime: string | undefined;
      if (latestShiftRun?.createdAtIso) {
        const d = new Date(latestShiftRun.createdAtIso);
        if (!Number.isNaN(d.getTime())) {
          latestShiftRunTime = `${String(d.getHours()).padStart(2, '0')}:${String(
            d.getMinutes()
          ).padStart(2, '0')}`;
        }
      } else if (latestShiftRun?.completedAt) {
        latestShiftRunTime = latestShiftRun.completedAt;
      }

      return {
        asset,
        visualState,
        hasTpmThisShift,
        latestShiftRunTime,
        latestShiftScore: latestShiftRun?.score,
        criticalTicket,
        warningTicket,
        missedPreviousShift,
        downtimeStartIso,
        activeFaultText,
      };
    });

    const priorityRank = (card: MachineLiveCardModel): number => {
      if (card.visualState === 'plant_power') return 0;
      if (card.visualState === 'critical') return 1;
      if (card.visualState === 'warmup') return 2;
      if (card.visualState === 'warning') return 3;
      return card.hasTpmThisShift ? 5 : 4;
    };

    return cards.sort((a, b) => {
      const diff = priorityRank(a) - priorityRank(b);
      if (diff !== 0) return diff;
      return a.asset.code.localeCompare(b.asset.code, 'es', { numeric: true });
    });
  }, [scopedAssets, scopedAuditRuns, scopedFindings, handoverOmittedAssetIds, now]);

  // Shift KPI Metrics — stopped & Warm-Up machines are excluded from TPM compliance denominator (exempt from TPM)
  const shiftInfo = useMemo(() => getCurrentShiftBounds(now), [now]);
  const evaluableMachines = machineCards.filter(
    (c) =>
      c.visualState !== 'critical' &&
      c.visualState !== 'plant_power' &&
      c.visualState !== 'warmup'
  );
  const totalMachines = evaluableMachines.length;
  const tpmCoveredCount = evaluableMachines.filter((c) => c.hasTpmThisShift).length;
  const shiftCompliancePct =
    totalMachines > 0 ? Math.round((tpmCoveredCount / totalMachines) * 100) : 0;

  const operationalCount = machineCards.filter((c) => c.visualState === 'operational').length;
  const warmupCount = machineCards.filter((c) => c.visualState === 'warmup').length;
  const warningCount = machineCards.filter((c) => c.visualState === 'warning').length;
  const criticalCount = machineCards.filter(
    (c) => c.visualState === 'critical' || c.visualState === 'plant_power'
  ).length;

  const complianceColorClass =
    totalMachines === 0
      ? 'text-slate-400'
      : shiftCompliancePct >= 90
        ? 'text-[#92C020]'
        : shiftCompliancePct >= 70
          ? 'text-amber-400'
          : 'text-rose-400';

  const complianceBarClass =
    totalMachines === 0
      ? 'bg-slate-600'
      : shiftCompliancePct >= 90
        ? 'bg-[#92C020]'
        : shiftCompliancePct >= 70
          ? 'bg-amber-400'
          : 'bg-rose-500';

  const isDayShift = shiftInfo.shift === 'Turno Día';

  return (
    <div className="min-h-screen w-full bg-[#0B1120] text-slate-100 flex flex-col selection:bg-[#92C020]/30">
      {/* ===================================================================== */}
      {/* TOP INDUSTRIAL HEADER BAR (HIGH CONTRAST FOR SHOP-FLOOR TV)           */}
      {/* ===================================================================== */}
      <header className="bg-gradient-to-r from-[#091626] via-[#0E2A47] to-[#091626] border-b border-white/10 shadow-xl px-5 sm:px-8 py-4">
        <div className="max-w-[1920px] mx-auto grid grid-cols-1 lg:grid-cols-12 items-center gap-4">
          {/* Left: Brand Logo + Title + Active Department */}
          <div className="lg:col-span-4 flex items-center gap-4 min-w-0">
            <img
              src="/icon-192.png"
              alt="Schivo 360"
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl object-cover shrink-0 ring-2 ring-[#92C020]/60 shadow-lg"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-mono font-bold uppercase tracking-[0.18em] text-[#92C020]">
                  SCHIVO 360
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#92C020]/15 border border-[#92C020]/45 text-[#B8E642] text-xs font-extrabold uppercase tracking-wider">
                  {activeDeptFilter.toUpperCase()}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight leading-tight mt-0.5 truncate">
                Tablero en Vivo
              </h1>
            </div>
          </div>

          {/* Center: Live Digital Clock + Date + Active Shift */}
          <div className="lg:col-span-3 flex flex-col items-start lg:items-center justify-center border-y lg:border-y-0 lg:border-x border-white/10 py-3 lg:py-0 lg:px-4">
            <div className="flex items-center gap-3">
              <span className="font-mono text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-white leading-none">
                {formatLiveTime(now)}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold uppercase tracking-wide ${
                  isDayShift
                    ? 'bg-amber-400/15 border-amber-400/40 text-amber-200'
                    : 'bg-sky-400/15 border-sky-400/40 text-sky-200'
                }`}
              >
                {isDayShift ? (
                  <Sun className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-sky-300" />
                )}
                <span>{shiftInfo.shift}</span>
              </span>
            </div>
            <p className="text-xs sm:text-sm font-medium text-slate-300 mt-1">
              {formatLiveDate(now)}
            </p>
          </div>

          {/* Right: Shift TPM Compliance KPI + Machine Status Counters + Fullscreen */}
          <div className="lg:col-span-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between lg:justify-end gap-4">
            {/* Big Shift TPM Compliance Progress Block */}
            <div className="flex-1 max-w-md rounded-xl bg-[#0B1120]/75 border border-white/10 px-4 py-3 space-y-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-300">
                  Cumplimiento TPM Turno
                </span>
                <div className="flex items-baseline gap-2">
                  <span
                    className={`font-mono text-3xl sm:text-4xl font-black tabular-nums leading-none ${complianceColorClass}`}
                  >
                    {totalMachines > 0 ? `${shiftCompliancePct}%` : '—'}
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-400">
                    ({tpmCoveredCount}/{totalMachines})
                  </span>
                </div>
              </div>

              <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${complianceBarClass}`}
                  style={{ width: `${totalMachines > 0 ? shiftCompliancePct : 0}%` }}
                />
              </div>

              {/* Quick Machine State Counts */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs font-bold">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                  <span>{operationalCount} Operativas</span>
                </span>
                {warmupCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-orange-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-orange-400 animate-pulse" />
                    <span>{warmupCount} Warm-Up</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                  <span>{warningCount} Advertencia</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <span>{criticalCount} Detenidas</span>
                </span>
              </div>
            </div>

            {/* Utility Controls: Fullscreen + Return to Supervision */}
            <div className="flex sm:flex-col items-stretch justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Salir de Pantalla Completa' : 'Entrar en Pantalla Completa'}
                aria-label={isFullscreen ? 'Salir de Pantalla Completa' : 'Entrar en Pantalla Completa'}
                className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-4 h-4 text-[#92C020]" />
                    <span>Salir Pantalla Completa</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-4 h-4 text-[#92C020]" />
                    <span>Pantalla Completa</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleExitLiveBoard()}
                title="Regresar al Panel de Supervisión"
                aria-label="Regresar a Supervisión"
                className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-slate-200 hover:text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Regresar</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* CONDITIONAL GENERAL PLANT INCIDENTS ALERT BANNER                      */}
      {/* ===================================================================== */}
      {activePlantIncidents.length > 0 && (
        <section
          aria-label="Alertas activas de planta"
          className="px-5 sm:px-8 pt-4"
        >
          <div className="max-w-[1920px] mx-auto space-y-2.5">
            {activePlantIncidents.map((incident) => {
              const isCritical = incident.severity === 'Critica';
              const meta = PLANT_INCIDENT_CATEGORIES[incident.type];
              const elapsedSecs = getIncidentElapsedSeconds(
                incident.startedAtIso ?? incident.createdAtIso,
                now.getTime()
              );

              return (
                <div
                  key={incident.id}
                  className={`rounded-2xl border-2 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xl ${
                    isCritical
                      ? 'bg-gradient-to-r from-rose-950 via-rose-900/95 to-rose-950 border-rose-500 text-white live-card-critical-pulse'
                      : 'bg-gradient-to-r from-amber-950/95 via-amber-900/90 to-amber-950/95 border-amber-400 text-amber-50'
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-4 min-w-0">
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                        isCritical
                          ? 'bg-rose-500 text-white shadow-lg shadow-rose-600/40'
                          : 'bg-amber-400 text-slate-950'
                      }`}
                    >
                      <Siren className="w-7 h-7 animate-pulse" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-xs font-black uppercase tracking-wider ${
                            isCritical
                              ? 'bg-white text-rose-700'
                              : 'bg-amber-300 text-slate-950'
                          }`}
                        >
                          ALERTA DE PLANTA · {meta?.shortLabel ?? incident.type}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-black/30 text-white/90 text-xs font-bold uppercase">
                          {incident.department} · {incident.status}
                        </span>
                      </div>
                      <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-1">
                        {incident.title}
                      </h2>
                      <p className="text-xs sm:text-sm text-white/85 mt-0.5 line-clamp-2">
                        {incident.notes?.trim() || incident.operationalImpact}
                      </p>
                    </div>
                  </div>

                  {/* Live Elapsed Chronometer HH:MM:SS */}
                  <div className="flex flex-col items-start md:items-end shrink-0 rounded-xl bg-black/40 border border-white/20 px-5 py-3">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-white/75">
                      Duración Activa
                    </span>
                    <span className="font-mono text-3xl sm:text-4xl font-black tabular-nums text-[#92C020] leading-tight mt-0.5">
                      {formatElapsedClock(elapsedSecs)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* LIVE MACHINE MOSAIC GRID (STRICTLY READ-ONLY)                         */}
      {/* ===================================================================== */}
      <main className="flex-1 px-5 sm:px-8 py-6 pb-16">
        <div className="max-w-[1920px] mx-auto">
          {machineCards.length === 0 ? (
            <div className="min-h-[55vh] rounded-2xl bg-[#0F1B2E]/90 border border-white/10 flex flex-col items-center justify-center text-center p-10 space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-[#0E2A47] border border-white/15 flex items-center justify-center">
                <Cpu className="w-8 h-8 text-slate-400" />
              </div>
              <h2 className="text-2xl font-bold text-white tracking-tight">
                Sin máquinas registradas en {activeDeptFilter}
              </h2>
              <p className="text-sm sm:text-base text-slate-400 max-w-lg leading-relaxed">
                En cuanto los equipos se den de alta en Administración, aparecerán automáticamente en este Tablero en Vivo en tiempo real.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 xl:gap-5">
              {machineCards.map((card) => {
                const { asset, visualState } = card;

                if (visualState === 'plant_power') {
                  const elapsedMs = getElapsedMsSince(card.downtimeStartIso, now.getTime());
                  const downtimeSecs = Math.floor(elapsedMs / 1000);
                  return (
                    <article
                      key={asset.id}
                      className="rounded-2xl bg-gradient-to-b from-rose-950/95 via-[#280914] to-[#17060C] border-2 border-rose-500 live-card-critical-pulse p-5 flex flex-col justify-between gap-4 min-h-[250px]"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-rose-300 tracking-wide">
                            {asset.code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black uppercase tracking-wider shadow-sm">
                            <Zap className="w-3.5 h-3.5" />
                            PARO POR FALLA ELÉCTRICA
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-tight">
                            {asset.name}
                          </h2>
                          <p className="text-xs font-semibold uppercase tracking-wider text-rose-200/75 mt-1">
                            {asset.area}
                            {activeDeptFilter === 'Toda la Planta' && asset.department
                              ? ` · ${asset.department}`
                              : ''}
                            {' · Exenta de TPM'}
                          </p>
                        </div>

                        <div className="rounded-xl bg-black/40 border border-rose-500/35 p-3 space-y-1">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-rose-300">
                            Detenida por Planta
                          </p>
                          <p className="text-sm font-bold text-white leading-snug line-clamp-3">
                            {card.activeFaultText ||
                              'Detenida por falla eléctrica / bajón de luz en planta'}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-xl bg-rose-950/90 border border-rose-500/50 px-4 py-3 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10.5px] font-bold uppercase tracking-widest text-rose-300">
                            Tiempo Muerto Eléctrico
                          </p>
                          <p className="font-mono text-3xl font-black tabular-nums text-white leading-none mt-1">
                            {card.downtimeStartIso ? formatElapsedClock(downtimeSecs) : '--:--:--'}
                          </p>
                        </div>
                        <Clock className="w-7 h-7 text-rose-400 shrink-0 animate-pulse" />
                      </div>
                    </article>
                  );
                }

                if (visualState === 'warmup') {
                  const elapsedMs = getElapsedMsSince(card.downtimeStartIso, now.getTime());
                  const downtimeSecs = Math.floor(elapsedMs / 1000);
                  const isSupervisorRequested =
                    asset.warmupRequirement === 'supervisor_requested';
                  const warmupBadgeText = isSupervisorRequested
                    ? 'WARM-UP (SUPERVISOR)'
                    : 'WARM-UP OBLIGATORIO';

                  return (
                    <article
                      key={asset.id}
                      className="rounded-2xl bg-gradient-to-b from-amber-950/85 via-[#261607] to-[#170E05] border-2 border-amber-400 p-5 flex flex-col justify-between gap-4 min-h-[250px] shadow-lg shadow-amber-950/40"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-amber-300 tracking-wide">
                            {asset.code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-[11px] font-black uppercase tracking-wider shadow-sm">
                            <Flame className="w-3.5 h-3.5" />
                            {warmupBadgeText}
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-tight">
                            {asset.name}
                          </h2>
                          <p className="text-xs font-semibold uppercase tracking-wider text-amber-200/80 mt-1">
                            {asset.area}
                            {activeDeptFilter === 'Toda la Planta' && asset.department
                              ? ` · ${asset.department}`
                              : ''}
                            {' · Exenta de TPM'}
                          </p>
                        </div>

                        <div className="rounded-xl bg-black/35 border border-amber-400/40 p-3 space-y-1">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                            {getWarmupRequirementLabel(
                              isSupervisorRequested ? 'supervisor_requested' : 'mandatory'
                            )}
                          </p>
                          <p className="text-sm font-bold text-amber-50 leading-snug line-clamp-2">
                            En calentamiento tras falla eléctrica · Esperando confirmación de
                            operador
                          </p>
                        </div>
                      </div>

                      <div className="rounded-xl bg-amber-950/90 border border-amber-400/55 px-4 py-3 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10.5px] font-bold uppercase tracking-widest text-amber-300">
                            Tiempo Muerto Total
                          </p>
                          <p className="font-mono text-3xl font-black tabular-nums text-white leading-none mt-1">
                            {card.downtimeStartIso ? formatElapsedClock(downtimeSecs) : '--:--:--'}
                          </p>
                        </div>
                        <Flame className="w-7 h-7 text-amber-400 shrink-0 animate-pulse" />
                      </div>
                    </article>
                  );
                }

                if (visualState === 'critical') {
                  const elapsedMs = getElapsedMsSince(
                    card.downtimeStartIso,
                    now.getTime()
                  );
                  const downtimeSecs = Math.floor(elapsedMs / 1000);
                  const faultHeadline =
                    card.criticalTicket?.itemTitle ||
                    'Detenida por falla';
                  const faultDetail =
                    card.activeFaultText ||
                    card.criticalTicket?.description ||
                    'Equipo fuera de servicio. Requiere atención de Mantenimiento.';

                  return (
                    <article
                      key={asset.id}
                      className="rounded-2xl bg-gradient-to-b from-rose-950/90 via-[#230B14] to-[#16080E] border-2 live-card-critical-pulse p-5 flex flex-col justify-between gap-4 min-h-[250px]"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-rose-300 tracking-wide">
                            {asset.code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-black uppercase tracking-wider shadow-sm">
                            <OctagonAlert className="w-3.5 h-3.5" />
                            Detenida · Paro
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-tight">
                            {asset.name}
                          </h2>
                          <p className="text-xs font-semibold uppercase tracking-wider text-rose-200/75 mt-1">
                            {asset.area}
                            {activeDeptFilter === 'Toda la Planta' && asset.department
                              ? ` · ${asset.department}`
                              : ''}
                            {' · Exenta de TPM'}
                          </p>
                        </div>

                        <div className="rounded-xl bg-black/40 border border-rose-500/35 p-3 space-y-1">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-rose-300">
                            {faultHeadline}
                          </p>
                          <p className="text-sm font-bold text-white leading-snug line-clamp-3">
                            {faultDetail}
                          </p>
                        </div>
                      </div>

                      {/* Large Live Downtime Chronometer (persisted DB timestamp) */}
                      <div className="rounded-xl bg-rose-950/90 border border-rose-500/50 px-4 py-3 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10.5px] font-bold uppercase tracking-widest text-rose-300">
                            Tiempo Muerto
                          </p>
                          <p className="font-mono text-3xl font-black tabular-nums text-white leading-none mt-1">
                            {card.downtimeStartIso ? formatElapsedClock(downtimeSecs) : '--:--:--'}
                          </p>
                        </div>
                        <Clock className="w-7 h-7 text-rose-400 shrink-0 animate-pulse" />
                      </div>
                    </article>
                  );
                }

                if (visualState === 'warning') {
                  const reasonTitle = card.warningTicket
                    ? card.warningTicket.itemTitle
                    : card.missedPreviousShift
                      ? 'TPM omitido en turno anterior'
                      : 'Advertencia activa en estación';
                  const reasonSub = card.warningTicket
                    ? `Hallazgo ${card.warningTicket.severity} · ${card.warningTicket.status}`
                    : card.missedPreviousShift
                      ? 'Requiere seguimiento de líder de turno'
                      : 'Revisar estatus operativo';

                  return (
                    <article
                      key={asset.id}
                      className="rounded-2xl bg-gradient-to-b from-amber-950/45 via-[#141D2F] to-[#0F1829] border-2 border-amber-400/75 p-5 flex flex-col justify-between gap-4 min-h-[250px] shadow-lg shadow-amber-950/30"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-amber-300 tracking-wide">
                            {asset.code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Advertencia
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-tight">
                            {asset.name}
                          </h2>
                          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mt-1">
                            {asset.area}
                            {activeDeptFilter === 'Toda la Planta' && asset.department
                              ? ` · ${asset.department}`
                              : ''}
                          </p>
                        </div>

                        <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3 space-y-1">
                          <p className="text-sm font-bold text-amber-200 leading-snug line-clamp-2">
                            {reasonTitle}
                          </p>
                          <p className="text-xs text-amber-100/75 line-clamp-1">
                            {reasonSub}
                          </p>
                        </div>
                      </div>

                      {/* Shift TPM Badge */}
                      <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                        {card.hasTpmThisShift ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-extrabold uppercase tracking-wide">
                            <CheckCircle2 className="w-4 h-4" />
                            TPM OK
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 text-xs font-extrabold uppercase tracking-wide">
                            <Clock className="w-4 h-4" />
                            TPM Pendiente
                          </span>
                        )}
                        <span className="font-mono text-xs font-semibold text-slate-400">
                          {card.latestShiftRunTime ?? asset.lastAuditAt}
                        </span>
                      </div>
                    </article>
                  );
                }

                // Operational (Green) Card
                return (
                  <article
                    key={asset.id}
                    className="rounded-2xl bg-gradient-to-b from-[#0E2A47]/80 via-[#0F1E34] to-[#0D1728] border-2 border-emerald-500/60 p-5 flex flex-col justify-between gap-4 min-h-[250px] shadow-lg shadow-black/25"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-bold text-sky-300 tracking-wide">
                          {asset.code}
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-extrabold uppercase tracking-wider">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                          Operativa
                        </span>
                      </div>

                      <div>
                        <h2 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-tight">
                          {asset.name}
                        </h2>
                        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mt-1">
                          {asset.area}
                          {activeDeptFilter === 'Toda la Planta' && asset.department
                            ? ` · ${asset.department}`
                            : ''}
                        </p>
                      </div>

                      <p className="text-xs text-slate-400 truncate">
                        {asset.model}
                      </p>
                    </div>

                    {/* Prominent Shift TPM Status Badge */}
                    <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                      {card.hasTpmThisShift ? (
                        <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#92C020]/20 border border-[#92C020]/60 text-[#B8E642] text-sm font-black uppercase tracking-wide">
                          <CheckCircle2 className="w-4 h-4 text-[#92C020]" />
                          TPM OK
                          {card.latestShiftScore !== undefined && (
                            <span className="font-mono ml-1 text-white">
                              {card.latestShiftScore}%
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-800/90 border border-slate-600/80 text-slate-200 text-sm font-bold uppercase tracking-wide">
                          <Clock className="w-4 h-4 text-amber-400" />
                          TPM Pendiente
                        </span>
                      )}

                      <span className="font-mono text-xs font-semibold text-slate-400">
                        {card.latestShiftRunTime ??
                          (asset.lastAuditAt !== 'Sin recorrido' ? asset.lastAuditAt : '—')}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* ===================================================================== */}
      {/* DISCREET BOTTOM-RIGHT LIVE TELEMETRY INDICATOR                        */}
      {/* ===================================================================== */}
      <footer className="fixed bottom-3 right-4 z-30 pointer-events-none">
        <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[#091626]/90 backdrop-blur-md border border-white/15 shadow-lg text-xs font-medium text-slate-300">
          {!isOnline ? (
            <>
              <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-amber-300 font-semibold">Sin conexión</span>
            </>
          ) : (
            <>
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#92C020] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#92C020]" />
              </span>
              <span className="text-white font-semibold flex items-center gap-1">
                <Radio className="w-3.5 h-3.5 text-[#92C020]" />
                En vivo
              </span>
            </>
          )}
          <span className="text-slate-500">•</span>
          <span className="font-mono text-slate-300 tabular-nums">
            Última actualización: {formatLiveTime(lastUpdatedAt)}
          </span>
          {isOnline && (
            <span className="hidden sm:inline text-[10.5px] text-slate-400 font-mono">
              ({realtimeStatus === 'connected' ? 'Realtime + 30s' : 'Auto 30s'})
            </span>
          )}
        </div>
      </footer>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cpu,
  FileDown,
  FileText,
  Flame,
  History,
  Image as ImageIcon,
  Plus,
  Search,
  ShieldAlert,
  Timer,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import { ArchivedEvidenceCard } from '../components/ArchivedEvidenceCard';
import { ReferenceImageModal } from '../components/ReferenceImageModal';
import { exportMachineDossierToPdf } from '../utils/reportExporter';
import {
  translateWarmupRequirement,
  translateWarmupStatus,
} from '../utils/reportFormatter';
import {
  MAINTENANCE_NOTE_TYPES,
  formatTemplateRevision,
  resolveAssetTemplateId,
  type AuditRun,
  type Finding,
  type MachineMaintenanceNote,
  type MachinePowerDowntimeLog,
  type MaintenanceNoteType,
} from '../types/database';

type PeriodFilter = '30d' | '90d' | 'all';
type EventTypeFilter = 'all' | 'findings' | 'power' | 'audits' | 'notes';

interface RecurringFaultAlert {
  key: string;
  faultName: string;
  count: number;
  hasCritical: boolean;
}

type TimelineEntry =
  | { kind: 'finding'; id: string; timestampMs: number; formattedDate: string; data: Finding }
  | {
      kind: 'power';
      id: string;
      timestampMs: number;
      formattedDate: string;
      data: MachinePowerDowntimeLog;
    }
  | { kind: 'audit'; id: string; timestampMs: number; formattedDate: string; data: AuditRun }
  | {
      kind: 'note';
      id: string;
      timestampMs: number;
      formattedDate: string;
      data: MachineMaintenanceNote;
    };

function getTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatFullDateTime(iso?: string, fallback?: string): string {
  const ts = getTimestampMs(iso);
  if (!ts) return fallback || 'Fecha sin registro';
  const d = new Date(ts);
  const datePart = d.toLocaleDateString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${datePart} · ${hh}:${mm}`;
}

function formatMinutesHuman(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe === 0) return '0 min';
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

function computeFindingRepairMinutes(finding: Finding, nowMs: number): number | null {
  const createdMs = getTimestampMs(finding.createdAtIso);
  const isResolved = finding.status === 'Resuelto' || (finding.status as string) === 'Cerrado';

  if (isResolved) {
    const resolvedMs = getTimestampMs(finding.resolvedAtIso);
    if (createdMs > 0 && resolvedMs >= createdMs) {
      return Math.max(1, Math.round((resolvedMs - createdMs) / 60000));
    }
    if (typeof finding.responseMinutes === 'number' && finding.responseMinutes > 0) {
      return Math.round(finding.responseMinutes);
    }
    return null;
  }

  // Still open or in progress: compute live elapsed minutes since reported
  if (createdMs > 0 && nowMs >= createdMs) {
    return Math.max(1, Math.round((nowMs - createdMs) / 60000));
  }
  return typeof finding.responseMinutes === 'number' ? Math.round(finding.responseMinutes) : null;
}

function normalizeFaultGroupKey(title: string): { key: string; display: string } {
  const cleaned = title
    .replace(/^Reporte Rápido iGo&Tell:\s*/i, '')
    .trim();
  const display = cleaned || title.trim() || 'Falla sin título';
  const key = display
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { key, display };
}

function computePowerLogMinutes(
  log: MachinePowerDowntimeLog,
  nowMs: number
): { outageMinutes: number; warmupMinutes: number; totalMinutes: number; isLive: boolean } {
  const startMs = getTimestampMs(log.outageStartedAt);
  const resolvedMs = getTimestampMs(log.outageResolvedAt);
  const warmupStartMs = getTimestampMs(log.warmupStartedAt || log.outageResolvedAt);

  if (!log.outageResolvedAt) {
    // Still in active outage
    const liveOutage = startMs > 0 ? Math.max(0, Math.round((nowMs - startMs) / 60000)) : log.outageMinutes;
    return { outageMinutes: liveOutage, warmupMinutes: 0, totalMinutes: liveOutage, isLive: true };
  }

  if (log.warmupStatus === 'pending') {
    // Outage ended, machine currently in Warm-Up
    const outageMins =
      log.outageMinutes > 0
        ? log.outageMinutes
        : startMs > 0 && resolvedMs >= startMs
          ? Math.max(0, Math.round((resolvedMs - startMs) / 60000))
          : 0;
    const liveWarmup =
      warmupStartMs > 0 ? Math.max(0, Math.round((nowMs - warmupStartMs) / 60000)) : 0;
    const total = Math.max(
      outageMins + liveWarmup,
      startMs > 0 ? Math.round((nowMs - startMs) / 60000) : outageMins + liveWarmup
    );
    return {
      outageMinutes: outageMins,
      warmupMinutes: liveWarmup,
      totalMinutes: total,
      isLive: true,
    };
  }

  return {
    outageMinutes: log.outageMinutes,
    warmupMinutes: log.warmupMinutes,
    totalMinutes: Math.max(log.totalDowntimeMinutes, log.outageMinutes + log.warmupMinutes),
    isLive: false,
  };
}

export const MachineHistory: React.FC = () => {
  const { assetId } = useParams<{ assetId: string }>();
  const navigate = useNavigate();
  const { user, isSuperAdmin } = useAuth();
  const {
    assets,
    templates,
    findings,
    auditRuns,
    machineNotes,
    machinePowerDowntimeLogs,
    addMachineNote,
    deleteMachineNote,
  } = useGemba();

  const [period, setPeriod] = useState<PeriodFilter>('30d');
  const [typeFilter, setTypeFilter] = useState<EventTypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Add Maintenance Note Modal / Panel
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteType, setNoteType] = useState<MaintenanceNoteType>('Correctivo');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteDowntime, setNoteDowntime] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<string | null>(null);

  // Expandable Photo Lightbox (Before / After / Audit Evidence)
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    src: string;
    title: string;
    instruction?: string;
    tag?: string;
  } | null>(null);

  // Keep live downtime clock fresh every 30s for currently open critical faults
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Resolve asset with RBAC department scope (super_admin & Mantenimiento can view all plant machines)
  const canViewCrossDept = isSuperAdmin || user?.department === 'Mantenimiento';

  const asset = useMemo(() => {
    if (!assetId) return null;
    const found = assets.find((a) => a.id === assetId) ?? null;
    if (!found) return null;
    if (!canViewCrossDept && user?.department && (found.department ?? 'Maquinado') !== user.department) {
      return null;
    }
    return found;
  }, [assets, assetId, canViewCrossDept, user?.department]);

  const assignedTemplate = useMemo(() => {
    if (!asset) return null;
    const tid = resolveAssetTemplateId(asset);
    return templates.find((t) => t.id === tid) ?? null;
  }, [asset, templates]);

  // All records for this specific machine
  const machineFindingsAll = useMemo(() => {
    if (!asset) return [];
    return findings.filter(
      (f) => f.assetId === asset.id || f.assetCode.toUpperCase() === asset.code.toUpperCase()
    );
  }, [findings, asset]);

  const machineAuditsAll = useMemo(() => {
    if (!asset) return [];
    return auditRuns.filter(
      (r) => r.assetId === asset.id || r.assetCode.toUpperCase() === asset.code.toUpperCase()
    );
  }, [auditRuns, asset]);

  const machineNotesAll = useMemo(() => {
    if (!asset) return [];
    return machineNotes.filter((n) => n.assetId === asset.id);
  }, [machineNotes, asset]);

  const machinePowerLogsAll = useMemo(() => {
    if (!asset) return [];
    return machinePowerDowntimeLogs.filter((l) => l.machineId === asset.id);
  }, [machinePowerDowntimeLogs, asset]);

  // Period cutoff
  const periodCutoffMs = useMemo(() => {
    if (period === '30d') return nowMs - 30 * 24 * 60 * 60 * 1000;
    if (period === '90d') return nowMs - 90 * 24 * 60 * 60 * 1000;
    return 0;
  }, [period, nowMs]);

  const periodLabel =
    period === '30d'
      ? 'Últimos 30 días'
      : period === '90d'
        ? 'Últimos 90 días'
        : 'Todo el historial';

  const periodFindings = useMemo(() => {
    if (periodCutoffMs === 0) return machineFindingsAll;
    return machineFindingsAll.filter((f) => {
      const ts = getTimestampMs(f.createdAtIso);
      return ts === 0 || ts >= periodCutoffMs;
    });
  }, [machineFindingsAll, periodCutoffMs]);

  const periodAudits = useMemo(() => {
    if (periodCutoffMs === 0) return machineAuditsAll;
    return machineAuditsAll.filter((r) => {
      const ts = getTimestampMs(r.createdAtIso ?? r.answers?.[0]?.answeredAt);
      return ts === 0 || ts >= periodCutoffMs;
    });
  }, [machineAuditsAll, periodCutoffMs]);

  const periodNotes = useMemo(() => {
    if (periodCutoffMs === 0) return machineNotesAll;
    return machineNotesAll.filter((n) => {
      const ts = getTimestampMs(n.createdAtIso);
      return ts === 0 || ts >= periodCutoffMs;
    });
  }, [machineNotesAll, periodCutoffMs]);

  const periodPowerLogs = useMemo(() => {
    if (periodCutoffMs === 0) return machinePowerLogsAll;
    return machinePowerLogsAll.filter((l) => {
      const ts = getTimestampMs(l.outageStartedAt);
      return ts === 0 || ts >= periodCutoffMs;
    });
  }, [machinePowerLogsAll, periodCutoffMs]);

  // 4 Equipment Health KPIs
  const healthKpis = useMemo(() => {
    const totalFindings = periodFindings.length;
    const criticalFindings = periodFindings.filter((f) => f.severity === 'Critica');
    const openFindings = periodFindings.filter(
      (f) => f.status !== 'Resuelto' && (f.status as string) !== 'Cerrado'
    );

    // Accumulated mechanical downtime: real sum of minutes on critical faults in period
    const criticalDowntimeMinutes = criticalFindings.reduce((sum, f) => {
      const mins = computeFindingRepairMinutes(f, nowMs);
      return sum + (mins ?? 0);
    }, 0);

    // Accumulated external electrical / warm-up downtime from machine_power_downtime_logs
    const powerTotals = periodPowerLogs.reduce(
      (acc, log) => {
        const calc = computePowerLogMinutes(log, nowMs);
        acc.outage += calc.outageMinutes;
        acc.warmup += calc.warmupMinutes;
        acc.total += calc.totalMinutes;
        return acc;
      },
      { outage: 0, warmup: 0, total: 0 }
    );

    const combinedDowntimeMinutes = criticalDowntimeMinutes + powerTotals.total;

    // MTTR: mean time to repair on resolved findings (or findings with recorded responseMinutes)
    const repairDurations: number[] = [];
    for (const f of periodFindings) {
      const isResolved = f.status === 'Resuelto' || (f.status as string) === 'Cerrado';
      if (isResolved) {
        const mins = computeFindingRepairMinutes(f, nowMs);
        if (mins !== null && mins > 0) {
          repairDurations.push(mins);
        }
      } else if (typeof f.responseMinutes === 'number' && f.responseMinutes > 0) {
        repairDurations.push(f.responseMinutes);
      }
    }

    const mttrMinutes =
      repairDurations.length > 0
        ? Math.round(repairDurations.reduce((acc, m) => acc + m, 0) / repairDurations.length)
        : null;

    return {
      totalFindings,
      criticalCount: criticalFindings.length,
      nonCriticalCount: totalFindings - criticalFindings.length,
      openCount: openFindings.length,
      mechanicalDowntimeMinutes: criticalDowntimeMinutes,
      mechanicalDowntimeLabel: formatMinutesHuman(criticalDowntimeMinutes),
      powerOutageMinutes: powerTotals.outage,
      powerWarmupMinutes: powerTotals.warmup,
      powerTotalMinutes: powerTotals.total,
      powerDowntimeLabel: formatMinutesHuman(powerTotals.total),
      downtimeMinutes: combinedDowntimeMinutes,
      downtimeLabel: formatMinutesHuman(combinedDowntimeMinutes),
      mttrMinutes,
      mttrLabel: mttrMinutes !== null ? formatMinutesHuman(mttrMinutes) : 'Sin cierres',
    };
  }, [periodFindings, periodPowerLogs, nowMs]);

  // Automatic Repetitive Fault Detection: 3+ occurrences of same point/fault in the last 30 days
  const recurringFaultAlerts = useMemo<RecurringFaultAlert[]>(() => {
    const thirtyDaysAgo = nowMs - 30 * 24 * 60 * 60 * 1000;
    const recent30d = machineFindingsAll.filter((f) => {
      const ts = getTimestampMs(f.createdAtIso);
      return ts === 0 || ts >= thirtyDaysAgo;
    });

    const grouped = new Map<
      string,
      { faultName: string; count: number; hasCritical: boolean }
    >();
    for (const f of recent30d) {
      const { key, display } = normalizeFaultGroupKey(f.itemTitle);
      if (!key) continue;
      const existing = grouped.get(key);
      if (existing) {
        existing.count += 1;
        if (f.severity === 'Critica') existing.hasCritical = true;
      } else {
        grouped.set(key, {
          faultName: display,
          count: 1,
          hasCritical: f.severity === 'Critica',
        });
      }
    }

    return Array.from(grouped.entries())
      .filter(([, val]) => val.count >= 3)
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => b.count - a.count);
  }, [machineFindingsAll, nowMs]);

  // Unified chronological timeline (most recent first)
  const fullTimeline = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = [];

    for (const f of periodFindings) {
      entries.push({
        kind: 'finding',
        id: `finding-${f.id}`,
        timestampMs: getTimestampMs(f.createdAtIso),
        formattedDate: formatFullDateTime(f.createdAtIso, f.createdAt),
        data: f,
      });
    }

    for (const r of periodAudits) {
      const iso = r.createdAtIso ?? r.answers?.[0]?.answeredAt;
      entries.push({
        kind: 'audit',
        id: `audit-${r.id}`,
        timestampMs: getTimestampMs(iso),
        formattedDate: formatFullDateTime(iso, r.completedAt),
        data: r,
      });
    }

    for (const p of periodPowerLogs) {
      entries.push({
        kind: 'power',
        id: `power-${p.id}`,
        timestampMs: getTimestampMs(p.outageStartedAt),
        formattedDate: formatFullDateTime(p.outageStartedAt),
        data: p,
      });
    }

    for (const n of periodNotes) {
      entries.push({
        kind: 'note',
        id: `note-${n.id}`,
        timestampMs: getTimestampMs(n.createdAtIso),
        formattedDate: formatFullDateTime(n.createdAtIso, n.createdAt),
        data: n,
      });
    }

    return entries.sort((a, b) => {
      if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
      return b.id.localeCompare(a.id);
    });
  }, [periodFindings, periodPowerLogs, periodAudits, periodNotes]);

  // Apply keyword search + type filter
  const filteredTimeline = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fullTimeline.filter((entry) => {
      if (typeFilter === 'findings' && entry.kind !== 'finding') return false;
      if (typeFilter === 'power' && entry.kind !== 'power') return false;
      if (typeFilter === 'audits' && entry.kind !== 'audit') return false;
      if (typeFilter === 'notes' && entry.kind !== 'note') return false;

      if (!q) return true;

      if (entry.kind === 'finding') {
        const f = entry.data;
        return (
          f.id.toLowerCase().includes(q) ||
          f.itemTitle.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          (f.rootCause ?? '').toLowerCase().includes(q) ||
          f.reportedBy.toLowerCase().includes(q) ||
          (f.resolvedBy ?? '').toLowerCase().includes(q) ||
          f.severity.toLowerCase().includes(q) ||
          f.status.toLowerCase().includes(q)
        );
      }
      if (entry.kind === 'power') {
        const p = entry.data;
        return (
          p.plantIncidentId.toLowerCase().includes(q) ||
          'electrico apagon luz warm-up warmup'.includes(q) ||
          translateWarmupRequirement(p.warmupRequirement).toLowerCase().includes(q) ||
          translateWarmupStatus(p.warmupStatus).toLowerCase().includes(q) ||
          (p.warmupDecisionByName ?? '').toLowerCase().includes(q) ||
          (p.completedByName ?? '').toLowerCase().includes(q)
        );
      }
      if (entry.kind === 'audit') {
        const r = entry.data;
        return (
          r.id.toLowerCase().includes(q) ||
          r.templateName.toLowerCase().includes(q) ||
          r.operatorName.toLowerCase().includes(q) ||
          r.shift.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q) ||
          r.answers.some((a) => (a.comment ?? '').toLowerCase().includes(q))
        );
      }
      const n = entry.data;
      return (
        n.id.toLowerCase().includes(q) ||
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.noteType.toLowerCase().includes(q) ||
        n.authorName.toLowerCase().includes(q)
      );
    });
  }, [fullTimeline, typeFilter, searchQuery]);

  const handleSaveMaintenanceNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!asset || isSavingNote) return;
    setNoteError(null);
    setIsSavingNote(true);
    try {
      const parsedDowntime = noteDowntime.trim() ? Number(noteDowntime) : undefined;
      const res = await addMachineNote({
        assetId: asset.id,
        noteType,
        title: noteTitle,
        content: noteContent,
        downtimeMinutes:
          parsedDowntime !== undefined && !Number.isNaN(parsedDowntime) && parsedDowntime > 0
            ? parsedDowntime
            : undefined,
      });
      if (!res.ok) {
        setNoteError(res.error ?? 'No se pudo guardar la nota técnica.');
        return;
      }
      setNoteTitle('');
      setNoteContent('');
      setNoteDowntime('');
      setShowNoteForm(false);
      setNoticeMsg('Nota técnica de mantenimiento agregada al expediente.');
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleExportPdf = () => {
    if (!asset) return;
    exportMachineDossierToPdf({
      asset,
      templateName: assignedTemplate?.name,
      templateDocumentCode: assignedTemplate?.documentCode,
      templateVersion: assignedTemplate?.version,
      periodLabel,
      generatedBy: user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor / Mantenimiento',
      kpis: {
        statusLabel: asset.status,
        totalFindings: healthKpis.totalFindings,
        criticalFindings: healthKpis.criticalCount,
        openFindings: healthKpis.openCount,
        downtimeLabel: healthKpis.downtimeLabel,
        powerDowntimeLabel:
          healthKpis.powerTotalMinutes > 0 ? healthKpis.powerDowntimeLabel : undefined,
        mttrLabel: healthKpis.mttrLabel,
      },
      recurringAlerts: recurringFaultAlerts.map((a) => ({
        faultName: a.faultName,
        count: a.count,
        hasCritical: a.hasCritical,
      })),
      findings: periodFindings.map((f) => {
        const mins = computeFindingRepairMinutes(f, nowMs);
        const isResolved = f.status === 'Resuelto' || (f.status as string) === 'Cerrado';
        return {
          ...f,
          formattedDate: formatFullDateTime(f.createdAtIso, f.createdAt),
          repairDurationLabel:
            mins !== null
              ? isResolved
                ? formatMinutesHuman(mins)
                : `En curso (${formatMinutesHuman(mins)})`
              : '—',
        };
      }),
      powerEvents: periodPowerLogs.map((log) => {
        const calc = computePowerLogMinutes(log, nowMs);
        return {
          formattedDate: formatFullDateTime(log.outageStartedAt),
          incidentId: log.plantIncidentId,
          outageMinutes: calc.outageMinutes,
          warmupRequirementLabel: translateWarmupRequirement(log.warmupRequirement),
          supervisorDecisionBy: log.warmupDecisionByName
            ? `${log.warmupDecisionByName}${log.warmupDecisionById ? ` (#${log.warmupDecisionById})` : ''}`
            : 'Regla automática',
          warmupStatusLabel: translateWarmupStatus(log.warmupStatus),
          warmupMinutes: calc.warmupMinutes,
          totalDowntimeMinutes: calc.totalMinutes,
          completedBy: log.completedByName
            ? `${log.completedByName}${log.completedById ? ` (#${log.completedById})` : ''}`
            : log.warmupStatus === 'pending'
              ? 'En curso'
              : '—',
        };
      }),
      audits: periodAudits.map((r) => ({
        ...r,
        formattedDate: formatFullDateTime(r.createdAtIso ?? r.answers?.[0]?.answeredAt, r.completedAt),
      })),
      notes: periodNotes.map((n) => ({
        ...n,
        formattedDate: formatFullDateTime(n.createdAtIso, n.createdAt),
      })),
    });
    setNoticeMsg(`Expediente Técnico PDF generado para ${asset.code} (${periodLabel}).`);
  };

  if (!asset) {
    return (
      <div className="max-w-lg mx-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-400" />
        </div>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">
          Expediente no disponible
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          La máquina solicitada no existe o pertenece a otro departamento fuera de tu alcance.
        </p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm cursor-pointer transition-colors"
        >
          Regresar
        </button>
      </div>
    );
  }

  const statusTone =
    asset.status === 'Operativa'
      ? {
          badge: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
          dot: 'bg-emerald-500',
          text: 'text-emerald-700 dark:text-emerald-400',
        }
      : asset.status === 'Advertencia' || asset.status === 'En Warm-Up'
        ? {
            badge: 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300',
            dot: 'bg-amber-500',
            text: 'text-amber-700 dark:text-amber-400',
          }
        : {
            badge: 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300',
            dot: 'bg-rose-500',
            text: 'text-rose-700 dark:text-rose-400',
          };

  const assignedTplId = resolveAssetTemplateId(asset);

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* HEADER: MACHINE IDENTITY + PERIOD SWITCHER + EXPORT / QUICK ACTIONS   */}
      {/* ===================================================================== */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Regresar
            </button>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#0E2A47] dark:text-sky-400">
              <History className="w-3.5 h-3.5" />
              EXPEDIENTE TÉCNICO · {asset.code}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold">
              {asset.department ?? 'Maquinado'} · {asset.area}
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-[-0.025em] truncate">
            {asset.name}
          </h1>
          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{asset.model}</span>
            {assignedTemplate && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>Plantilla: {assignedTemplate.name}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowNoteForm((prev) => !prev)}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {showNoteForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showNoteForm ? 'Cerrar Nota' : 'Nota de Mantenimiento'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileDown className="w-3.5 h-3.5 text-[#92C020] dark:text-white" />
            <span>Exportar Expediente (PDF)</span>
          </button>

          <button
            type="button"
            onClick={() =>
              navigate(assignedTplId ? `/audit/${asset.id}/${assignedTplId}` : `/audit/${asset.id}`)
            }
            className="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Iniciar TPM</span>
          </button>
        </div>
      </section>

      {noticeMsg && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {noticeMsg}
          </span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PERIOD FILTER + 4 EQUIPMENT HEALTH KPI CARDS                          */}
      {/* ===================================================================== */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
            Resumen de Salud del Equipo
          </h2>

          {/* Period Selector Pills */}
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-0.5">
            {(
              [
                { id: '30d', label: 'Últimos 30 días' },
                { id: '90d', label: 'Últimos 90 días' },
                { id: 'all', label: 'Todo el historial' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`h-8 px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  period === opt.id
                    ? 'bg-white dark:bg-slate-800 text-[#0E2A47] dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* KPI 1: Estado Actual */}
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Estado Actual
              </span>
              <Cpu className="w-4 h-4 text-slate-400" />
            </div>
            <div className="flex items-center gap-2.5">
              <span className={`w-3 h-3 rounded-full shrink-0 ${statusTone.dot}`} />
              <span className={`text-xl font-extrabold tracking-tight ${statusTone.text}`}>
                {asset.status}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Último TPM: <strong className="font-mono text-slate-700 dark:text-slate-200">{asset.lastCompliance}%</strong> · {asset.lastAuditAt}
            </p>
          </div>

          {/* KPI 2: Total Fallas / Tarjetas Rojas */}
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Fallas / Tarjetas Rojas
              </span>
              <AlertTriangle className="w-4 h-4 text-rose-500" />
            </div>
            <p className="font-mono text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-none">
              {healthKpis.totalFindings}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                {healthKpis.criticalCount} crítica(s)
              </span>{' '}
              · {healthKpis.nonCriticalCount} media/leve · {healthKpis.openCount} abiertas
            </p>
          </div>

          {/* KPI 3: Tiempo Muerto Acumulado */}
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Tiempo Muerto Acumulado
              </span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <p className="font-mono text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-none">
              {healthKpis.downtimeLabel}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mecánico: <strong className="font-mono text-slate-700 dark:text-slate-200">{healthKpis.mechanicalDowntimeLabel}</strong>
              {' · '}
              Eléctrico / Warm-Up:{' '}
              <strong className="font-mono text-amber-700 dark:text-amber-400">
                {healthKpis.powerDowntimeLabel}
              </strong>
            </p>
          </div>

          {/* KPI 4: MTTR Promedio */}
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                MTTR Promedio
              </span>
              <Timer className="w-4 h-4 text-[#0E2A47] dark:text-sky-400" />
            </div>
            <p className="font-mono text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-none">
              {healthKpis.mttrLabel}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tiempo promedio de reacción y cierre en este equipo
            </p>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* ADD MAINTENANCE NOTE FORM (COLLAPSIBLE)                               */}
      {/* ===================================================================== */}
      {showNoteForm && (
        <form
          onSubmit={handleSaveMaintenanceNote}
          className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-sm p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#0E2A47] dark:text-sky-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Registrar Nota Técnica de Mantenimiento — {asset.code}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowNoteForm(false)}
              aria-label="Cerrar formulario de nota"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3 space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Tipo de Nota
              </label>
              <select
                value={noteType}
                onChange={(e) => setNoteType(e.target.value as MaintenanceNoteType)}
                className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
              >
                {MAINTENANCE_NOTE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-6 space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Título / Componente Intervenido *
              </label>
              <input
                type="text"
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Ej. Reemplazo de sello hidráulico eje B / Calibración sensor coolant"
                className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
              />
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Tiempo Intervención (min)
              </label>
              <input
                type="number"
                min={0}
                value={noteDowntime}
                onChange={(e) => setNoteDowntime(e.target.value)}
                placeholder="Opcional (ej. 45)"
                className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-mono text-slate-900 dark:text-white outline-none"
              />
            </div>

            <div className="sm:col-span-12 space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Detalle Técnico / Refacciones / Observaciones *
              </label>
              <textarea
                rows={3}
                required
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Describe el ajuste realizado, números de parte cambiados o recomendaciones para próximos turnos..."
                className="w-full p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none resize-none"
              />
            </div>
          </div>

          {noteError && (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
              {noteError}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNoteForm(false)}
              className="h-9 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSavingNote}
              className="h-9 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {isSavingNote ? 'Guardando...' : 'Guardar Nota Técnica'}
            </button>
          </div>
        </form>
      )}

      {/* ===================================================================== */}
      {/* REPETITIVE FAULT DETECTION ALERT (3+ TIMES IN LAST 30 DAYS)           */}
      {/* ===================================================================== */}
      {recurringFaultAlerts.length > 0 && (
        <section
          aria-label="Alertas de fallas repetitivas"
          className="space-y-2.5"
        >
          {recurringFaultAlerts.map((alert) => {
            const isSevere = alert.hasCritical || alert.count >= 5;
            return (
              <div
                key={alert.key}
                className={`rounded-xl border-2 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isSevere
                    ? 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-300 dark:border-rose-500/50 text-rose-900 dark:text-rose-100'
                    : 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-300 dark:border-amber-500/45 text-amber-950 dark:text-amber-100'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      isSevere
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-500 text-slate-950'
                    }`}
                  >
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div>
                    <p
                      className={`text-[11px] font-bold uppercase tracking-wider ${
                        isSevere
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      Detección de Falla Repetitiva (Últimos 30 días)
                    </p>
                    <p className="text-sm sm:text-[15px] font-bold mt-0.5">
                      Alerta de reincidencia: <span className="underline">{alert.faultName}</span> se ha repetido{' '}
                      <span className="font-mono font-black">{alert.count}</span> veces este mes.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setTypeFilter('findings');
                    setSearchQuery(alert.faultName);
                  }}
                  className={`h-9 px-3.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                    isSevere
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                  }`}
                >
                  Ver {alert.count} ocurrencias
                </button>
              </div>
            );
          })}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SEARCH BAR & CHRONOLOGICAL CLINICAL TIMELINE                          */}
      {/* ===================================================================== */}
      <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Línea de Tiempo Clínica ({filteredTimeline.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Eventos ordenados del más reciente al más antiguo ({periodLabel.toLowerCase()}).
            </p>
          </div>

          {/* Fast Keyword Search */}
          <div className="relative w-full lg:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder='Buscar por palabra clave (ej. "coolant", "eje B", "alarma", "fuga")...'
              className="w-full h-9 pl-9 pr-8 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Event Type Quick Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Todos', count: fullTimeline.length },
              {
                id: 'findings',
                label: 'Fallas / Tarjetas Rojas',
                count: periodFindings.length,
              },
              {
                id: 'power',
                label: 'Paros Eléctricos / Warm-Up',
                count: periodPowerLogs.length,
              },
              {
                id: 'audits',
                label: 'Auditorías TPM/5S',
                count: periodAudits.length,
              },
              {
                id: 'notes',
                label: 'Notas de Mantenimiento',
                count: periodNotes.length,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                typeFilter === tab.id
                  ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                  typeFilter === tab.id
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Timeline Events List */}
        {filteredTimeline.length === 0 ? (
          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
            <History className="w-8 h-8 text-slate-400 mx-auto stroke-[1.75]" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {fullTimeline.length === 0
                ? `Sin eventos registrados para ${asset.name} en ${periodLabel.toLowerCase()}`
                : 'Ningún evento coincide con tu búsqueda o filtro'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {fullTimeline.length === 0
                ? 'Prueba seleccionando "Todo el historial" o registra una nota técnica de mantenimiento.'
                : 'Limpia el buscador o cambia el filtro de tipo para ver más registros.'}
            </p>
            {(searchQuery || typeFilter !== 'all' || period !== 'all') && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setTypeFilter('all');
                    setPeriod('all');
                  }}
                  className="h-8 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] text-white text-xs font-semibold cursor-pointer"
                >
                  Mostrar todo el historial
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="relative pl-6 sm:pl-8 space-y-4 before:content-[''] before:absolute before:left-2.5 sm:before:left-3 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
            {filteredTimeline.map((entry) => {
              if (entry.kind === 'power') {
                const p = entry.data;
                const calc = computePowerLogMinutes(p, nowMs);
                const isPendingWarmup = p.warmupStatus === 'pending';
                const isOngoingOutage = !p.outageResolvedAt;

                return (
                  <article
                    key={entry.id}
                    className={`relative rounded-xl border p-4 sm:p-5 space-y-3 ${
                      isOngoingOutage
                        ? 'bg-rose-50/60 dark:bg-rose-950/25 border-rose-300 dark:border-rose-500/50'
                        : isPendingWarmup
                          ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300 dark:border-amber-500/50'
                          : 'bg-slate-50/60 dark:bg-slate-900/50 border-slate-200/90 dark:border-slate-800'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute -left-[22px] sm:-left-[28px] top-5 w-4 h-4 rounded-full ring-4 ring-white dark:ring-[#0F1928] ${
                        isOngoingOutage
                          ? 'bg-rose-600'
                          : isPendingWarmup
                            ? 'bg-amber-500'
                            : 'bg-orange-500'
                      }`}
                    />

                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-100 dark:bg-orange-500/20 text-orange-800 dark:text-orange-300 text-[11px] font-bold">
                            <Zap className="w-3 h-3" />
                            Causa Externa · Falla Eléctrica / Warm-Up
                          </span>
                          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {p.plantIncidentId}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              isOngoingOutage
                                ? 'bg-rose-600 text-white'
                                : isPendingWarmup
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                            }`}
                          >
                            {isOngoingOutage
                              ? 'Apagón en curso'
                              : translateWarmupStatus(p.warmupStatus)}
                          </span>
                        </div>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          Paro Masivo por Falla Eléctrica ({translateWarmupRequirement(p.warmupRequirement)})
                        </h3>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {entry.formattedDate}
                        </p>
                        <p className="inline-flex items-center gap-1 text-xs font-mono font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">
                          <Clock className="w-3.5 h-3.5" />
                          Total: {formatMinutesHuman(calc.totalMinutes)}
                          {calc.isLive ? ' (en vivo)' : ''}
                        </p>
                      </div>
                    </div>

                    {/* Breakdown Grid: Outage vs Supervisor Decision vs Warm-Up */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          1. Tiempo de Apagón
                        </p>
                        <p className="font-mono text-sm font-extrabold text-rose-600 dark:text-rose-400 mt-0.5">
                          {formatMinutesHuman(calc.outageMinutes)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {p.outageResolvedAt
                            ? `Restablecida: ${formatFullDateTime(p.outageResolvedAt)}`
                            : 'Energía pendiente'}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          2. Decisión Supervisor
                        </p>
                        <p className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                          {translateWarmupStatus(p.warmupStatus)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {p.warmupDecisionByName
                            ? `${p.warmupDecisionByName}${p.warmupDecisionById ? ` (#${p.warmupDecisionById})` : ''}`
                            : 'Pendiente de cierre'}
                        </p>
                      </div>

                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Flame className="w-3 h-3 text-amber-500" />
                          3. Tiempo de Warm-Up
                        </p>
                        <p className="font-mono text-sm font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">
                          {formatMinutesHuman(calc.warmupMinutes)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {p.completedByName
                            ? `Liberó: ${p.completedByName}${p.completedById ? ` (#${p.completedById})` : ''}`
                            : isPendingWarmup
                              ? 'Calentando en curso'
                              : 'Sin Warm-Up'}
                        </p>
                      </div>
                    </div>
                  </article>
                );
              }

              if (entry.kind === 'finding') {
                const f = entry.data;
                const isCritical = f.severity === 'Critica';
                const isResolved =
                  f.status === 'Resuelto' || (f.status as string) === 'Cerrado';
                const repairMins = computeFindingRepairMinutes(f, nowMs);

                return (
                  <article
                    key={entry.id}
                    className={`relative rounded-xl border p-4 sm:p-5 space-y-3.5 ${
                      isCritical && !isResolved
                        ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-500/40'
                        : 'bg-slate-50/60 dark:bg-slate-900/50 border-slate-200/90 dark:border-slate-800'
                    }`}
                  >
                    {/* Timeline Node Dot */}
                    <span
                      aria-hidden="true"
                      className={`absolute -left-[22px] sm:-left-[28px] top-5 w-4 h-4 rounded-full ring-4 ring-white dark:ring-[#0F1928] flex items-center justify-center ${
                        isCritical
                          ? 'bg-rose-600'
                          : f.severity === 'Media'
                            ? 'bg-amber-500'
                            : 'bg-sky-500'
                      }`}
                    />

                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                            <AlertOctagon className="w-3 h-3" />
                            Falla / Tarjeta Roja
                          </span>
                          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {f.id}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              isCritical
                                ? 'bg-rose-600 text-white'
                                : f.severity === 'Media'
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isCritical ? 'Crítica' : f.severity}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                              isResolved
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                : f.status === 'En Proceso'
                                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300'
                                  : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {f.status}
                          </span>
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          {f.itemTitle}
                        </h3>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {entry.formattedDate}
                        </p>
                        {repairMins !== null && (
                          <p className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[#0E2A47] dark:text-sky-400 mt-0.5">
                            <Clock className="w-3 h-3" />
                            {isResolved
                              ? `Reparación: ${formatMinutesHuman(repairMins)}`
                              : `Abierto: ${formatMinutesHuman(repairMins)}`}
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {f.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        Reportó: <strong className="text-slate-800 dark:text-slate-200">{f.reportedBy}</strong>
                      </span>
                      {f.resolvedBy && (
                        <span>
                          Cerró: <strong className="text-slate-800 dark:text-slate-200">{f.resolvedBy}</strong>
                        </span>
                      )}
                    </div>

                    {/* Documented Root Cause */}
                    {f.rootCause && f.rootCause.trim().length > 0 && (
                      <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 p-3 space-y-0.5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                          Causa Raíz y Acción Correctiva Documentada
                        </p>
                        <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200">
                          {f.rootCause}
                        </p>
                      </div>
                    )}

                    {/* Expandable Before / After Evidence Thumbnails (or Archived Evidence Card) */}
                    {f.evidenceArchived ? (
                      <ArchivedEvidenceCard archiveReference={f.archiveReference} />
                    ) : (
                      (f.photoDataUrl || f.afterPhotoDataUrl) && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {f.photoDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxPhoto({
                                  src: f.photoDataUrl!,
                                  title: `Antes (Falla) — ${f.itemTitle}`,
                                  instruction: f.description,
                                  tag: `${f.id} · Antes`,
                                })
                              }
                              className="group relative w-32 h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-900 cursor-pointer shadow-xs"
                            >
                              <img
                                src={f.photoDataUrl}
                                alt={`Evidencia antes: ${f.itemTitle}`}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                              <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-rose-600/90 text-white text-[10px] font-bold inline-flex items-center gap-1">
                                <ImageIcon className="w-2.5 h-2.5" />
                                Antes
                              </span>
                            </button>
                          )}
                          {f.afterPhotoDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxPhoto({
                                  src: f.afterPhotoDataUrl!,
                                  title: `Después (Corrección) — ${f.itemTitle}`,
                                  instruction: f.rootCause || 'Corrección verificada al cierre del ticket.',
                                  tag: `${f.id} · Después`,
                                })
                              }
                              className="group relative w-32 h-24 rounded-lg overflow-hidden border border-emerald-300 dark:border-emerald-600/60 bg-slate-900 cursor-pointer shadow-xs"
                            >
                              <img
                                src={f.afterPhotoDataUrl}
                                alt={`Evidencia después: ${f.itemTitle}`}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                              <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-emerald-600/95 text-white text-[10px] font-bold inline-flex items-center gap-1">
                                <ImageIcon className="w-2.5 h-2.5" />
                                Después
                              </span>
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </article>
                );
              }

              if (entry.kind === 'audit') {
                const r = entry.data;
                const failedAnswers = r.answers.filter((a) => a.status === 'NO_CUMPLE');
                const tpl = templates.find((t) => t.id === r.templateId);

                return (
                  <article
                    key={entry.id}
                    className="relative rounded-xl bg-slate-50/60 dark:bg-slate-900/50 border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute -left-[22px] sm:-left-[28px] top-5 w-4 h-4 rounded-full ring-4 ring-white dark:ring-[#0F1928] ${
                        r.noCumpleCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />

                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 text-[#0E2A47] dark:text-sky-300 text-[11px] font-bold">
                            <ClipboardCheck className="w-3 h-3" />
                            Auditoría {r.category}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold">
                            {r.shift}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#0E2A47] dark:bg-[#2E75B6] text-white font-mono text-[10.5px] font-bold">
                            {r.documentCode ?? 'FOR-TPM-01'} ·{' '}
                            {formatTemplateRevision(r.templateVersion)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold border ${
                              r.score >= 92
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                : r.score >= 80
                                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300'
                                  : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {r.score}%
                          </span>
                        </div>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          {r.templateName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Operador: <strong className="text-slate-800 dark:text-slate-200">{r.operatorName}</strong>
                          {r.operatorEmployeeNumber ? ` (#${r.operatorEmployeeNumber})` : ''} ·{' '}
                          {r.cumpleCount} Cumple · {r.noCumpleCount} No Cumple · {r.naCount} N/A
                        </p>
                      </div>

                      <p className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                        {entry.formattedDate}
                      </p>
                    </div>

                    {r.evidenceArchived && (
                      <ArchivedEvidenceCard archiveReference={r.archiveReference} />
                    )}

                    {failedAnswers.length > 0 && (
                      <div className="rounded-lg bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-500/25 p-3 space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                          Puntos marcados como NO CUMPLE ({failedAnswers.length})
                        </p>
                        <div className="space-y-1.5">
                          {failedAnswers.map((ans) => {
                            const frozenSnap = r.templateSnapshot?.find((it) => it.id === ans.itemId);
                            const itemMeta = tpl?.items.find((it) => it.id === ans.itemId);
                            const resolvedTitle =
                              frozenSnap?.title ?? itemMeta?.title ?? 'Punto de checklist';
                            return (
                              <div
                                key={ans.itemId}
                                className="flex items-start justify-between gap-2 text-xs text-slate-800 dark:text-slate-200"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold">
                                    • {resolvedTitle}:
                                  </span>{' '}
                                  <span className="text-slate-600 dark:text-slate-300">
                                    {ans.comment || 'Sin comentario'}
                                  </span>
                                </div>
                                {ans.photoDataUrl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxPhoto({
                                        src: ans.photoDataUrl!,
                                        title: resolvedTitle || 'Evidencia NO CUMPLE',
                                        instruction: ans.comment,
                                        tag: `Auditoría ${r.id}`,
                                      })
                                    }
                                    className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-[#0E2A47] dark:text-sky-400 shrink-0 cursor-pointer"
                                  >
                                    Ver foto
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </article>
                );
              }

              // Maintenance Technical Note
              const n = entry.data;
              const canDeleteNote =
                isSuperAdmin || (user && n.authorEmployeeNumber === user.employeeNumber);

              return (
                <article
                  key={entry.id}
                  className="relative rounded-xl bg-sky-50/40 dark:bg-sky-950/15 border border-sky-200/80 dark:border-sky-800/60 p-4 sm:p-5 space-y-2.5"
                >
                  <span
                    aria-hidden="true"
                    className="absolute -left-[22px] sm:-left-[28px] top-5 w-4 h-4 rounded-full bg-[#2E75B6] ring-4 ring-white dark:ring-[#0F1928]"
                  />

                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 text-[11px] font-bold">
                          <FileText className="w-3 h-3" />
                          Nota de Mantenimiento · {n.noteType}
                        </span>
                        {n.downtimeMinutes && (
                          <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Intervención: {formatMinutesHuman(n.downtimeMinutes)}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                        {n.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {entry.formattedDate}
                      </span>
                      {canDeleteNote &&
                        (confirmDeleteNoteId === n.id ? (
                          <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 rounded-md px-1.5 py-0.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteMachineNote(n.id);
                                setConfirmDeleteNoteId(null);
                                setNoticeMsg('Nota técnica eliminada.');
                              }}
                              className="text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:underline px-1 cursor-pointer"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteNoteId(null)}
                              className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 px-1 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteNoteId(n.id)}
                            title="Eliminar nota"
                            aria-label="Eliminar nota"
                            className="w-7 h-7 rounded-md hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {n.content}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Registrado por: <strong className="text-slate-800 dark:text-slate-200">{n.authorName}</strong>
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Expandable Evidence Lightbox Modal */}
      <ReferenceImageModal
        isOpen={Boolean(lightboxPhoto)}
        onClose={() => setLightboxPhoto(null)}
        imageUrl={lightboxPhoto?.src}
        title={lightboxPhoto?.title ?? ''}
        instruction={lightboxPhoto?.instruction}
        categoryTag={lightboxPhoto?.tag}
      />
    </div>
  );
};

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Asset,
  AssetStatus,
  AuditActionType,
  AuditEntityType,
  AuditLogEntry,
  AuditRun,
  AuditTemplate,
  AuditTemplateSnapshotItem,
  ChecklistItem,
  ChemicalStockStatus,
  Department,
  ElectronicSignatureEntry,
  Finding,
  FindingStatus,
  MachineMaintenanceNote,
  MachinePowerDowntimeLog,
  MaintenanceNoteType,
  PlantArea,
  PlantIncident,
  PlantIncidentStatus,
  PlantIncidentType,
  PowerOutageWarmupChoice,
  ShiftName,
  SqdcpLog,
  SqdcpLogInput,
  TpmTemplate,
  UserRole,
  WarmupRequirement,
  WeeklyCompliancePoint,
} from '../types';
import {
  PLANT_INCIDENT_CATEGORIES,
  auditTemplateToTpmTemplate,
  buildSqdcpSlotKey,
  calculateSqdcpFpy,
  canUserReportPlantIncidents,
  canUserViewMachineHistory,
  canUserViewPlantIncidents,
  formatSqdcpFpy,
  getChemicalIncidentImpact,
  isAssetInWarmup,
  isAssetMechanicalFault,
  isAssetPlantStopped,
  isAssetStopped,
  normalizeSqdcpEmployeeTag,
  resolveAssetTemplateId,
  tpmTemplateToAuditTemplate,
} from '../types/database';
import {
  AUDIT_TEMPLATES,
  CURRENT_OPERATOR,
  INITIAL_ASSETS,
  INITIAL_AUDIT_RUNS,
  INITIAL_FINDINGS,
  INITIAL_TPM_TEMPLATES,
} from '../data/mockData';
import { PLANT_OFFICIAL_NAME, type UserProfileRecord } from '../data/mockUsers';
import {
  ensureDatabaseSeeded,
  loadAllTpmTemplatesFromDb,
  offlineDb,
  putTpmTemplateInDb,
  resetOfflineDatabase,
} from '../lib/offlineDb';
import { syncService, type SyncStatusSnapshot } from '../lib/syncService';
import {
  computeOfflineVerifier,
  extractEvidenceStoragePath,
  isSupabaseConfigured,
  supabaseService,
} from '../lib/supabase';
import {
  formatPeriodKey,
  formatPeriodLabel,
  getRecordIsoDate,
  isDateInClosedPeriod,
  isPeriodClosed,
} from '../utils/archiveExporter';
import { getCurrentShiftBounds, getShiftHoursLabel } from '../utils/shiftHandoverCheck';
import { safeLogger } from '../utils/safeLogger';
import {
  archivePurgeSchema,
  assetInputSchema,
  createEmployeeSchema,
  formatZodError,
  machineNoteSchema,
  resetPasswordSchema,
  resolveTicketSchema,
  sqdcpLogInputSchema,
  ticketInputSchema,
  updateEmployeeSchema,
} from '../utils/validationSchemas';
import { useAuth } from './AuthContext';

export interface ResolveTicketPayload {
  rootCause: string;
  afterPhotoDataUrl: string;
  resolvedBy?: string;
  /** Personal password for 21 CFR Part 11 electronic signature when releasing a stopped machine */
  signaturePassword?: string;
}

export interface QuickTicketPayload {
  assetId: string;
  category: Finding['category'];
  itemTitle: string;
  description: string;
  severity: Finding['severity'];
  photoDataUrl?: string;
  /** Explicitly stops the machine ("Fuera de servicio") and exempts it from TPM */
  stopMachine?: boolean;
}

export interface CreateEmployeePayload {
  employeeNumber: string;
  name: string;
  role: UserRole;
  title?: string;
  shift: ShiftName;
  department: Department;
  area?: PlantArea;
  password: string;
}

export interface UpdateEmployeePayload {
  employeeNumber: string;
  name: string;
  role: UserRole;
  shift: ShiftName;
  department: Department;
  area?: PlantArea;
  title?: string;
}

export interface CreatePlantIncidentPayload {
  type: PlantIncidentType;
  chemicalStatus?: ChemicalStockStatus;
  chemicalName?: string;
  notes?: string;
  photoDataUrl?: string;
}

export interface ResolvePlantIncidentPayload {
  resolutionNotes?: string;
  resolvedBy?: string;
  /** Personal password for 21 CFR Part 11 electronic signature (required when closing power outages) */
  signaturePassword?: string;
  /** Supervisor Warm-Up decision for 40-60 min power outages */
  warmupDecisions?: {
    default?: PowerOutageWarmupChoice;
    overrides?: Record<string, PowerOutageWarmupChoice>;
  };
}

export interface CreateMachineNotePayload {
  assetId: string;
  noteType: MaintenanceNoteType;
  title: string;
  content: string;
  downtimeMinutes?: number;
}

interface GembaContextValue {
  isReady: boolean;
  isSupabaseEnabled: boolean;
  profiles: UserProfileRecord[];
  assets: Asset[];
  templates: AuditTemplate[];
  tpmTemplates: TpmTemplate[];
  findings: Finding[];
  auditRuns: AuditRun[];
  plantIncidents: PlantIncident[];
  machineNotes: MachineMaintenanceNote[];
  machinePowerDowntimeLogs: MachinePowerDowntimeLog[];
  sqdcpLogs: SqdcpLog[];
  auditLogs: AuditLogEntry[];
  electronicSignatures: ElectronicSignatureEntry[];
  weeklyData: WeeklyCompliancePoint[];
  isOnline: boolean;
  isBrowserOnline: boolean;
  simulatedOffline: boolean;
  pendingSyncCount: number;
  pendingAuditsCount: number;
  pendingTicketsCount: number;
  pendingPlantIncidentsCount: number;
  pendingSqdcpLogsCount: number;
  isSyncing: boolean;
  lastSyncedAt: string;
  toggleSimulatedOffline: () => void;
  syncNow: () => Promise<void>;
  refreshFromCloud: () => Promise<void>;
  recordAuditRun: (run: Omit<AuditRun, 'id' | 'synced'>) => Promise<{
    savedRun: AuditRun;
    createdFindings: Finding[];
  }>;
  deleteAuditRun: (runId: string, reason?: string) => Promise<{ ok: boolean; error?: string }>;
  clearAuditHistory: (
    department?: Department,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  createQuickTicket: (payload: QuickTicketPayload) => Promise<Finding | null>;
  updateFindingStatus: (
    findingId: string,
    status: FindingStatus,
    assignedTo?: string,
    reason?: string
  ) => Promise<void>;
  resolveFinding: (
    findingId: string,
    payload: ResolveTicketPayload,
    reason?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    assetRestoredToOperational: boolean;
    signatureId?: string;
  }>;
  cancelFinding: (findingId: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  createPlantIncident: (
    payload: CreatePlantIncidentPayload
  ) => Promise<{
    ok: boolean;
    error?: string;
    incident?: PlantIncident;
    affectedMachinesCount?: number;
    protectedFaultMachinesCount?: number;
  }>;
  updatePlantIncidentStatus: (
    incidentId: string,
    status: Extract<PlantIncidentStatus, 'Activo' | 'En Atención'>,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  resolvePlantIncident: (
    incidentId: string,
    payload?: ResolvePlantIncidentPayload
  ) => Promise<{
    ok: boolean;
    error?: string;
    incident?: PlantIncident;
    decisionSummary?: string;
    operationalCount?: number;
    warmupCount?: number;
    signatureId?: string;
  }>;
  completeMachineWarmup: (machineId: string) => Promise<{
    ok: boolean;
    error?: string;
    outageMinutes?: number;
    warmupMinutes?: number;
    totalDowntimeMinutes?: number;
    totalDowntimeLabel?: string;
  }>;
  addMachineNote: (
    payload: CreateMachineNotePayload
  ) => Promise<{ ok: boolean; error?: string; note?: MachineMaintenanceNote }>;
  deleteMachineNote: (noteId: string) => Promise<{ ok: boolean; error?: string }>;
  saveSqdcpLog: (
    input: SqdcpLogInput
  ) => Promise<{
    ok: boolean;
    error?: string;
    log?: SqdcpLog;
    syncedToCloud?: boolean;
    action?: 'CREATE' | 'UPDATE';
  }>;
  updateAssetStatus: (
    assetId: string,
    status: AssetStatus,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  addAsset: (
    input: Pick<Asset, 'code' | 'name' | 'model' | 'area' | 'operator' | 'defaultTemplateId'> & {
      department?: Department;
      templateId?: string;
    }
  ) => Promise<{ ok: boolean; error?: string; asset?: Asset }>;
  deleteAsset: (assetId: string, reason?: string) => Promise<{ ok: boolean; error?: string }>;
  saveMachineChecklist: (assetId: string, items: ChecklistItem[], checklistTitle?: string) => Promise<AuditTemplate | null>;
  saveTemplate: (template: AuditTemplate, changeReason?: string) => Promise<{ ok: boolean; error?: string }>;
  deleteTemplate: (templateId: string, reason?: string) => Promise<{ ok: boolean; error?: string }>;
  saveTpmTemplate: (
    template: TpmTemplate,
    changeReason?: string
  ) => Promise<{ ok: boolean; error?: string; template?: TpmTemplate }>;
  duplicateTpmTemplate: (
    templateId: string,
    newName?: string
  ) => Promise<{ ok: boolean; error?: string; template?: TpmTemplate }>;
  deleteTpmTemplate: (templateId: string, reason?: string) => Promise<{ ok: boolean; error?: string }>;
  assignTemplateToMachines: (
    templateId: string | null,
    assignAssetIds: string[],
    unlinkAssetIds?: string[]
  ) => Promise<{ ok: boolean; error?: string; updatedCount: number }>;
  createEmployeeProfile: (payload: CreateEmployeePayload) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  updateEmployeeProfile: (
    payload: UpdateEmployeePayload,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  resetEmployeePassword: (employeeNumber: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  deleteEmployeeProfile: (
    employeeNumber: string,
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  purgeArchivedPeriodMedia: (params: {
    year: number;
    month: number;
    archiveReference: string;
    password: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    purgedPhotosCount?: number;
    updatedRecordsCount?: number;
    protectedOpenTicketsCount?: number;
    signatureId?: string;
  }>;
  resetDemoData: () => Promise<void>;
}

const GembaContext = createContext<GembaContextValue | null>(null);

const DELETED_SAMPLE_TPLS_KEY = 'schivo_deleted_sample_tpls_v1';

function getDeletedSampleTemplateIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_SAMPLE_TPLS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch {
    // Ignore storage errors
  }
  return new Set();
}

function markSampleTemplateDeleted(templateId: string): void {
  if (!INITIAL_TPM_TEMPLATES.some((t) => t.id === templateId)) return;
  try {
    const set = getDeletedSampleTemplateIds();
    set.add(templateId);
    localStorage.setItem(DELETED_SAMPLE_TPLS_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage errors
  }
}

function formatNowTime(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `Hoy ${hh}:${mm}`;
}

function generateShortId(prefix: string, extra = ''): string {
  const timePart = Date.now().toString(36).toUpperCase().slice(-5);
  const randPart = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${timePart}${randPart}${extra}`;
}

function makeQueueRevision(): string {
  return `${new Date().toISOString()}#${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeForAuditLog(obj: unknown): Record<string, unknown> | null {
  if (!obj || typeof obj !== 'object') return null;
  const scrub = (val: unknown, depth = 0): unknown => {
    if (depth > 4) return '[...]';
    if (typeof val === 'string') {
      if (val.startsWith('data:image/')) return '[imagen comprimida]';
      return val.length > 500 ? `${val.slice(0, 500)}…` : val;
    }
    if (Array.isArray(val)) {
      return val.slice(0, 30).map((item) => scrub(item, depth + 1));
    }
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (k === 'password' || k === 'password_hash' || k === 'offlineVerifier' || k === 'sessionToken') {
          continue;
        }
        if (v !== undefined) {
          out[k] = scrub(v, depth + 1);
        }
      }
      return out;
    }
    return val;
  };
  return scrub(obj) as Record<string, unknown>;
}

function getAuditRunSortTime(run: AuditRun): number {
  const iso = run.createdAtIso ?? run.answers?.[0]?.answeredAt;
  if (iso) {
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

function getFindingSortTime(finding: Finding): number {
  if (finding.createdAtIso) {
    const parsed = Date.parse(finding.createdAtIso);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

function getPlantIncidentSortTime(incident: PlantIncident): number {
  if (incident.createdAtIso) {
    const parsed = Date.parse(incident.createdAtIso);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

export const GembaProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isSuperAdmin, activeDepartment, syncActiveUserProfile, logout } = useAuth();
  const [isReady, setIsReady] = useState(false);
  const lastPulledUserEmpRef = useRef<string | null>(null);
  const initialPullDoneRef = useRef(false);
  const cloudProfilesSyncedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const prevWasSyncingRef = useRef(false);
  const [profiles, setProfiles] = useState<UserProfileRecord[]>([]);
  const [assets, setAssets] = useState<Asset[]>(INITIAL_ASSETS);
  const [tpmTemplates, setTpmTemplates] = useState<TpmTemplate[]>(
    isSupabaseConfigured ? [] : INITIAL_TPM_TEMPLATES
  );
  const [templates, setTemplates] = useState<AuditTemplate[]>(
    isSupabaseConfigured ? [] : AUDIT_TEMPLATES
  );
  const [findings, setFindings] = useState<Finding[]>(INITIAL_FINDINGS);
  const [auditRuns, setAuditRuns] = useState<AuditRun[]>(INITIAL_AUDIT_RUNS);
  const [plantIncidents, setPlantIncidents] = useState<PlantIncident[]>([]);
  const [machineNotes, setMachineNotes] = useState<MachineMaintenanceNote[]>([]);
  const [machinePowerDowntimeLogs, setMachinePowerDowntimeLogs] = useState<
    MachinePowerDowntimeLog[]
  >([]);
  const [sqdcpLogs, setSqdcpLogs] = useState<SqdcpLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [electronicSignatures, setElectronicSignatures] = useState<ElectronicSignatureEntry[]>([]);
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStatusSnapshot>({
    pendingAuditsCount: 0,
    pendingTicketsCount: 0,
    pendingPlantIncidentsCount: 0,
    pendingTpmTemplatesCount: 0,
    pendingAssetLinksCount: 0,
    pendingMachineNotesCount: 0,
    pendingAuditLogsCount: 0,
    pendingElectronicSignaturesCount: 0,
    pendingSqdcpLogsCount: 0,
    totalPendingCount: 0,
    isSyncing: false,
    lastSyncedAt: 'Hace un momento',
    lastSyncSummary: null,
    backendMode: isSupabaseConfigured ? 'supabase' : 'local-fallback',
  });

  const isOnline = browserOnline && !simulatedOffline;

  const appendAuditLog = useCallback(
    async (params: {
      actionType: AuditActionType;
      entityType: AuditEntityType;
      entityId: string;
      department?: Department;
      oldValue: unknown;
      newValue: unknown;
      reason: string;
    }) => {
      const nowIso = new Date().toISOString();
      const entry: AuditLogEntry = {
        id: generateShortId('LOG'),
        serverTimestamp: nowIso,
        actorId: user?.employeeNumber ?? 'SYSTEM',
        actorName: user?.name ?? 'Sistema',
        actorRole: user?.role ?? 'supervisor',
        department: params.department ?? user?.department ?? activeDepartment ?? 'Maquinado',
        actionType: params.actionType,
        entityType: params.entityType,
        entityId: params.entityId,
        oldValue: sanitizeForAuditLog(params.oldValue),
        newValue: sanitizeForAuditLog(params.newValue),
        reason: params.reason.trim() || 'Registro operativo estándar',
        synced: false,
      };
      await offlineDb.transaction('rw', [offlineDb.auditLogs, offlineDb.pendingAuditLogs], async () => {
        await offlineDb.auditLogs.put(entry);
        await offlineDb.pendingAuditLogs.put({
          id: entry.id,
          createdAt: makeQueueRevision(),
          payload: entry,
        });
      });
      return entry;
    },
    [user, activeDepartment]
  );

  const refreshFromDb = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const [
      dbProfiles,
      dbAssets,
      dbTpmTemplates,
      dbFindings,
      dbRuns,
      dbPlantIncidents,
      dbMachineNotes,
      dbAuditLogs,
      dbElectronicSignatures,
      dbPowerDowntimeLogs,
      dbSqdcpLogs,
    ] = await Promise.all([
      offlineDb.profiles.toArray(),
      offlineDb.assets.toArray(),
      loadAllTpmTemplatesFromDb(),
      offlineDb.tickets.toArray(),
      offlineDb.auditHistory.toArray(),
      offlineDb.plantIncidents.toArray(),
      offlineDb.machineNotes.toArray(),
      offlineDb.auditLogs.toArray(),
      offlineDb.electronicSignatures.toArray(),
      offlineDb.machinePowerDowntimeLogs.toArray(),
      offlineDb.sqdcpLogs.toArray(),
    ]);

    // Ignore out-of-order stale reads if a newer refresh already started
    if (seq !== refreshSeqRef.current) return;

    // Filter out soft-deleted (isActive === false) records from active daily operations
    const activeProfiles = dbProfiles.filter(
      (p) => p.active !== false && p.isActive !== false
    );
    const activeAssets = dbAssets
      .filter((a) => a.isActive !== false)
      .map((a) => {
        const resolvedTpl = resolveAssetTemplateId(a);
        return {
          ...a,
          templateId: resolvedTpl || undefined,
          defaultTemplateId: resolvedTpl,
        };
      });
    const activeTpmTemplates = dbTpmTemplates.filter((t) => t.isActive !== false);
    const activeFindings = dbFindings
      .filter((f) => f.isActive !== false)
      .map((f) =>
        (f.status as string) === 'Cerrado' ? { ...f, status: 'Resuelto' as FindingStatus } : f
      );
    const activeRuns = dbRuns.filter((r) => r.isActive !== false);
    const activePlantIncidents = dbPlantIncidents.filter((i) => i.isActive !== false);

    setProfiles(
      [...activeProfiles].sort((a, b) =>
        a.employeeNumber.localeCompare(b.employeeNumber, 'es', { numeric: true })
      )
    );
    setAssets(activeAssets);
    setTpmTemplates(activeTpmTemplates);
    setTemplates(activeTpmTemplates.map(tpmTemplateToAuditTemplate));
    setFindings(
      [...activeFindings].sort((a, b) => {
        const diff = getFindingSortTime(b) - getFindingSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
    setAuditRuns(
      [...activeRuns].sort((a, b) => {
        const diff = getAuditRunSortTime(b) - getAuditRunSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
    setPlantIncidents(
      [...activePlantIncidents].sort((a, b) => {
        const diff = getPlantIncidentSortTime(b) - getPlantIncidentSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
    setMachineNotes(
      [...dbMachineNotes].sort((a, b) => {
        const ta = Date.parse(a.createdAtIso || '') || 0;
        const tb = Date.parse(b.createdAtIso || '') || 0;
        return tb !== ta ? tb - ta : b.id.localeCompare(a.id);
      })
    );
    setAuditLogs(
      [...dbAuditLogs].sort((a, b) => {
        const ta = Date.parse(a.serverTimestamp || '') || 0;
        const tb = Date.parse(b.serverTimestamp || '') || 0;
        return tb !== ta ? tb - ta : b.id.localeCompare(a.id);
      })
    );
    setElectronicSignatures(
      [...dbElectronicSignatures].sort((a, b) => {
        const ta = Date.parse(a.signedAt || '') || 0;
        const tb = Date.parse(b.signedAt || '') || 0;
        return tb !== ta ? tb - ta : b.id.localeCompare(a.id);
      })
    );
    setMachinePowerDowntimeLogs(
      [...dbPowerDowntimeLogs].sort((a, b) => {
        const ta = Date.parse(a.outageStartedAt || '') || 0;
        const tb = Date.parse(b.outageStartedAt || '') || 0;
        return tb !== ta ? tb - ta : b.id.localeCompare(a.id);
      })
    );
    setSqdcpLogs(
      [...dbSqdcpLogs].sort((a, b) => {
        if (b.workDate !== a.workDate) return b.workDate.localeCompare(a.workDate);
        if (b.shift !== a.shift) return b.shift === 'Noche' ? 1 : -1;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
    );
  }, []);

  const refreshFromCloud = useCallback(async () => {
    if (!syncService.isEffectivelyOnline() || !isSupabaseConfigured) {
      await refreshFromDb();
      return;
    }

    const [
      pendingA,
      pendingT,
      pendingP,
      pendingTpl,
      pendingLinks,
      pendingNotes,
      pendingLogs,
      pendingEsigs,
      pendingSqdcp,
    ] = await Promise.all([
      offlineDb.pendingAudits.count(),
      offlineDb.pendingTickets.count(),
      offlineDb.pendingPlantIncidents.count(),
      offlineDb.pendingTpmTemplates.count(),
      offlineDb.pendingAssetLinks.count(),
      offlineDb.pendingMachineNotes.count(),
      offlineDb.pendingAuditLogs.count(),
      offlineDb.pendingElectronicSignatures.count(),
      offlineDb.pendingSqdcpLogs.count(),
    ]);
    if (
      pendingA > 0 ||
      pendingT > 0 ||
      pendingP > 0 ||
      pendingTpl > 0 ||
      pendingLinks > 0 ||
      pendingNotes > 0 ||
      pendingLogs > 0 ||
      pendingEsigs > 0 ||
      pendingSqdcp > 0
    ) {
      await syncService.syncPendingQueue('auto-online');
    }

    const cloud = await supabaseService.pullCloudSnapshot();
    if (!cloud.pulled) return;

    await offlineDb.transaction(
      'rw',
      [
        offlineDb.profiles,
        offlineDb.assets,
        offlineDb.templates,
        offlineDb.tpmTemplates,
        offlineDb.tpmTemplateItems,
        offlineDb.auditHistory,
        offlineDb.tickets,
        offlineDb.plantIncidents,
        offlineDb.machineNotes,
        offlineDb.auditLogs,
        offlineDb.electronicSignatures,
        offlineDb.machinePowerDowntimeLogs,
        offlineDb.sqdcpLogs,
        offlineDb.pendingAudits,
        offlineDb.pendingTickets,
        offlineDb.pendingPlantIncidents,
        offlineDb.pendingTpmTemplates,
        offlineDb.pendingAssetLinks,
        offlineDb.pendingMachineNotes,
        offlineDb.pendingAuditLogs,
        offlineDb.pendingElectronicSignatures,
        offlineDb.pendingSqdcpLogs,
      ],
      async () => {
        if (cloud.profiles && cloud.profiles.length > 0) {
          // Zero Trust: NEVER store passwords, hashes, or offline verifiers in Dexie.js
          await offlineDb.profiles.clear();
          await offlineDb.profiles.bulkPut(cloud.profiles);
        }
        if (cloud.assets) {
          const pendingLinksList = await offlineDb.pendingAssetLinks.toArray();
          const pendingByAssetId = new Map(pendingLinksList.map((p) => [p.id, p.payload]));
          const mergedAssets = cloud.assets.map((ca) => pendingByAssetId.get(ca.id) ?? ca);
          await offlineDb.assets.clear();
          if (mergedAssets.length > 0) {
            await offlineDb.assets.bulkPut(mergedAssets);
          }
        }
        if (cloud.tpmTemplates) {
          const pendingTplList = await offlineDb.pendingTpmTemplates.toArray();
          const pendingByTplId = new Map(pendingTplList.map((p) => [p.id, p]));
          const deletedSamples = getDeletedSampleTemplateIds();
          const cloudHasRefTemplates = cloud.tpmTemplates.some((t) =>
            t.items.some((it) => Boolean(it.referenceImageUrl))
          );

          const finalMap = new Map<string, TpmTemplate>();
          for (const ct of cloud.tpmTemplates) {
            finalMap.set(ct.id, ct);
          }

          // Only inject local sample TPM templates when running without Supabase configured
          if (!isSupabaseConfigured && !cloudHasRefTemplates) {
            for (const sample of INITIAL_TPM_TEMPLATES) {
              if (!finalMap.has(sample.id) && !deletedSamples.has(sample.id)) {
                finalMap.set(sample.id, sample);
              }
            }
          }

          // Re-apply any unsynced local template edits/soft-deletes
          for (const [tid, pending] of pendingByTplId.entries()) {
            if (pending.action === 'delete') {
              if (pending.payload) {
                finalMap.set(tid, { ...pending.payload, isActive: false });
              } else {
                const existing = finalMap.get(tid);
                if (existing) {
                  finalMap.set(tid, { ...existing, isActive: false });
                } else {
                  finalMap.delete(tid);
                }
              }
            } else if (pending.payload) {
              finalMap.set(tid, pending.payload);
            }
          }

          await offlineDb.tpmTemplates.clear();
          await offlineDb.tpmTemplateItems.clear();
          await offlineDb.templates.clear();

          const finalTemplates = Array.from(finalMap.values());
          if (finalTemplates.length > 0) {
            const headers = finalTemplates.map(({ items: _items, ...hdr }) => hdr);
            const flatItems = finalTemplates.flatMap((t) =>
              t.items.map((it, idx) => ({ ...it, templateId: t.id, orderIndex: idx + 1 }))
            );
            await offlineDb.tpmTemplates.bulkPut(headers);
            if (flatItems.length > 0) {
              await offlineDb.tpmTemplateItems.bulkPut(flatItems);
            }
            await offlineDb.templates.bulkPut(finalTemplates.map(tpmTemplateToAuditTemplate));
          }
        }
        if (cloud.auditRuns) {
          const pendingRunIds = new Set(
            (await offlineDb.pendingAudits.toArray()).map((p) => p.id)
          );
          const existingLocalRuns = await offlineDb.auditHistory.toArray();
          const localById = new Map(existingLocalRuns.map((r) => [r.id, r]));
          const localPendingRuns = existingLocalRuns.filter((r) => pendingRunIds.has(r.id));
          // Preserve local evidenceArchived metadata if cloud schema has not yet migrated archive columns
          const mergedCloudRuns = cloud.auditRuns.map((cr) => {
            const local = localById.get(cr.id);
            if (!cr.evidenceArchived && local?.evidenceArchived) {
              return {
                ...cr,
                evidenceArchived: true,
                archiveReference: local.archiveReference,
                archivedAt: local.archivedAt,
                archivedBy: local.archivedBy,
                answers: (cr.answers ?? []).map((ans) => ({ ...ans, photoDataUrl: undefined })),
              };
            }
            return cr;
          });
          await offlineDb.auditHistory.clear();
          if (mergedCloudRuns.length > 0) {
            await offlineDb.auditHistory.bulkPut(mergedCloudRuns);
          }
          if (localPendingRuns.length > 0) {
            await offlineDb.auditHistory.bulkPut(localPendingRuns);
          }
        }
        if (cloud.tickets) {
          const pendingTicketIds = new Set(
            (await offlineDb.pendingTickets.toArray()).map((p) => p.id)
          );
          const existingLocalTickets = await offlineDb.tickets.toArray();
          const localById = new Map(existingLocalTickets.map((t) => [t.id, t]));
          const localPendingTickets = existingLocalTickets.filter((t) =>
            pendingTicketIds.has(t.id)
          );
          const mergedCloudTickets = cloud.tickets.map((ct) => {
            const local = localById.get(ct.id);
            if (!ct.evidenceArchived && local?.evidenceArchived) {
              return {
                ...ct,
                photoDataUrl: undefined,
                afterPhotoDataUrl: undefined,
                evidenceArchived: true,
                archiveReference: local.archiveReference,
                archivedAt: local.archivedAt,
                archivedBy: local.archivedBy,
              };
            }
            return ct;
          });
          await offlineDb.tickets.clear();
          if (mergedCloudTickets.length > 0) {
            await offlineDb.tickets.bulkPut(mergedCloudTickets);
          }
          if (localPendingTickets.length > 0) {
            await offlineDb.tickets.bulkPut(localPendingTickets);
          }
        }
        if (cloud.plantIncidents) {
          const pendingIncidentIds = new Set(
            (await offlineDb.pendingPlantIncidents.toArray()).map((p) => p.id)
          );
          const existingLocalIncidents = await offlineDb.plantIncidents.toArray();
          const localById = new Map(existingLocalIncidents.map((i) => [i.id, i]));
          const localPendingIncidents = existingLocalIncidents.filter((i) =>
            pendingIncidentIds.has(i.id)
          );
          const mergedCloudIncidents = cloud.plantIncidents.map((ci) => {
            const local = localById.get(ci.id);
            if (!ci.evidenceArchived && local?.evidenceArchived) {
              return {
                ...ci,
                photoDataUrl: undefined,
                evidenceArchived: true,
                archiveReference: local.archiveReference,
                archivedAt: local.archivedAt,
                archivedBy: local.archivedBy,
              };
            }
            return ci;
          });
          await offlineDb.plantIncidents.clear();
          if (mergedCloudIncidents.length > 0) {
            await offlineDb.plantIncidents.bulkPut(mergedCloudIncidents);
          }
          if (localPendingIncidents.length > 0) {
            await offlineDb.plantIncidents.bulkPut(localPendingIncidents);
          }
        }
        if (cloud.machineNotes) {
          const pendingNotesList = await offlineDb.pendingMachineNotes.toArray();
          const pendingByNoteId = new Map(pendingNotesList.map((p) => [p.id, p]));
          const finalNoteMap = new Map(cloud.machineNotes.map((n) => [n.id, n]));
          for (const [nid, pending] of pendingByNoteId.entries()) {
            if (pending.action === 'delete') {
              finalNoteMap.delete(nid);
            } else if (pending.payload) {
              finalNoteMap.set(nid, pending.payload);
            }
          }
          await offlineDb.machineNotes.clear();
          const finalNotes = Array.from(finalNoteMap.values());
          if (finalNotes.length > 0) {
            await offlineDb.machineNotes.bulkPut(finalNotes);
          }
        }
        if (cloud.auditLogs) {
          // Authoritative cloud sync: keep all cloud logs + any unsynced/pending local logs
          const pendingLogsList = await offlineDb.pendingAuditLogs.toArray();
          const localLogs = await offlineDb.auditLogs.toArray();
          const mergedLogsMap = new Map<string, AuditLogEntry>();
          for (const cl of cloud.auditLogs) {
            mergedLogsMap.set(cl.id, cl);
          }
          for (const pl of pendingLogsList) {
            if (!mergedLogsMap.has(pl.id)) {
              mergedLogsMap.set(pl.id, pl.payload);
            }
          }
          for (const ll of localLogs) {
            if (ll.synced === false && !mergedLogsMap.has(ll.id)) {
              mergedLogsMap.set(ll.id, ll);
            }
          }
          await offlineDb.auditLogs.clear();
          const finalLogs = Array.from(mergedLogsMap.values());
          if (finalLogs.length > 0) {
            await offlineDb.auditLogs.bulkPut(finalLogs);
          }
        }
        if (cloud.electronicSignatures) {
          const pendingEsigsList = await offlineDb.pendingElectronicSignatures.toArray();
          const localEsigs = await offlineDb.electronicSignatures.toArray();
          const mergedEsigMap = new Map<string, ElectronicSignatureEntry>();
          for (const cs of cloud.electronicSignatures) {
            mergedEsigMap.set(cs.id, cs);
          }
          for (const ps of pendingEsigsList) {
            if (!mergedEsigMap.has(ps.id)) {
              mergedEsigMap.set(ps.id, ps.payload);
            }
          }
          for (const ls of localEsigs) {
            if (ls.synced === false && !mergedEsigMap.has(ls.id)) {
              mergedEsigMap.set(ls.id, ls);
            }
          }
          await offlineDb.electronicSignatures.clear();
          const finalEsigs = Array.from(mergedEsigMap.values());
          if (finalEsigs.length > 0) {
            await offlineDb.electronicSignatures.bulkPut(finalEsigs);
          }
        }
        if (cloud.machinePowerDowntimeLogs) {
          const localPowerLogs = await offlineDb.machinePowerDowntimeLogs.toArray();
          const mergedPowerMap = new Map<string, MachinePowerDowntimeLog>();
          for (const pl of cloud.machinePowerDowntimeLogs) {
            mergedPowerMap.set(pl.id, pl);
          }
          for (const lp of localPowerLogs) {
            if (lp.synced === false && !mergedPowerMap.has(lp.id)) {
              mergedPowerMap.set(lp.id, lp);
            }
          }
          await offlineDb.machinePowerDowntimeLogs.clear();
          const finalPowerLogs = Array.from(mergedPowerMap.values());
          if (finalPowerLogs.length > 0) {
            await offlineDb.machinePowerDowntimeLogs.bulkPut(finalPowerLogs);
          }
        }
        if (cloud.sqdcpLogs) {
          const pendingSqdcpList = await offlineDb.pendingSqdcpLogs.toArray();
          const pendingBySlot = new Map(pendingSqdcpList.map((p) => [p.id, p.payload]));
          const mergedSqdcpMap = new Map<string, SqdcpLog>();
          for (const sl of cloud.sqdcpLogs) {
            mergedSqdcpMap.set(sl.slotKey, sl);
          }
          for (const [slotKey, pendingPayload] of pendingBySlot.entries()) {
            mergedSqdcpMap.set(slotKey, pendingPayload);
          }
          await offlineDb.sqdcpLogs.clear();
          const finalSqdcp = Array.from(mergedSqdcpMap.values());
          if (finalSqdcp.length > 0) {
            await offlineDb.sqdcpLogs.bulkPut(finalSqdcp);
          }
        }
      }
    );

    if (cloud.profiles && cloud.profiles.length > 0) {
      cloudProfilesSyncedRef.current = true;
    }

    await refreshFromDb();
    syncService.markCloudSynced();
  }, [refreshFromDb]);

  useEffect(() => {
    syncService.startAutoSync();

    const unsubscribe = syncService.subscribe((snapshot) => {
      setSyncSnapshot(snapshot);
      // Refresh local UI state only when an active sync finishes (avoids redundant double DB reads)
      if (prevWasSyncingRef.current && !snapshot.isSyncing) {
        void refreshFromDb();
      }
      prevWasSyncingRef.current = snapshot.isSyncing;
    });

    const init = async () => {
      try {
        await ensureDatabaseSeeded();
        await refreshFromDb();
        await refreshFromCloud();
        initialPullDoneRef.current = true;
        await syncService.emitStatus();
      } catch (err) {
        safeLogger.warn('[Schivo 360 init fallback]', err);
      } finally {
        setIsReady(true);
      }
    };

    void init();

    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unsubscribe();
      syncService.stopAutoSync();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshFromDb, refreshFromCloud]);

  // Pull fresh cloud data when switching or re-logging accounts (skip duplicate pull right after initial boot)
  useEffect(() => {
    if (!user) {
      lastPulledUserEmpRef.current = null;
      return;
    }
    if (!isReady) return;
    if (lastPulledUserEmpRef.current === null && initialPullDoneRef.current) {
      lastPulledUserEmpRef.current = user.employeeNumber;
      initialPullDoneRef.current = false;
      return;
    }
    if (lastPulledUserEmpRef.current !== user.employeeNumber) {
      lastPulledUserEmpRef.current = user.employeeNumber;
      void refreshFromCloud();
    }
  }, [user, isReady, refreshFromCloud]);

  // Keep active user session metadata aligned with latest cloud profiles; auto-logout if removed/deactivated
  useEffect(() => {
    if (!user || profiles.length === 0) return;
    const latest = profiles.find((p) => p.employeeNumber === user.employeeNumber);
    if (!latest || latest.active === false || latest.isActive === false) {
      if (cloudProfilesSyncedRef.current) {
        logout();
      }
      return;
    }
    const { active: _act, ...safeUser } = latest;
    syncActiveUserProfile(safeUser);
  }, [profiles, user, syncActiveUserProfile, logout]);

  const toggleSimulatedOffline = () => {
    setSimulatedOffline((prev) => {
      const next = !prev;
      syncService.setSimulatedOffline(next);
      return next;
    });
  };

  const syncNow = async () => {
    await syncService.syncPendingQueue('manual');
    await refreshFromCloud();
  };

  const recordAuditRun: GembaContextValue['recordAuditRun'] = async (runInput) => {
    const runId = generateShortId('AUD');
    const nowLabel = formatNowTime();
    const nowIso = new Date().toISOString();

    const template = templates.find((t) => t.id === runInput.templateId);
    const tpmTemplate = tpmTemplates.find((t) => t.id === runInput.templateId);

    // ISO 9001 / ISO 13485 Historical Freezing: snapshot evaluated questions & document revision
    const frozenDocumentCode =
      runInput.documentCode ?? tpmTemplate?.documentCode ?? template?.documentCode ?? 'FOR-TPM-01';
    const frozenTemplateVersion =
      runInput.templateVersion ?? tpmTemplate?.version ?? template?.version ?? 1;
    const frozenSnapshot: AuditTemplateSnapshotItem[] =
      runInput.templateSnapshot && runInput.templateSnapshot.length > 0
        ? runInput.templateSnapshot
        : (template?.items ?? []).map((item, idx) => ({
            id: item.id,
            order: item.order ?? item.orderIndex ?? idx + 1,
            title: item.title,
            question: item.question,
            acceptanceCriteria: item.acceptanceCriteria ?? item.description ?? '',
            categoryTag: item.categoryTag,
            criticalSafety: Boolean(item.criticalSafety),
          }));

    const savedRun: AuditRun = {
      ...runInput,
      id: runId,
      department: runInput.department ?? activeDepartment ?? 'Maquinado',
      createdAtIso: nowIso,
      documentCode: frozenDocumentCode,
      templateVersion: frozenTemplateVersion,
      templateSnapshot: frozenSnapshot,
      isActive: true,
      synced: false,
    };

    const createdFindings: Finding[] = [];

    let hasCritical = false;
    let hasMedium = false;

    runInput.answers.forEach((ans, idx) => {
      if (ans.status === 'NO_CUMPLE') {
        const item = template?.items.find((i) => i.id === ans.itemId);
        const sev = ans.severity ?? 'Media';
        if (sev === 'Critica') hasCritical = true;
        if (sev === 'Media') hasMedium = true;

        createdFindings.push({
          id: generateShortId('HAL', String(idx)),
          auditRunId: runId,
          assetId: runInput.assetId,
          assetCode: runInput.assetCode,
          assetName: runInput.assetName,
          area: runInput.area,
          department: runInput.department ?? activeDepartment ?? 'Maquinado',
          category: runInput.category,
          itemTitle: item?.title ?? `Punto #${idx + 1}`,
          description:
            ans.comment?.trim() || 'Desviación detectada durante recorrido en planta.',
          severity: sev,
          status: 'Abierto',
          photoDataUrl: ans.photoDataUrl,
          reportedBy: user ? `${user.name} (#${user.employeeNumber})` : CURRENT_OPERATOR.name,
          createdAt: nowLabel,
          createdAtIso: nowIso,
          assignedTo: sev === 'Critica' ? 'Mantenimiento Urgente' : 'Pendiente asignar',
          stoppedMachine: sev === 'Critica',
          isActive: true,
          synced: false,
        });
      }
    });

    const firstCriticalFinding = createdFindings.find((f) => f.severity === 'Critica');
    let stoppedNewlyOnlineAsset: Asset | null = null;

    await offlineDb.transaction(
      'rw',
      [
        offlineDb.auditHistory,
        offlineDb.pendingAudits,
        offlineDb.tickets,
        offlineDb.pendingTickets,
        offlineDb.assets,
        offlineDb.pendingAssetLinks,
      ],
      async () => {
        const rev = makeQueueRevision();
        await offlineDb.auditHistory.put(savedRun);
        await offlineDb.pendingAudits.put({
          id: savedRun.id,
          assetId: savedRun.assetId,
          templateId: savedRun.templateId,
          createdAt: rev,
          payload: savedRun,
        });

        for (const ticket of createdFindings) {
          await offlineDb.tickets.put(ticket);
          await offlineDb.pendingTickets.put({
            id: ticket.id,
            assetId: ticket.assetId,
            severity: ticket.severity,
            createdAt: rev,
            payload: ticket,
          });
        }

        const existingAsset = await offlineDb.assets.get(runInput.assetId);
        if (existingAsset) {
          // Respect existing unresolved active tickets so a clean checklist never clears an active Red-Tag fault
          const assetTickets = await offlineDb.tickets
            .where('assetId')
            .equals(runInput.assetId)
            .toArray();
          const openTickets = assetTickets.filter(
            (t) =>
              t.isActive !== false &&
              t.status !== 'Resuelto' &&
              (t.status as string) !== 'Cerrado'
          );
          const hasAnyStoppingTicket =
            hasCritical ||
            openTickets.some((t) => Boolean(t.stoppedMachine) || t.severity === 'Critica');
          const hasAnyOpenNonCritical =
            hasMedium || runInput.noCumpleCount > 0 || openTickets.some((t) => !t.stoppedMachine && t.severity !== 'Critica');

          let nextStatus: AssetStatus = 'Operativa';
          if (hasAnyStoppingTicket) nextStatus = 'Con Falla';
          else if (hasAnyOpenNonCritical) nextStatus = 'Advertencia';

          const wasStopped = isAssetStopped(existingAsset);
          const willBeStopped = nextStatus === 'Con Falla';
          const faultDescription = willBeStopped
            ? existingAsset.activeFaultDescription?.trim() ||
              firstCriticalFinding?.description ||
              openTickets.find((t) => t.stoppedMachine || t.severity === 'Critica')?.description ||
              'Falla crítica detectada en checklist TPM'
            : undefined;
          const downtimeStartedAt = willBeStopped
            ? wasStopped && existingAsset.downtimeStartedAt
              ? existingAsset.downtimeStartedAt
              : nowIso
            : undefined;

          const updatedAssetForSync: Asset = {
            ...existingAsset,
            status: nextStatus,
            lastAuditAt: nowLabel,
            lastCompliance: runInput.score,
            operator: user ? `${user.name} (#${user.employeeNumber})` : existingAsset.operator,
            activeFaultDescription: faultDescription,
            downtimeStartedAt,
          };
          await offlineDb.assets.put(updatedAssetForSync);
          await offlineDb.pendingAssetLinks.put({
            id: updatedAssetForSync.id,
            createdAt: rev,
            payload: updatedAssetForSync,
          });
          if (willBeStopped && !wasStopped) {
            stoppedNewlyOnlineAsset = updatedAssetForSync;
          }
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      if (stoppedNewlyOnlineAsset && isSupabaseConfigured) {
        const syncedRes = await supabaseService.syncAsset(stoppedNewlyOnlineAsset, {
          useServerDowntimeNow: true,
        });
        if (syncedRes.ok && syncedRes.downtimeStartedAt) {
          const cur = await offlineDb.assets.get((stoppedNewlyOnlineAsset as Asset).id);
          if (cur) {
            await offlineDb.assets.put({
              ...cur,
              downtimeStartedAt: syncedRes.downtimeStartedAt,
            });
          }
          await offlineDb.pendingAssetLinks.delete((stoppedNewlyOnlineAsset as Asset).id);
        }
      }
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
      const updatedRun = (await offlineDb.auditHistory.get(savedRun.id)) ?? savedRun;
      return { savedRun: updatedRun, createdFindings };
    }

    return { savedRun, createdFindings };
  };

  const deleteAuditRun: GembaContextValue['deleteAuditRun'] = async (runId, reason) => {
    if (!isSuperAdmin) {
      return { ok: false, error: 'Solo el Admin Principal puede archivar auditorías del historial.' };
    }
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para archivar auditorías en la nube.',
      };
    }

    const existingRun = await offlineDb.auditHistory.get(runId);
    if (!existingRun) {
      return { ok: false, error: 'Auditoría no encontrada.' };
    }
    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Admin Principal';
    const deletionReason = reason?.trim() || 'Registro archivado por Admin Principal (Soft Delete)';
    const softDeletedRun: AuditRun = {
      ...existingRun,
      isActive: false,
      deletedAt: nowIso,
      deletedBy,
      deletionReason,
    };
    let updatedAsset: Asset | null = null;

    await offlineDb.transaction(
      'rw',
      [offlineDb.auditHistory, offlineDb.pendingAudits, offlineDb.assets],
      async () => {
        // Soft Delete — zero physical deletion
        await offlineDb.auditHistory.put(softDeletedRun);
        await offlineDb.pendingAudits.delete(runId);

        if (existingRun.assetId) {
          const remainingForAsset = (await offlineDb.auditHistory.toArray())
            .filter((r) => r.assetId === existingRun.assetId && r.isActive !== false)
            .sort((a, b) => getAuditRunSortTime(b) - getAuditRunSortTime(a));
          const asset = await offlineDb.assets.get(existingRun.assetId);
          if (asset) {
            const latest = remainingForAsset[0];
            updatedAsset = latest
              ? {
                  ...asset,
                  lastAuditAt: latest.completedAt,
                  lastCompliance: latest.score,
                }
              : {
                  ...asset,
                  lastAuditAt: 'Sin recorrido',
                  lastCompliance: 100,
                };
            await offlineDb.assets.put(updatedAsset);
          }
        }
      }
    );

    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.softDeleteAuditRunRemote(
        runId,
        deletedBy,
        deletionReason,
        nowIso
      );
      if (!res.ok) {
        await refreshFromCloud();
        return { ok: false, error: res.error };
      }
      if (updatedAsset) {
        await supabaseService.syncAsset(updatedAsset);
      }
    }

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'machine',
      entityId: runId,
      department: existingRun.department ?? 'Maquinado',
      oldValue: {
        auditRunId: existingRun.id,
        assetCode: existingRun.assetCode,
        assetName: existingRun.assetName,
        score: existingRun.score,
        isActive: true,
      },
      newValue: {
        auditRunId: existingRun.id,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
      },
      reason: deletionReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  const clearAuditHistory: GembaContextValue['clearAuditHistory'] = async (department, reason) => {
    if (!isSuperAdmin) {
      return { ok: false, error: 'Solo el Admin Principal puede archivar el historial de auditorías.' };
    }
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para archivar el historial en la nube.',
      };
    }

    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Admin Principal';
    const deletionReason =
      reason?.trim() ||
      (department
        ? `Archivo masivo del historial del departamento ${department} (Soft Delete)`
        : 'Archivo masivo del historial global (Soft Delete)');

    const resetAssets: Asset[] = [];
    let archivedCount = 0;

    await offlineDb.transaction(
      'rw',
      [offlineDb.auditHistory, offlineDb.pendingAudits, offlineDb.assets],
      async () => {
        const allRuns = await offlineDb.auditHistory.toArray();
        const runsToArchive = allRuns.filter(
          (r) => r.isActive !== false && (!department || (r.department ?? 'Maquinado') === department)
        );
        archivedCount = runsToArchive.length;
        for (const r of runsToArchive) {
          await offlineDb.auditHistory.put({
            ...r,
            isActive: false,
            deletedAt: nowIso,
            deletedBy,
            deletionReason,
          });
          await offlineDb.pendingAudits.delete(r.id);
        }

        const allAssets = await offlineDb.assets.toArray();
        const targetAssets = allAssets.filter(
          (a) => a.isActive !== false && (!department || (a.department ?? 'Maquinado') === department)
        );
        for (const a of targetAssets) {
          const updated: Asset = {
            ...a,
            lastAuditAt: 'Sin recorrido',
            lastCompliance: 100,
          };
          await offlineDb.assets.put(updated);
          resetAssets.push(updated);
        }
      }
    );

    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.softClearAllAuditRunsRemote(
        deletedBy,
        deletionReason,
        nowIso,
        department
      );
      if (!res.ok) {
        await refreshFromCloud();
        return { ok: false, error: res.error };
      }
      await Promise.all(resetAssets.map((a) => supabaseService.syncAsset(a)));
    }

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'machine',
      entityId: department ? `HISTORIAL-${department}` : 'HISTORIAL-GLOBAL',
      department: department ?? 'Maquinado',
      oldValue: { activeAuditRuns: archivedCount, scope: department ?? 'Global' },
      newValue: { activeAuditRuns: 0, archivedCount, deletedAt: nowIso, deletedBy },
      reason: deletionReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  const createQuickTicket: GembaContextValue['createQuickTicket'] = async (payload) => {
    const validated = ticketInputSchema.safeParse({
      assetId: payload.assetId,
      category: payload.category,
      itemTitle: payload.itemTitle || 'Falla reportada en piso',
      description: payload.description,
      severity: payload.severity,
      stopMachine: payload.stopMachine,
    });
    if (!validated.success) return null;

    const asset = await offlineDb.assets.get(validated.data.assetId);
    if (!asset) return null;

    const nowLabel = formatNowTime();
    const nowIso = new Date().toISOString();
    const shouldStopMachine = validated.data.stopMachine ?? validated.data.severity === 'Critica';
    const cleanDescription = validated.data.description;
    const cleanTitle = validated.data.itemTitle;

    const ticket: Finding = {
      id: generateShortId('HAL'),
      assetId: asset.id,
      assetCode: asset.code,
      assetName: asset.name,
      area: asset.area,
      department: asset.department ?? activeDepartment ?? 'Maquinado',
      category: payload.category,
      itemTitle: cleanTitle,
      description: cleanDescription,
      severity: payload.severity,
      status: 'Abierto',
      photoDataUrl: payload.photoDataUrl,
      reportedBy: user ? `${user.name} (#${user.employeeNumber})` : CURRENT_OPERATOR.name,
      createdAt: nowLabel,
      createdAtIso: nowIso,
      assignedTo:
        shouldStopMachine || payload.severity === 'Critica'
          ? 'Mantenimiento Urgente'
          : 'Equipo de Soporte',
      stoppedMachine: shouldStopMachine,
      isActive: true,
      synced: false,
    };

    const wasStopped = isAssetStopped(asset);
    let updatedAsset: Asset | null = null;
    const rev = makeQueueRevision();

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets, offlineDb.pendingAssetLinks],
      async () => {
        await offlineDb.tickets.put(ticket);
        await offlineDb.pendingTickets.put({
          id: ticket.id,
          assetId: ticket.assetId,
          severity: ticket.severity,
          createdAt: rev,
          payload: ticket,
        });

        if (shouldStopMachine) {
          updatedAsset = {
            ...asset,
            status: 'Con Falla',
            activeFaultDescription: cleanDescription || cleanTitle,
            downtimeStartedAt: wasStopped && asset.downtimeStartedAt ? asset.downtimeStartedAt : nowIso,
          };
          await offlineDb.assets.put(updatedAsset);
          await offlineDb.pendingAssetLinks.put({
            id: updatedAsset.id,
            createdAt: rev,
            payload: updatedAsset,
          });
        } else if (asset.status === 'Operativa') {
          updatedAsset = { ...asset, status: 'Advertencia' };
          await offlineDb.assets.put(updatedAsset);
          await offlineDb.pendingAssetLinks.put({
            id: updatedAsset.id,
            createdAt: rev,
            payload: updatedAsset,
          });
        }
      }
    );

    await appendAuditLog({
      actionType: 'CREATE',
      entityType: 'ticket',
      entityId: ticket.id,
      department: ticket.department ?? 'Maquinado',
      oldValue: null,
      newValue: {
        assetCode: ticket.assetCode,
        assetName: ticket.assetName,
        itemTitle: ticket.itemTitle,
        description: ticket.description,
        severity: ticket.severity,
        status: ticket.status,
        stoppedMachine: shouldStopMachine,
      },
      reason: shouldStopMachine
        ? `Hallazgo registrado con máquina detenida (${ticket.severity}): ${ticket.itemTitle}`
        : `Hallazgo registrado (${ticket.severity}): ${ticket.itemTitle}`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      if (updatedAsset && shouldStopMachine && !wasStopped && isSupabaseConfigured) {
        // Stamp exact Supabase server `now()` on downtime_started_at via DB trigger
        const syncedRes = await supabaseService.syncAsset(updatedAsset, {
          useServerDowntimeNow: true,
        });
        if (syncedRes.ok && syncedRes.downtimeStartedAt) {
          const cur = await offlineDb.assets.get((updatedAsset as Asset).id);
          if (cur) {
            await offlineDb.assets.put({
              ...cur,
              downtimeStartedAt: syncedRes.downtimeStartedAt,
            });
          }
          await offlineDb.pendingAssetLinks.delete((updatedAsset as Asset).id);
        }
      }
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return ticket;
  };

  const updateFindingStatus: GembaContextValue['updateFindingStatus'] = async (
    findingId,
    status,
    assignedTo,
    reason
  ) => {
    const existing = await offlineDb.tickets.get(findingId);
    if (!existing) return;

    let responseMinutes = existing.responseMinutes;
    if (status === 'En Proceso' && responseMinutes === undefined && existing.createdAtIso) {
      const startMs = Date.parse(existing.createdAtIso);
      if (!Number.isNaN(startMs)) {
        responseMinutes = Math.max(1, Math.round((Date.now() - startMs) / 60000));
      }
    }

    const updated: Finding = {
      ...existing,
      status,
      assignedTo: assignedTo ?? existing.assignedTo,
      responseMinutes,
      synced: false,
    };

    await offlineDb.transaction('rw', [offlineDb.tickets, offlineDb.pendingTickets], async () => {
      await offlineDb.tickets.put(updated);
      await offlineDb.pendingTickets.put({
        id: updated.id,
        assetId: updated.assetId,
        severity: updated.severity,
        createdAt: makeQueueRevision(),
        payload: updated,
      });
    });

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'ticket',
      entityId: updated.id,
      department: updated.department ?? 'Maquinado',
      oldValue: {
        status: existing.status,
        assignedTo: existing.assignedTo,
      },
      newValue: {
        status: updated.status,
        assignedTo: updated.assignedTo,
      },
      reason: reason?.trim() || `Cambio de estado de ticket a ${status}`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
  };

  const resolveFinding: GembaContextValue['resolveFinding'] = async (findingId, payload, reason) => {
    const validatedResolve = resolveTicketSchema.safeParse({
      rootCause: payload.rootCause,
      signaturePassword: payload.signaturePassword,
    });
    if (!validatedResolve.success) {
      return {
        ok: false,
        error: formatZodError(validatedResolve.error),
        assetRestoredToOperational: false,
      };
    }

    const existing = await offlineDb.tickets.get(findingId);
    if (!existing) {
      return { ok: false, error: 'Hallazgo no encontrado.', assetRestoredToOperational: false };
    }

    const assetBefore = await offlineDb.assets.get(existing.assetId);
    const assetTicketsPre = await offlineDb.tickets
      .where('assetId')
      .equals(existing.assetId)
      .toArray();
    const otherOpenPre = assetTicketsPre.filter(
      (t) =>
        t.isActive !== false &&
        t.id !== existing.id &&
        t.status !== 'Resuelto' &&
        (t.status as string) !== 'Cerrado'
    );
    const otherStoppingTickets = otherOpenPre.filter(
      (t) => Boolean(t.stoppedMachine) || t.severity === 'Critica'
    );
    const thisTicketStoppedMachine =
      Boolean(existing.stoppedMachine) || existing.severity === 'Critica';
    const willReleaseStoppedMachine =
      Boolean(assetBefore && isAssetMechanicalFault(assetBefore)) &&
      (thisTicketStoppedMachine || otherStoppingTickets.length === 0) &&
      otherStoppingTickets.length === 0;

    // 21 CFR Part 11 Electronic Signature verification when reactivating a stopped machine
    let esigEntry: ElectronicSignatureEntry | null = null;
    if (willReleaseStoppedMachine) {
      if (!user) {
        return {
          ok: false,
          error: 'Debes iniciar sesión para firmar electrónicamente el alta de máquina.',
          assetRestoredToOperational: false,
        };
      }
      if (!payload.signaturePassword || payload.signaturePassword.trim().length < 4) {
        return {
          ok: false,
          error:
            'Ingresa tu contraseña para completar la firma electrónica y regresar la máquina a estado Operativa.',
          assetRestoredToOperational: false,
        };
      }
      const sigCheck = await supabaseService.verifyElectronicSignature(
        user.employeeNumber,
        payload.signaturePassword,
        user.sessionToken
      );
      if (!sigCheck.ok) {
        return {
          ok: false,
          error: sigCheck.error ?? 'Contraseña incorrecta. Firma electrónica rechazada.',
          assetRestoredToOperational: false,
        };
      }
      const sigNowIso = sigCheck.verifiedAt ?? new Date().toISOString();
      const signatureId = generateShortId('SIG');
      const integrityHash = await computeOfflineVerifier(
        `${signatureId}:${user.employeeNumber}:${existing.id}`,
        `${existing.assetCode}:${payload.rootCause.trim()}:${sigNowIso}`
      );
      esigEntry = {
        id: signatureId,
        signedAt: sigNowIso,
        signerEmployeeNumber: user.employeeNumber,
        signerName: user.name,
        signerRole: user.role,
        department: existing.department ?? user.department ?? 'Maquinado',
        meaning: `Cierre de Hallazgo ${existing.id} y Alta Operativa de máquina ${existing.assetCode} (${existing.assetName})`,
        entityType: 'ticket',
        entityId: existing.id,
        verificationMethod: sigCheck.method,
        recordHash: integrityHash,
        synced: false,
      };
    }

    const nowLabel = formatNowTime();
    const resolvedAtIso = new Date().toISOString();
    let responseMinutes = existing.responseMinutes;
    if (existing.createdAtIso) {
      const startMs = Date.parse(existing.createdAtIso);
      if (!Number.isNaN(startMs)) {
        const totalMins = Math.max(1, Math.round((Date.now() - startMs) / 60000));
        if (responseMinutes === undefined) {
          responseMinutes = totalMins;
        }
      }
    }

    const resolvedTicket: Finding = {
      ...existing,
      status: 'Resuelto',
      rootCause: payload.rootCause.trim(),
      afterPhotoDataUrl: payload.afterPhotoDataUrl,
      resolvedAt: nowLabel,
      resolvedAtIso,
      resolvedBy:
        payload.resolvedBy ??
        (user ? `${user.name} (#${user.employeeNumber})` : 'Mantenimiento'),
      assignedTo:
        existing.assignedTo && existing.assignedTo !== 'Pendiente asignar'
          ? existing.assignedTo
          : 'Mantenimiento',
      responseMinutes,
      synced: false,
    };

    let assetRestoredToOperational = false;
    let updatedAssetStatus: AssetStatus | null = null;
    const rev = makeQueueRevision();

    await offlineDb.transaction(
      'rw',
      [
        offlineDb.tickets,
        offlineDb.pendingTickets,
        offlineDb.assets,
        offlineDb.pendingAssetLinks,
        offlineDb.electronicSignatures,
        offlineDb.pendingElectronicSignatures,
      ],
      async () => {
        await offlineDb.tickets.put(resolvedTicket);
        await offlineDb.pendingTickets.put({
          id: resolvedTicket.id,
          assetId: resolvedTicket.assetId,
          severity: resolvedTicket.severity,
          createdAt: rev,
          payload: resolvedTicket,
        });

        if (esigEntry) {
          await offlineDb.electronicSignatures.put(esigEntry);
          await offlineDb.pendingElectronicSignatures.put({
            id: esigEntry.id,
            createdAt: rev,
            payload: esigEntry,
          });
        }

        const assetTickets = await offlineDb.tickets
          .where('assetId')
          .equals(resolvedTicket.assetId)
          .toArray();

        const otherOpenTickets = assetTickets.filter(
          (t) =>
            t.isActive !== false &&
            t.id !== resolvedTicket.id &&
            t.status !== 'Resuelto' &&
            (t.status as string) !== 'Cerrado'
        );
        const remainingStoppingTickets = otherOpenTickets.filter(
          (t) => Boolean(t.stoppedMachine) || t.severity === 'Critica'
        );
        const hasOtherOpenNonStopping = otherOpenTickets.some(
          (t) => !t.stoppedMachine && t.severity !== 'Critica'
        );

        const asset = await offlineDb.assets.get(resolvedTicket.assetId);
        if (asset && !isAssetPlantStopped(asset) && !isAssetInWarmup(asset)) {
          if (remainingStoppingTickets.length > 0) {
            // Another stopping fault is still open: keep machine stopped and point description to remaining fault
            const nextFaultDesc =
              remainingStoppingTickets[0].description || remainingStoppingTickets[0].itemTitle;
            if (asset.activeFaultDescription !== nextFaultDesc) {
              const patchedStopped: Asset = {
                ...asset,
                status: 'Con Falla',
                activeFaultDescription: nextFaultDesc,
              };
              await offlineDb.assets.put(patchedStopped);
              await offlineDb.pendingAssetLinks.put({
                id: patchedStopped.id,
                createdAt: rev,
                payload: patchedStopped,
              });
            }
          } else if (
            !isAssetStopped(asset) ||
            thisTicketStoppedMachine ||
            willReleaseStoppedMachine
          ) {
            const nextStatus: AssetStatus = hasOtherOpenNonStopping ? 'Advertencia' : 'Operativa';
            if (
              asset.status !== nextStatus ||
              asset.downtimeStartedAt ||
              asset.activeFaultDescription
            ) {
              const restoredAsset: Asset = {
                ...asset,
                status: nextStatus,
                activeFaultDescription: undefined,
                downtimeStartedAt: undefined,
              };
              await offlineDb.assets.put(restoredAsset);
              await offlineDb.pendingAssetLinks.put({
                id: restoredAsset.id,
                createdAt: rev,
                payload: restoredAsset,
              });
              assetRestoredToOperational = nextStatus === 'Operativa';
              updatedAssetStatus = nextStatus;
            }
          }
        }
      }
    );

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'ticket',
      entityId: resolvedTicket.id,
      department: resolvedTicket.department ?? 'Maquinado',
      oldValue: {
        assetCode: existing.assetCode,
        assetName: existing.assetName,
        status: existing.status,
        rootCause: existing.rootCause ?? null,
      },
      newValue: {
        assetCode: resolvedTicket.assetCode,
        assetName: resolvedTicket.assetName,
        status: resolvedTicket.status,
        rootCause: resolvedTicket.rootCause,
        resolvedBy: resolvedTicket.resolvedBy,
        ...(esigEntry ? { electronicSignatureId: esigEntry.id } : {}),
      },
      reason:
        reason?.trim() ||
        (esigEntry
          ? `Hallazgo resuelto con firma electrónica (${esigEntry.id}). Causa raíz: ${resolvedTicket.rootCause}`
          : `Hallazgo resuelto. Causa raíz: ${resolvedTicket.rootCause}`),
    });

    if (assetBefore && updatedAssetStatus && assetBefore.status !== updatedAssetStatus) {
      await appendAuditLog({
        actionType: 'STATUS_CHANGE',
        entityType: 'machine',
        entityId: assetBefore.id,
        department: assetBefore.department ?? 'Maquinado',
        oldValue: {
          code: assetBefore.code,
          name: assetBefore.name,
          status: assetBefore.status,
          activeFaultDescription: assetBefore.activeFaultDescription ?? null,
        },
        newValue: {
          code: assetBefore.code,
          name: assetBefore.name,
          status: updatedAssetStatus,
          activeFaultDescription: null,
        },
        reason: esigEntry
          ? `Alta operativa tras cierre firmado (${esigEntry.id}) del hallazgo ${resolvedTicket.id}`
          : `Actualización de estado tras cierre del hallazgo ${resolvedTicket.id}`,
      });
    }

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return {
      ok: true,
      assetRestoredToOperational,
      signatureId: esigEntry?.id,
    };
  };

  const cancelFinding: GembaContextValue['cancelFinding'] = async (findingId, reason) => {
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      return { ok: false, error: 'Debes indicar el motivo de cancelación (mín. 5 caracteres).' };
    }
    const existing = await offlineDb.tickets.get(findingId);
    if (!existing) {
      return { ok: false, error: 'Ticket no encontrado.' };
    }

    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor';
    const cancelledTicket: Finding = {
      ...existing,
      isActive: false,
      deletedAt: nowIso,
      deletedBy,
      deletionReason: cleanReason,
      synced: false,
    };

    const rev = makeQueueRevision();

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets, offlineDb.pendingAssetLinks],
      async () => {
        // Soft Delete — zero physical delete
        await offlineDb.tickets.put(cancelledTicket);
        await offlineDb.pendingTickets.put({
          id: cancelledTicket.id,
          assetId: cancelledTicket.assetId,
          severity: cancelledTicket.severity,
          createdAt: rev,
          payload: cancelledTicket,
        });

        const assetTickets = await offlineDb.tickets
          .where('assetId')
          .equals(cancelledTicket.assetId)
          .toArray();
        const otherOpenTickets = assetTickets.filter(
          (t) =>
            t.isActive !== false &&
            t.id !== cancelledTicket.id &&
            t.status !== 'Resuelto' &&
            (t.status as string) !== 'Cerrado'
        );
        const hasOtherStopping = otherOpenTickets.some(
          (t) => Boolean(t.stoppedMachine) || t.severity === 'Critica'
        );
        const hasOtherOpenNonStopping = otherOpenTickets.some(
          (t) => !t.stoppedMachine && t.severity !== 'Critica'
        );
        const cancelledWasStopping =
          Boolean(cancelledTicket.stoppedMachine) || cancelledTicket.severity === 'Critica';

        const asset = await offlineDb.assets.get(cancelledTicket.assetId);
        if (
          asset &&
          !hasOtherStopping &&
          (!isAssetStopped(asset) || cancelledWasStopping)
        ) {
          const nextStatus: AssetStatus = hasOtherOpenNonStopping ? 'Advertencia' : 'Operativa';
          if (
            asset.status !== nextStatus ||
            asset.downtimeStartedAt ||
            asset.activeFaultDescription
          ) {
            const restored: Asset = {
              ...asset,
              status: nextStatus,
              activeFaultDescription: undefined,
              downtimeStartedAt: undefined,
            };
            await offlineDb.assets.put(restored);
            await offlineDb.pendingAssetLinks.put({
              id: restored.id,
              createdAt: rev,
              payload: restored,
            });
          }
        }
      }
    );

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'ticket',
      entityId: cancelledTicket.id,
      department: cancelledTicket.department ?? 'Maquinado',
      oldValue: {
        id: existing.id,
        assetCode: existing.assetCode,
        itemTitle: existing.itemTitle,
        status: existing.status,
        isActive: true,
      },
      newValue: {
        id: cancelledTicket.id,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
      },
      reason: cleanReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return { ok: true };
  };

  // =========================================================================
  // INCIDENCIAS GENERALES DE PLANTA (Offline Dexie + Supabase Sync)
  // =========================================================================

  const createPlantIncident: GembaContextValue['createPlantIncident'] = async (payload) => {
    if (!canUserReportPlantIncidents(user) || !user) {
      return {
        ok: false,
        error:
          'Solo los Líderes (Supervisores) y Administradores pueden reportar incidencias generales de planta.',
      };
    }

    const meta = PLANT_INCIDENT_CATEGORIES[payload.type];
    let severity = meta.defaultSeverity;
    let operationalImpact = meta.operationalImpact;
    let title = meta.label;
    let chemicalStatus: ChemicalStockStatus | undefined;
    let chemicalName: string | undefined;

    if (payload.type === 'falta_quimico') {
      if (!payload.chemicalStatus) {
        return {
          ok: false,
          error: 'Selecciona el estado del químico (Por terminarse o Agotado).',
        };
      }
      const trimmedChem = payload.chemicalName?.trim() ?? '';
      if (!trimmedChem) {
        return {
          ok: false,
          error: 'Indica qué químico específico hace falta.',
        };
      }
      chemicalStatus = payload.chemicalStatus;
      chemicalName = trimmedChem;
      severity = chemicalStatus === 'agotado' ? 'Critica' : 'Preventiva';
      operationalImpact = getChemicalIncidentImpact(chemicalStatus);
      title =
        chemicalStatus === 'agotado'
          ? `Químico Agotado: ${trimmedChem}`
          : `Químico Por Terminarse: ${trimmedChem}`;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const nowLabel = formatNowTime();
    const autoShift = getCurrentShiftBounds(now).shift;

    const incident: PlantIncident = {
      id: generateShortId('INC'),
      type: payload.type,
      title,
      operationalImpact,
      severity,
      status: 'Activo',
      chemicalStatus,
      chemicalName,
      department:
        user.role === 'super_admin'
          ? user.activeDepartment ?? user.department
          : user.department,
      shift: autoShift,
      reportedBy: `${user.name} (#${user.employeeNumber})`,
      reportedByEmployeeNumber: user.employeeNumber,
      notes: payload.notes?.trim() || undefined,
      photoDataUrl: payload.photoDataUrl,
      createdAt: nowLabel,
      createdAtIso: nowIso,
      startedAtIso: nowIso,
      isActive: true,
      synced: false,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.plantIncidents, offlineDb.pendingPlantIncidents],
      async () => {
        await offlineDb.plantIncidents.put(incident);
        await offlineDb.pendingPlantIncidents.put({
          id: incident.id,
          type: incident.type,
          severity: incident.severity,
          createdAt: makeQueueRevision(),
          payload: incident,
        });
      }
    );

    await appendAuditLog({
      actionType: 'CREATE',
      entityType: 'plant_incident',
      entityId: incident.id,
      department: incident.department,
      oldValue: null,
      newValue: {
        id: incident.id,
        type: incident.type,
        title: incident.title,
        severity: incident.severity,
        status: incident.status,
      },
      reason: payload.notes?.trim() || `Incidencia general de planta reportada: ${incident.title}`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    let affectedMachinesCount: number | undefined;
    let protectedFaultMachinesCount: number | undefined;

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
    }

    // Automatic mass shutdown flow when declaring Power Outage / Bajón de Luz (`apagon_luz`)
    if (payload.type === 'apagon_luz') {
      let handledByServerRpc = false;
      if (isSupabaseConfigured && syncService.isEffectivelyOnline()) {
        // Guarantee the incident row exists in Supabase BEFORE invoking the server RPC
        // (avoids race condition if syncService.isSyncing was already busy with a background drain).
        const directSync = await supabaseService.syncPlantIncident(incident);
        if (directSync.result.ok) {
          await offlineDb.transaction(
            'rw',
            [offlineDb.plantIncidents, offlineDb.pendingPlantIncidents],
            async () => {
              await offlineDb.plantIncidents.put({ ...directSync.incident, synced: true });
              await offlineDb.pendingPlantIncidents.delete(incident.id);
            }
          );
        }

        const shutdownRes = await supabaseService.activatePowerOutageShutdown(
          incident.id,
          user.sessionToken
        );
        if (shutdownRes.ok) {
          handledByServerRpc = true;
          affectedMachinesCount = shutdownRes.affectedCount ?? 0;
          protectedFaultMachinesCount = shutdownRes.protectedCount ?? 0;
          await refreshFromCloud();
        } else if (shutdownRes.rpcAvailable) {
          return {
            ok: false,
            error:
              shutdownRes.error ??
              'La incidencia se registró, pero no se pudo ejecutar el paro masivo en servidor.',
            incident,
          };
        }
      }

      // Offline / local fallback execution (mirrors exact server protection rule)
      if (!handledByServerRpc) {
        const allDbAssets = await offlineDb.assets.toArray();
        const machiningAssets = allDbAssets.filter(
          (a) => a.isActive !== false && (a.department ?? 'Maquinado') === 'Maquinado'
        );
        const affectedNames: string[] = [];
        const protectedNames: string[] = [];
        const rev = makeQueueRevision();

        await offlineDb.transaction(
          'rw',
          [
            offlineDb.assets,
            offlineDb.pendingAssetLinks,
            offlineDb.machinePowerDowntimeLogs,
          ],
          async () => {
            for (const machine of machiningAssets) {
              if (isAssetMechanicalFault(machine)) {
                protectedNames.push(machine.name);
                continue;
              }
              const updatedMachine: Asset = {
                ...machine,
                status: 'Detenida por Planta',
                activePlantIncidentId: incident.id,
                downtimeStartedAt: nowIso,
                warmupRequirement: 'none',
                warmupStartedAt: undefined,
                activeFaultDescription: 'Detenida por falla eléctrica / bajón de luz en planta',
              };
              await offlineDb.assets.put(updatedMachine);
              await offlineDb.pendingAssetLinks.put({
                id: updatedMachine.id,
                createdAt: rev,
                payload: updatedMachine,
              });
              await offlineDb.machinePowerDowntimeLogs.put({
                id: generateShortId('PWR'),
                plantIncidentId: incident.id,
                machineId: machine.id,
                department: machine.department ?? 'Maquinado',
                outageStartedAt: nowIso,
                warmupRequirement: 'none',
                warmupStatus: 'not_required',
                outageMinutes: 0,
                warmupMinutes: 0,
                totalDowntimeMinutes: 0,
                createdAt: nowIso,
                updatedAt: nowIso,
                synced: false,
              });
              affectedNames.push(machine.name);
            }
          }
        );

        affectedMachinesCount = affectedNames.length;
        protectedFaultMachinesCount = protectedNames.length;

        await appendAuditLog({
          actionType: 'STATUS_CHANGE',
          entityType: 'plant_incident',
          entityId: incident.id,
          department: incident.department,
          oldValue: { status: 'Operativa', affectedMachinesCount: 0 },
          newValue: {
            title: incident.title,
            status: 'Detenida por Planta',
            affectedMachinesCount: affectedNames.length,
            affectedMachines: affectedNames,
            protectedFaultMachinesCount: protectedNames.length,
            protectedFaultMachines: protectedNames,
          },
          reason:
            `Paro masivo automático por falla eléctrica / bajón de luz: ${affectedNames.length} máquina(s) CNC detenida(s)` +
            (protectedNames.length > 0
              ? ` · ${protectedNames.length} equipo(s) con Tarjeta Roja mecánica protegidos sin cambios (${protectedNames.join(', ')})`
              : ''),
        });
      }
    }

    await refreshFromDb();
    const latest = (await offlineDb.plantIncidents.get(incident.id)) ?? incident;
    return {
      ok: true,
      incident: latest,
      affectedMachinesCount,
      protectedFaultMachinesCount,
    };
  };

  const updatePlantIncidentStatus: GembaContextValue['updatePlantIncidentStatus'] = async (
    incidentId,
    status,
    reason
  ) => {
    if (!canUserViewPlantIncidents(user) || !user) {
      return { ok: false, error: 'Sin permisos para actualizar incidencias de planta.' };
    }

    const existing = await offlineDb.plantIncidents.get(incidentId);
    if (!existing) {
      return { ok: false, error: 'Incidencia no encontrada.' };
    }

    const nowLabel = formatNowTime();
    const nowIso = new Date().toISOString();
    const actor = `${user.name} (#${user.employeeNumber})`;

    const updated: PlantIncident = {
      ...existing,
      status,
      attendedAt: status === 'En Atención' ? existing.attendedAt ?? nowLabel : existing.attendedAt,
      attendedAtIso:
        status === 'En Atención' ? existing.attendedAtIso ?? nowIso : existing.attendedAtIso,
      attendedBy: status === 'En Atención' ? existing.attendedBy ?? actor : existing.attendedBy,
      synced: false,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.plantIncidents, offlineDb.pendingPlantIncidents],
      async () => {
        await offlineDb.plantIncidents.put(updated);
        await offlineDb.pendingPlantIncidents.put({
          id: updated.id,
          type: updated.type,
          severity: updated.severity,
          createdAt: makeQueueRevision(),
          payload: updated,
        });
      }
    );

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'plant_incident',
      entityId: updated.id,
      department: updated.department,
      oldValue: { status: existing.status, attendedBy: existing.attendedBy ?? null },
      newValue: { status: updated.status, attendedBy: updated.attendedBy ?? null },
      reason: reason?.trim() || `Cambio de estado de incidencia de planta a ${status}`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return { ok: true };
  };

  const resolvePlantIncident: GembaContextValue['resolvePlantIncident'] = async (
    incidentId,
    payload
  ) => {
    if (!canUserViewPlantIncidents(user) || !user) {
      return { ok: false, error: 'Sin permisos para cerrar incidencias de planta.' };
    }

    const existing = await offlineDb.plantIncidents.get(incidentId);
    if (!existing) {
      return { ok: false, error: 'Incidencia no encontrada.' };
    }

    // Power outage (`apagon_luz`): Strictly requires 21 CFR Part 11 Electronic Signature + duration Warm-Up rules
    if (existing.type === 'apagon_luz') {
      const cleanPassword = payload?.signaturePassword?.trim() ?? '';
      if (cleanPassword.length < 4) {
        return {
          ok: false,
          error:
            'Ingresa tu contraseña personal para completar la Firma Electrónica y cerrar la falla eléctrica.',
        };
      }

      if (isSupabaseConfigured) {
        if (!syncService.isEffectivelyOnline()) {
          return {
            ok: false,
            error:
              'Se requiere conexión al servidor para validar la duración oficial, la Firma Electrónica y liberar equipos de la falla eléctrica.',
          };
        }

        const rpcRes = await supabaseService.resolvePowerOutageIncident({
          incidentId,
          password: cleanPassword,
          resolutionNotes: payload?.resolutionNotes,
          warmupDecisions: payload?.warmupDecisions,
          sessionToken: user.sessionToken,
        });

        if (rpcRes.ok) {
          await refreshFromCloud();
          const refreshed = (await offlineDb.plantIncidents.get(incidentId)) ?? {
            ...existing,
            status: 'Resuelto' as const,
            resolvedAtIso: rpcRes.resolvedAt ?? new Date().toISOString(),
            durationSeconds: rpcRes.durationSeconds,
            durationMinutes: rpcRes.outageMinutes,
            synced: true,
          };
          return {
            ok: true,
            incident: refreshed,
            decisionSummary: rpcRes.decisionSummary,
            operationalCount: rpcRes.operationalCount,
            warmupCount: rpcRes.warmupCount,
            signatureId: rpcRes.signatureId,
          };
        }

        if (rpcRes.rpcAvailable) {
          return {
            ok: false,
            error: rpcRes.error ?? 'No se pudo cerrar la falla eléctrica en servidor.',
          };
        }
      }

      // Purely local fallback (only when Supabase is NOT configured or RPC migration not yet applied)
      const now = new Date();
      const resolvedAtIso = now.toISOString();
      const resolvedAtLabel = formatNowTime();
      const startedMs = Date.parse(existing.startedAtIso ?? existing.createdAtIso);
      const durationSeconds = !Number.isNaN(startedMs)
        ? Math.max(0, Math.round((now.getTime() - startedMs) / 1000))
        : 0;
      const exactMinutes = durationSeconds / 60;
      const outageMinutes = Math.max(0, Math.round(exactMinutes));

      const affectedAssets = (await offlineDb.assets.toArray()).filter(
        (a) =>
          a.isActive !== false &&
          a.status === 'Detenida por Planta' &&
          a.activePlantIncidentId === existing.id
      );

      const defaultChoice = payload?.warmupDecisions?.default;
      const overrides = payload?.warmupDecisions?.overrides ?? {};
      if (exactMinutes >= 40 && exactMinutes <= 60) {
        const missingDecision = affectedAssets.some((a) => {
          const choice = overrides[a.id] ?? defaultChoice;
          return choice !== 'operate' && choice !== 'warmup';
        });
        if (missingDecision) {
          return {
            ok: false,
            error:
              'Duración entre 40 y 60 minutos: debes elegir si las máquinas pasan a Operación directa o a Warm-Up antes de firmar.',
          };
        }
      }

      let operationalCount = 0;
      let warmupCount = 0;
      const rev = makeQueueRevision();

      await offlineDb.transaction(
        'rw',
        [
          offlineDb.plantIncidents,
          offlineDb.pendingPlantIncidents,
          offlineDb.assets,
          offlineDb.pendingAssetLinks,
          offlineDb.machinePowerDowntimeLogs,
          offlineDb.electronicSignatures,
          offlineDb.pendingElectronicSignatures,
        ],
        async () => {
          for (const asset of affectedAssets) {
            const existingLog = (
              await offlineDb.machinePowerDowntimeLogs
                .where('plantIncidentId')
                .equals(existing.id)
                .toArray()
            ).find((l) => l.machineId === asset.id);

            let nextStatus: AssetStatus = 'Operativa';
            let nextWarmupReq: WarmupRequirement = 'none';
            let nextWarmupStatus: MachinePowerDowntimeLog['warmupStatus'] = 'not_required';
            let nextFaultDesc: string | undefined;

            if (exactMinutes < 40) {
              nextStatus = 'Operativa';
              nextWarmupReq = 'none';
              nextWarmupStatus = 'not_required';
              operationalCount += 1;
            } else if (exactMinutes <= 60) {
              const choice = overrides[asset.id] ?? defaultChoice ?? 'warmup';
              if (choice === 'operate') {
                nextStatus = 'Operativa';
                nextWarmupReq = 'none';
                nextWarmupStatus = 'bypassed_by_supervisor';
                operationalCount += 1;
              } else {
                nextStatus = 'En Warm-Up';
                nextWarmupReq = 'supervisor_requested';
                nextWarmupStatus = 'pending';
                nextFaultDesc =
                  'Warm-Up solicitado por supervisor tras falla eléctrica (40–60 min)';
                warmupCount += 1;
              }
            } else {
              nextStatus = 'En Warm-Up';
              nextWarmupReq = 'mandatory';
              nextWarmupStatus = 'pending';
              nextFaultDesc = 'Warm-Up obligatorio requerido tras falla eléctrica (>60 min)';
              warmupCount += 1;
            }

            const updatedAsset: Asset =
              nextStatus === 'Operativa'
                ? {
                    ...asset,
                    status: 'Operativa',
                    warmupRequirement: 'none',
                    activePlantIncidentId: undefined,
                    downtimeStartedAt: undefined,
                    warmupStartedAt: undefined,
                    activeFaultDescription: undefined,
                  }
                : {
                    ...asset,
                    status: 'En Warm-Up',
                    warmupRequirement: nextWarmupReq,
                    warmupStartedAt: resolvedAtIso,
                    activeFaultDescription: nextFaultDesc,
                  };

            await offlineDb.assets.put(updatedAsset);
            await offlineDb.pendingAssetLinks.put({
              id: updatedAsset.id,
              createdAt: rev,
              payload: updatedAsset,
            });

            if (existingLog) {
              await offlineDb.machinePowerDowntimeLogs.put({
                ...existingLog,
                outageResolvedAt: resolvedAtIso,
                warmupRequirement: nextWarmupReq,
                warmupDecisionById: user.employeeNumber,
                warmupDecisionByName: user.name,
                warmupStatus: nextWarmupStatus,
                warmupStartedAt: nextStatus === 'En Warm-Up' ? resolvedAtIso : undefined,
                outageMinutes,
                warmupMinutes: 0,
                totalDowntimeMinutes: outageMinutes,
                updatedAt: resolvedAtIso,
                synced: false,
              });
            }
          }

          const resolvedIncidentLocal: PlantIncident = {
            ...existing,
            status: 'Resuelto',
            resolvedAt: resolvedAtLabel,
            resolvedAtIso,
            resolvedBy: payload?.resolvedBy ?? `${user.name} (#${user.employeeNumber})`,
            resolutionNotes: payload?.resolutionNotes?.trim() || existing.resolutionNotes,
            durationSeconds,
            durationMinutes: Math.max(1, outageMinutes),
            synced: false,
          };
          await offlineDb.plantIncidents.put(resolvedIncidentLocal);
          await offlineDb.pendingPlantIncidents.put({
            id: resolvedIncidentLocal.id,
            type: resolvedIncidentLocal.type,
            severity: resolvedIncidentLocal.severity,
            createdAt: rev,
            payload: resolvedIncidentLocal,
          });
        }
      );

      const decisionSummary =
        exactMinutes < 40
          ? `Sin Warm-Up requerido (<40 min) · ${operationalCount} máquina(s) a Operativa`
          : exactMinutes > 60
            ? `Warm-Up obligatorio (>60 min) · ${warmupCount} máquina(s) en Warm-Up`
            : `${warmupCount} máquina(s) a Warm-Up y ${operationalCount} a Operación directa (40–60 min)`;

      await appendAuditLog({
        actionType: 'STATUS_CHANGE',
        entityType: 'plant_incident',
        entityId: existing.id,
        department: existing.department,
        oldValue: { title: existing.title, status: existing.status },
        newValue: {
          title: existing.title,
          status: 'Resuelto',
          resolvedBy: `${user.name} (#${user.employeeNumber})`,
          outageMinutes,
          warmupDecision: decisionSummary,
          operationalMachinesCount: operationalCount,
          warmupMachinesCount: warmupCount,
        },
        reason: `Cierre firmado de falla eléctrica (${outageMinutes} min): ${decisionSummary}`,
      });

      await refreshFromDb();
      const latestLocal = (await offlineDb.plantIncidents.get(incidentId)) ?? existing;
      return {
        ok: true,
        incident: latestLocal,
        decisionSummary,
        operationalCount,
        warmupCount,
      };
    }

    const now = new Date();
    const resolvedAtIso = now.toISOString();
    const resolvedAtLabel = formatNowTime();
    const startedMs = Date.parse(existing.createdAtIso);
    const durationSeconds = !Number.isNaN(startedMs)
      ? Math.max(0, Math.round((now.getTime() - startedMs) / 1000))
      : 0;
    const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));

    const resolvedIncident: PlantIncident = {
      ...existing,
      status: 'Resuelto',
      resolvedAt: resolvedAtLabel,
      resolvedAtIso,
      resolvedBy: payload?.resolvedBy ?? `${user.name} (#${user.employeeNumber})`,
      resolutionNotes: payload?.resolutionNotes?.trim() || existing.resolutionNotes,
      durationSeconds,
      durationMinutes,
      synced: false,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.plantIncidents, offlineDb.pendingPlantIncidents],
      async () => {
        await offlineDb.plantIncidents.put(resolvedIncident);
        await offlineDb.pendingPlantIncidents.put({
          id: resolvedIncident.id,
          type: resolvedIncident.type,
          severity: resolvedIncident.severity,
          createdAt: makeQueueRevision(),
          payload: resolvedIncident,
        });
      }
    );

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'plant_incident',
      entityId: resolvedIncident.id,
      department: resolvedIncident.department,
      oldValue: { status: existing.status },
      newValue: {
        status: resolvedIncident.status,
        resolvedBy: resolvedIncident.resolvedBy,
        durationMinutes,
      },
      reason:
        payload?.resolutionNotes?.trim() ||
        `Incidencia de planta resuelta (${durationMinutes} min).`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    const latest = (await offlineDb.plantIncidents.get(incidentId)) ?? resolvedIncident;
    return { ok: true, incident: latest };
  };

  const completeMachineWarmup: GembaContextValue['completeMachineWarmup'] = async (machineId) => {
    if (!user) {
      return { ok: false, error: 'Debes iniciar sesión para confirmar el fin de Warm-Up.' };
    }

    const asset = await offlineDb.assets.get(machineId);
    if (!asset) {
      return { ok: false, error: 'Máquina no encontrada.' };
    }
    if (asset.status !== 'En Warm-Up') {
      return { ok: false, error: 'Esta máquina no se encuentra en estado En Warm-Up.' };
    }

    if (isSupabaseConfigured) {
      if (!syncService.isEffectivelyOnline()) {
        return {
          ok: false,
          error:
            'Se requiere conexión al servidor para confirmar el término de Warm-Up y registrar el tiempo oficial en planta.',
        };
      }

      const res = await supabaseService.completeMachineWarmup(machineId, user.sessionToken);
      if (res.ok) {
        await refreshFromCloud();
        return {
          ok: true,
          outageMinutes: res.outageMinutes,
          warmupMinutes: res.warmupMinutes,
          totalDowntimeMinutes: res.totalDowntimeMinutes,
          totalDowntimeLabel: res.totalDowntimeLabel,
        };
      }
      if (res.rpcAvailable) {
        return { ok: false, error: res.error ?? 'No se pudo finalizar el Warm-Up en servidor.' };
      }
    }

    // Purely offline / local fallback
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const pendingLogs = await offlineDb.machinePowerDowntimeLogs
      .where('machineId')
      .equals(asset.id)
      .toArray();
    const targetLog =
      pendingLogs.find(
        (l) => asset.activePlantIncidentId && l.plantIncidentId === asset.activePlantIncidentId
      ) ?? pendingLogs.find((l) => l.warmupStatus === 'pending');

    const outageStartMs = Date.parse(targetLog?.outageStartedAt ?? asset.downtimeStartedAt ?? nowIso);
    const warmupStartMs = Date.parse(
      targetLog?.warmupStartedAt ?? targetLog?.outageResolvedAt ?? asset.warmupStartedAt ?? nowIso
    );
    const outageMinutes =
      targetLog && targetLog.outageMinutes > 0
        ? targetLog.outageMinutes
        : Math.max(0, Math.round((warmupStartMs - outageStartMs) / 60000));
    const warmupMinutes = Math.max(0, Math.round((nowMs - warmupStartMs) / 60000));
    const totalDowntimeMinutes = Math.max(
      outageMinutes + warmupMinutes,
      Math.round((nowMs - outageStartMs) / 60000)
    );
    const hrs = Math.floor(totalDowntimeMinutes / 60);
    const rem = totalDowntimeMinutes % 60;
    const totalDowntimeLabel =
      hrs === 0 ? `${rem} min` : rem === 0 ? `${hrs}h` : `${hrs}h ${String(rem).padStart(2, '0')}m`;

    const rev = makeQueueRevision();
    const restored: Asset = {
      ...asset,
      status: 'Operativa',
      warmupRequirement: 'none',
      activePlantIncidentId: undefined,
      downtimeStartedAt: undefined,
      warmupStartedAt: undefined,
      activeFaultDescription: undefined,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.assets, offlineDb.pendingAssetLinks, offlineDb.machinePowerDowntimeLogs],
      async () => {
        await offlineDb.assets.put(restored);
        await offlineDb.pendingAssetLinks.put({
          id: restored.id,
          createdAt: rev,
          payload: restored,
        });
        if (targetLog) {
          await offlineDb.machinePowerDowntimeLogs.put({
            ...targetLog,
            warmupStatus: 'completed',
            warmupCompletedAt: nowIso,
            completedById: user.employeeNumber,
            completedByName: user.name,
            outageMinutes,
            warmupMinutes,
            totalDowntimeMinutes,
            updatedAt: nowIso,
            synced: false,
          });
        }
      }
    );

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'machine',
      entityId: asset.id,
      department: asset.department ?? 'Maquinado',
      oldValue: {
        name: asset.name,
        code: asset.code,
        status: 'En Warm-Up',
        warmupRequirement: asset.warmupRequirement ?? 'mandatory',
      },
      newValue: {
        name: asset.name,
        code: asset.code,
        status: 'Operativa',
        warmupStatus: 'completed',
        outageMinutes,
        warmupMinutes,
        totalDowntimeMinutes,
        completedBy: `${user.name} (#${user.employeeNumber})`,
      },
      reason: `Warm-Up completado en ${asset.name} — Máquina en Operativa (Tiempo muerto total: ${totalDowntimeLabel})`,
    });

    await refreshFromDb();
    return {
      ok: true,
      outageMinutes,
      warmupMinutes,
      totalDowntimeMinutes,
      totalDowntimeLabel,
    };
  };

  // =========================================================================
  // NOTAS TÉCNICAS DE MANTENIMIENTO POR MÁQUINA (Expediente Técnico)
  // =========================================================================

  const addMachineNote: GembaContextValue['addMachineNote'] = async (payload) => {
    if (!canUserViewMachineHistory(user) || !user) {
      return { ok: false, error: 'Sin permisos para registrar notas técnicas en el expediente.' };
    }
    const parsedNote = machineNoteSchema.safeParse(payload);
    if (!parsedNote.success) {
      return { ok: false, error: formatZodError(parsedNote.error) };
    }
    const asset = await offlineDb.assets.get(parsedNote.data.assetId);
    if (!asset) {
      return { ok: false, error: 'Máquina no encontrada.' };
    }
    const cleanTitle = parsedNote.data.title;
    const cleanContent = parsedNote.data.content;

    const nowIso = new Date().toISOString();
    const note: MachineMaintenanceNote = {
      id: generateShortId('MNT'),
      assetId: asset.id,
      assetCode: asset.code,
      assetName: asset.name,
      department: asset.department ?? user.department ?? 'Maquinado',
      noteType: payload.noteType,
      title: cleanTitle,
      content: cleanContent,
      downtimeMinutes:
        payload.downtimeMinutes !== undefined && payload.downtimeMinutes > 0
          ? Math.round(payload.downtimeMinutes)
          : undefined,
      authorName: `${user.name} (#${user.employeeNumber})`,
      authorEmployeeNumber: user.employeeNumber,
      createdAt: formatNowTime(),
      createdAtIso: nowIso,
      synced: false,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.machineNotes, offlineDb.pendingMachineNotes],
      async () => {
        await offlineDb.machineNotes.put(note);
        await offlineDb.pendingMachineNotes.put({
          id: note.id,
          action: 'upsert',
          createdAt: makeQueueRevision(),
          payload: note,
        });
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    const latest = (await offlineDb.machineNotes.get(note.id)) ?? note;
    return { ok: true, note: latest };
  };

  const deleteMachineNote: GembaContextValue['deleteMachineNote'] = async (noteId) => {
    if (!canUserViewMachineHistory(user) || !user) {
      return { ok: false, error: 'Sin permisos para eliminar notas técnicas.' };
    }
    await offlineDb.transaction(
      'rw',
      [offlineDb.machineNotes, offlineDb.pendingMachineNotes],
      async () => {
        await offlineDb.machineNotes.delete(noteId);
        await offlineDb.pendingMachineNotes.put({
          id: noteId,
          action: 'delete',
          createdAt: makeQueueRevision(),
        });
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return { ok: true };
  };

  const updateAssetStatus: GembaContextValue['updateAssetStatus'] = async (
    assetId,
    status,
    reason
  ) => {
    const previous = await offlineDb.assets.get(assetId);
    if (!previous) return { ok: false, error: 'Máquina no encontrada.' };
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para cambiar el estado de la máquina en la nube.',
      };
    }

    const wasStopped = isAssetStopped(previous);
    const willBeStopped = status === 'Con Falla';
    const updated: Asset = {
      ...previous,
      status,
      activeFaultDescription: willBeStopped
        ? reason?.trim() || previous.activeFaultDescription || 'Máquina detenida manualmente'
        : undefined,
      downtimeStartedAt: willBeStopped
        ? wasStopped && previous.downtimeStartedAt
          ? previous.downtimeStartedAt
          : new Date().toISOString()
        : undefined,
    };
    await offlineDb.assets.put(updated);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.syncAsset(updated, {
        useServerDowntimeNow: willBeStopped && !wasStopped,
      });
      if (!res.ok) {
        await offlineDb.assets.put(previous);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'Error al actualizar estado en Supabase.' };
      }
      if (willBeStopped && res.downtimeStartedAt) {
        await offlineDb.assets.put({ ...updated, downtimeStartedAt: res.downtimeStartedAt });
      }
    }

    await appendAuditLog({
      actionType: 'STATUS_CHANGE',
      entityType: 'machine',
      entityId: updated.id,
      department: updated.department ?? 'Maquinado',
      oldValue: { code: previous.code, name: previous.name, status: previous.status },
      newValue: { code: updated.code, name: updated.name, status: updated.status },
      reason: reason?.trim() || `Cambio de estado de máquina (${previous.status} → ${status})`,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  const addAsset: GembaContextValue['addAsset'] = async (input) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para registrar nuevas máquinas.',
      };
    }

    const parsedAsset = assetInputSchema.safeParse({
      code: input.code,
      name: input.name,
      model: input.model,
      area: input.area,
      department: input.department,
      operator: input.operator,
    });
    if (!parsedAsset.success) {
      return { ok: false, error: formatZodError(parsedAsset.error) };
    }

    const normalizedCode = parsedAsset.data.code;
    const slug = normalizedCode
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id = slug || `asset-${Date.now()}`;

    const existingAssets = await offlineDb.assets.toArray();
    const collision = existingAssets.find(
      (a) =>
        a.isActive !== false &&
        (a.id === id || a.code.trim().toUpperCase() === normalizedCode)
    );
    if (collision) {
      return {
        ok: false,
        error: `Ya existe una máquina activa con código o identificador similar (${collision.code}).`,
      };
    }

    const resolvedTemplateId = (input.templateId || input.defaultTemplateId || '').trim();
    const newAsset: Asset = {
      id,
      code: normalizedCode,
      name: input.name.trim(),
      model: input.model.trim() || 'Equipo Industrial CNC',
      area: input.area,
      department: input.department ?? activeDepartment ?? 'Maquinado',
      status: 'Operativa',
      lastAuditAt: 'Sin recorrido',
      lastCompliance: 100,
      templateId: resolvedTemplateId || undefined,
      defaultTemplateId: resolvedTemplateId || `machine-tpl-${id}`,
      operator: input.operator.trim() || 'Por asignar',
      isActive: true,
    };
    await offlineDb.assets.put(newAsset);
    if (syncService.isEffectivelyOnline()) {
      if (resolvedTemplateId) {
        const localTpl = (await loadAllTpmTemplatesFromDb()).find(
          (t) => t.id === resolvedTemplateId
        );
        if (localTpl) {
          await supabaseService.syncTpmTemplate(localTpl);
        }
      }
      const res = await supabaseService.syncAsset(newAsset);
      if (!res.ok) {
        await offlineDb.assets.delete(newAsset.id);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'Error al guardar la máquina en Supabase.' };
      }
    }

    await appendAuditLog({
      actionType: 'CREATE',
      entityType: 'machine',
      entityId: newAsset.id,
      department: newAsset.department ?? 'Maquinado',
      oldValue: null,
      newValue: {
        id: newAsset.id,
        code: newAsset.code,
        name: newAsset.name,
        area: newAsset.area,
        templateId: newAsset.templateId ?? null,
      },
      reason: `Alta de equipo en catálogo (${newAsset.code} - ${newAsset.name})`,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true, asset: newAsset };
  };

  const deleteAsset: GembaContextValue['deleteAsset'] = async (assetId, reason) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para desactivar máquinas.',
      };
    }

    const dedicatedTplId = `machine-tpl-${assetId}`;
    const prevAsset = await offlineDb.assets.get(assetId);
    if (!prevAsset) {
      return { ok: false, error: 'Máquina no encontrada.' };
    }
    const allTpls = await loadAllTpmTemplatesFromDb();
    const prevDedicatedTpl = allTpls.find((t) => t.id === dedicatedTplId);

    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor';
    const deletionReason = reason?.trim() || 'Equipo desactivado de operación (Soft Delete)';

    const softDeletedAsset: Asset = {
      ...prevAsset,
      isActive: false,
      deletedAt: nowIso,
      deletedBy,
      deletionReason,
    };

    // Soft Delete — zero physical DELETE on assets or dedicated templates
    await offlineDb.assets.put(softDeletedAsset);
    if (prevDedicatedTpl) {
      await putTpmTemplateInDb({
        ...prevDedicatedTpl,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
        deletionReason,
      });
    }

    if (syncService.isEffectivelyOnline()) {
      const [assetRes] = await Promise.all([
        supabaseService.softDeleteAssetRemote(assetId, deletedBy, deletionReason, nowIso),
        prevDedicatedTpl
          ? supabaseService.softDeleteTpmTemplateRemote(
              dedicatedTplId,
              deletedBy,
              deletionReason,
              nowIso
            )
          : Promise.resolve({ ok: true }),
      ]);
      if (!assetRes.ok) {
        await offlineDb.assets.put(prevAsset);
        if (prevDedicatedTpl) {
          await putTpmTemplateInDb(prevDedicatedTpl);
        }
        await refreshFromDb();
        return { ok: false, error: assetRes.error ?? 'Error al desactivar máquina en Supabase.' };
      }
    }

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'machine',
      entityId: assetId,
      department: prevAsset.department ?? 'Maquinado',
      oldValue: {
        id: prevAsset.id,
        code: prevAsset.code,
        name: prevAsset.name,
        status: prevAsset.status,
        isActive: true,
      },
      newValue: {
        id: prevAsset.id,
        code: prevAsset.code,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
      },
      reason: deletionReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  /**
   * Saves a dedicated per-machine TPM/5S checklist (e.g., GROB 1 -> Aceite del spindle,
   * Papel de la rebaba, Carritos de la rebaba) and links it directly as the machine's
   * default checklist so machinists immediately see those exact steps upon scanning QR.
   */
  const saveMachineChecklist: GembaContextValue['saveMachineChecklist'] = async (
    assetId,
    items,
    checklistTitle
  ) => {
    const asset = await offlineDb.assets.get(assetId);
    if (!asset) return null;

    const templateId = `machine-tpl-${asset.id}`;
    const existingAll = await loadAllTpmTemplatesFromDb();
    const existingTpl = existingAll.find((t) => t.id === templateId && t.isActive !== false);
    const nextVersion = existingTpl ? (existingTpl.version ?? 1) + 1 : 1;
    const nowIso = new Date().toISOString();
    const machineTpmTemplate: TpmTemplate = {
      id: templateId,
      name: checklistTitle?.trim() || `TPM / 5S — ${asset.name} (${asset.code})`,
      description: `Checklist dedicado para ${asset.name} (${asset.code}).`,
      department: asset.department ?? activeDepartment ?? 'Maquinado',
      category: 'TPM',
      documentCode: existingTpl?.documentCode ?? `FOR-TPM-${asset.code}`,
      version: nextVersion,
      updatedReason: existingTpl ? 'Actualización de checklist dedicado por máquina' : 'Creación inicial',
      isActive: true,
      estimatedMinutes: Math.max(2, Math.ceil(items.length * 0.7)),
      frequency: 'Cada Turno',
      applicableAreas: [asset.area],
      createdBy: existingTpl?.createdBy ?? (user ? `${user.name} (#${user.employeeNumber})` : undefined),
      createdAt: existingTpl?.createdAt ?? nowIso,
      updatedAt: nowIso,
      items: items.map((it, idx) => ({
        id: it.id,
        templateId,
        orderIndex: idx + 1,
        title: it.title,
        description: it.description?.trim() || it.acceptanceCriteria?.trim() || '',
        question: it.question,
        categoryTag: it.categoryTag || 'TPM',
        criticalSafety: Boolean(it.criticalSafety),
        referenceImageUrl: it.referenceImageUrl,
        updatedAt: nowIso,
      })),
    };

    const updatedAsset: Asset = {
      ...asset,
      templateId,
      defaultTemplateId: templateId,
    };

    await putTpmTemplateInDb(machineTpmTemplate);
    await offlineDb.transaction(
      'rw',
      [offlineDb.assets, offlineDb.pendingTpmTemplates, offlineDb.pendingAssetLinks],
      async () => {
        const rev = makeQueueRevision();
        await offlineDb.assets.put(updatedAsset);
        await offlineDb.pendingTpmTemplates.put({
          id: machineTpmTemplate.id,
          action: 'upsert',
          createdAt: rev,
          payload: machineTpmTemplate,
        });
        await offlineDb.pendingAssetLinks.put({
          id: updatedAsset.id,
          createdAt: rev,
          payload: updatedAsset,
        });
      }
    );

    await appendAuditLog({
      actionType: existingTpl ? 'UPDATE' : 'CREATE',
      entityType: 'tpm_template',
      entityId: machineTpmTemplate.id,
      department: machineTpmTemplate.department,
      oldValue: existingTpl
        ? {
            name: existingTpl.name,
            documentCode: existingTpl.documentCode,
            version: existingTpl.version ?? 1,
            itemsCount: existingTpl.items.length,
          }
        : null,
      newValue: {
        name: machineTpmTemplate.name,
        documentCode: machineTpmTemplate.documentCode,
        version: machineTpmTemplate.version,
        itemsCount: machineTpmTemplate.items.length,
      },
      reason: machineTpmTemplate.updatedReason || 'Checklist por máquina actualizado',
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return tpmTemplateToAuditTemplate(machineTpmTemplate);
  };

  const saveTpmTemplate: GembaContextValue['saveTpmTemplate'] = async (template, changeReason) => {
    const cleanName = template.name.trim();
    if (!cleanName) {
      return { ok: false, error: 'El nombre de la plantilla es obligatorio.' };
    }
    if (!template.items || template.items.length === 0) {
      return { ok: false, error: 'Agrega al menos un punto de revisión a la plantilla.' };
    }
    if (template.items.some((it) => !it.title.trim())) {
      return { ok: false, error: 'Todos los puntos deben tener un título o pregunta.' };
    }

    const existingAll = await loadAllTpmTemplatesFromDb();
    const existing = existingAll.find((t) => t.id === template.id && t.isActive !== false);
    const isEdit = Boolean(existing);

    const nowIso = new Date().toISOString();
    const lockedDept = !isSuperAdmin && user?.department ? user.department : template.department;
    const prevVersion = existing?.version ?? 1;
    const nextVersion = isEdit ? prevVersion + 1 : template.version && template.version >= 1 ? template.version : 1;
    const normalizedDocCode =
      template.documentCode?.trim().toUpperCase() ||
      existing?.documentCode ||
      'FOR-TPM-01';
    const cleanReason =
      changeReason?.trim() ||
      (isEdit ? 'Actualización de puntos/estándar en plantilla TPM' : 'Creación inicial de plantilla TPM');

    const normalized: TpmTemplate = {
      ...template,
      name: cleanName,
      description: template.description?.trim() || undefined,
      department: lockedDept || 'Maquinado',
      category: template.category || 'TPM',
      documentCode: normalizedDocCode,
      version: nextVersion,
      updatedReason: cleanReason,
      isActive: true,
      deletedAt: undefined,
      deletedBy: undefined,
      deletionReason: undefined,
      frequency: template.frequency?.trim() || 'Cada Turno',
      estimatedMinutes:
        template.estimatedMinutes > 0
          ? template.estimatedMinutes
          : Math.max(2, Math.ceil(template.items.length * 0.8)),
      applicableAreas: Array.isArray(template.applicableAreas) ? template.applicableAreas : [],
      createdBy:
        existing?.createdBy ??
        template.createdBy ??
        (user ? `${user.name} (#${user.employeeNumber})` : undefined),
      createdAt: existing?.createdAt ?? template.createdAt ?? nowIso,
      updatedAt: nowIso,
      items: template.items.map((item, idx) => ({
        ...item,
        id: item.id || `tpm-item-${Date.now()}-${idx}`,
        templateId: template.id,
        orderIndex: idx + 1,
        title: item.title.trim(),
        description: item.description?.trim() || '',
        question:
          item.question?.trim() ||
          `¿Se verificó "${item.title.trim()}" y cumple con el estándar establecido?`,
        categoryTag: item.categoryTag || template.category || 'TPM',
        criticalSafety: Boolean(item.criticalSafety),
        referenceImageUrl: item.referenceImageUrl || undefined,
        updatedAt: nowIso,
      })),
    };

    await putTpmTemplateInDb(normalized);
    await offlineDb.pendingTpmTemplates.put({
      id: normalized.id,
      action: 'upsert',
      createdAt: makeQueueRevision(),
      payload: normalized,
    });

    await appendAuditLog({
      actionType: isEdit ? 'UPDATE' : 'CREATE',
      entityType: 'tpm_template',
      entityId: normalized.id,
      department: normalized.department,
      oldValue: existing
        ? {
            name: existing.name,
            documentCode: existing.documentCode ?? 'FOR-TPM-01',
            version: prevVersion,
            items: existing.items.map((it) => ({
              orderIndex: it.orderIndex,
              title: it.title,
              criticalSafety: it.criticalSafety,
              hasReferenceImage: Boolean(it.referenceImageUrl),
            })),
          }
        : null,
      newValue: {
        name: normalized.name,
        documentCode: normalized.documentCode,
        version: normalized.version,
        items: normalized.items.map((it) => ({
          orderIndex: it.orderIndex,
          title: it.title,
          criticalSafety: it.criticalSafety,
          hasReferenceImage: Boolean(it.referenceImageUrl),
        })),
      },
      reason: cleanReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    const latestHeaders = await loadAllTpmTemplatesFromDb();
    const saved = latestHeaders.find((t) => t.id === normalized.id) ?? normalized;
    return { ok: true, template: saved };
  };

  const duplicateTpmTemplate: GembaContextValue['duplicateTpmTemplate'] = async (
    templateId,
    newName
  ) => {
    const allTpls = await loadAllTpmTemplatesFromDb();
    const source = allTpls.find((t) => t.id === templateId);
    if (!source) {
      return { ok: false, error: 'Plantilla origen no encontrada.' };
    }
    const nowIso = new Date().toISOString();
    const newId = `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cloned: TpmTemplate = {
      ...source,
      id: newId,
      name: newName?.trim() || `${source.name} (Copia)`,
      department: !isSuperAdmin && user?.department ? user.department : source.department,
      documentCode: `${source.documentCode ?? 'FOR-TPM-01'}-C`,
      version: 1,
      updatedReason: `Duplicada desde ${source.name}`,
      isActive: true,
      deletedAt: undefined,
      deletedBy: undefined,
      deletionReason: undefined,
      createdBy: user ? `${user.name} (#${user.employeeNumber})` : source.createdBy,
      createdAt: nowIso,
      updatedAt: nowIso,
      items: source.items.map((it, idx) => ({
        ...it,
        id: `${newId}-item-${idx + 1}-${Math.random().toString(36).slice(2, 5)}`,
        templateId: newId,
        orderIndex: idx + 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      })),
    };
    return saveTpmTemplate(cloned, `Duplicada desde "${source.name}" (${source.documentCode ?? 'FOR-TPM-01'})`);
  };

  const deleteTpmTemplate: GembaContextValue['deleteTpmTemplate'] = async (templateId, reason) => {
    markSampleTemplateDeleted(templateId);
    const allTpls = await loadAllTpmTemplatesFromDb();
    const existing = allTpls.find((t) => t.id === templateId);
    if (!existing) {
      return { ok: false, error: 'Plantilla no encontrada.' };
    }

    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor';
    const deletionReason = reason?.trim() || 'Plantilla TPM desactivada (Soft Delete)';

    const softDeletedTpl: TpmTemplate = {
      ...existing,
      isActive: false,
      deletedAt: nowIso,
      deletedBy,
      deletionReason,
      updatedAt: nowIso,
    };

    const rev = makeQueueRevision();

    // Soft Delete — keep template & items intact in Dexie with isActive = false
    await putTpmTemplateInDb(softDeletedTpl);
    await offlineDb.transaction(
      'rw',
      [offlineDb.assets, offlineDb.pendingTpmTemplates, offlineDb.pendingAssetLinks],
      async () => {
        await offlineDb.pendingTpmTemplates.put({
          id: templateId,
          action: 'delete',
          createdAt: rev,
          payload: softDeletedTpl,
        });
        const allAssets = await offlineDb.assets.toArray();
        for (const a of allAssets) {
          if (a.templateId === templateId || a.defaultTemplateId === templateId) {
            const updated: Asset = { ...a, templateId: undefined, defaultTemplateId: '' };
            await offlineDb.assets.put(updated);
            await offlineDb.pendingAssetLinks.put({
              id: updated.id,
              createdAt: rev,
              payload: updated,
            });
          }
        }
      }
    );

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'tpm_template',
      entityId: templateId,
      department: existing.department,
      oldValue: {
        id: existing.id,
        name: existing.name,
        documentCode: existing.documentCode ?? 'FOR-TPM-01',
        version: existing.version ?? 1,
        isActive: true,
      },
      newValue: {
        id: existing.id,
        name: existing.name,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
      },
      reason: deletionReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return { ok: true };
  };

  const assignTemplateToMachines: GembaContextValue['assignTemplateToMachines'] = async (
    templateId,
    assignAssetIds,
    unlinkAssetIds = []
  ) => {
    const assignSet = new Set(assignAssetIds);
    const unlinkSet = new Set(unlinkAssetIds.filter((id) => !assignSet.has(id)));
    if (assignSet.size === 0 && unlinkSet.size === 0) {
      return { ok: true, updatedCount: 0 };
    }

    const normalizedTemplateId = templateId?.trim() || '';
    const rev = makeQueueRevision();
    let updatedCount = 0;

    // Ensure the assigned template itself is also synced to Supabase before machine FK links
    const localTemplateToSync = normalizedTemplateId
      ? (await loadAllTpmTemplatesFromDb()).find((t) => t.id === normalizedTemplateId)
      : undefined;

    await offlineDb.transaction(
      'rw',
      [offlineDb.assets, offlineDb.pendingAssetLinks, offlineDb.pendingTpmTemplates],
      async () => {
        if (localTemplateToSync && assignSet.size > 0) {
          await offlineDb.pendingTpmTemplates.put({
            id: localTemplateToSync.id,
            action: 'upsert',
            createdAt: rev,
            payload: localTemplateToSync,
          });
        }
        const allAssets = await offlineDb.assets.toArray();
        for (const asset of allAssets) {
          if (assignSet.has(asset.id)) {
            const updated: Asset = {
              ...asset,
              templateId: normalizedTemplateId || undefined,
              defaultTemplateId: normalizedTemplateId,
            };
            await offlineDb.assets.put(updated);
            await offlineDb.pendingAssetLinks.put({
              id: updated.id,
              createdAt: rev,
              payload: updated,
            });
            updatedCount += 1;
          } else if (unlinkSet.has(asset.id)) {
            const updated: Asset = {
              ...asset,
              templateId: undefined,
              defaultTemplateId: '',
            };
            await offlineDb.assets.put(updated);
            await offlineDb.pendingAssetLinks.put({
              id: updated.id,
              createdAt: rev,
              payload: updated,
            });
            updatedCount += 1;
          }
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return { ok: true, updatedCount };
  };

  const saveTemplate: GembaContextValue['saveTemplate'] = async (template, changeReason) => {
    const res = await saveTpmTemplate(auditTemplateToTpmTemplate(template), changeReason);
    return { ok: res.ok, error: res.error };
  };

  const deleteTemplate: GembaContextValue['deleteTemplate'] = async (templateId, reason) => {
    return deleteTpmTemplate(templateId, reason);
  };

  const createEmployeeProfile: GembaContextValue['createEmployeeProfile'] = async (payload) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para dar de alta personal.' };
    }
    const parsedEmp = createEmployeeSchema.safeParse(payload);
    if (!parsedEmp.success) {
      return { ok: false, error: formatZodError(parsedEmp.error) };
    }
    const cleanEmp = parsedEmp.data.employeeNumber;
    const cleanPwd = parsedEmp.data.password;

    const existing = await offlineDb.profiles.get(cleanEmp);
    if (existing && existing.active !== false && existing.isActive !== false) {
      return { ok: false, error: `Ya existe un empleado activo con el número #${cleanEmp}.` };
    }

    // Zero Trust: NEVER store passwords or credential hashes in Dexie.js
    const record: UserProfileRecord = {
      id: `usr-${cleanEmp}`,
      employeeNumber: cleanEmp,
      name: parsedEmp.data.name,
      role: parsedEmp.data.role,
      title:
        parsedEmp.data.title ||
        (parsedEmp.data.role === 'super_admin'
          ? 'Admin Principal'
          : parsedEmp.data.role === 'maquinista'
            ? `Operador de ${parsedEmp.data.department}`
            : `Supervisor / Líder de ${parsedEmp.data.department}`),
      shift: parsedEmp.data.shift,
      shiftHours: getShiftHoursLabel(parsedEmp.data.shift),
      department: parsedEmp.data.department,
      area: parsedEmp.data.area || undefined,
      plant: PLANT_OFFICIAL_NAME,
      active: true,
      isActive: true,
    };

    await offlineDb.profiles.put(record);
    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.upsertProfile(record, user?.sessionToken, cleanPwd);
      if (!syncRes.ok) {
        if (existing) await offlineDb.profiles.put(existing);
        else await offlineDb.profiles.delete(cleanEmp);
        await refreshFromDb();
        return {
          ok: false,
          error: syncRes.error ?? 'Error de conexión al guardar en Supabase.',
        };
      }
    }

    await appendAuditLog({
      actionType: 'CREATE',
      entityType: 'user',
      entityId: cleanEmp,
      department: record.department,
      oldValue: null,
      newValue: {
        employeeNumber: record.employeeNumber,
        name: record.name,
        role: record.role,
        department: record.department,
        shift: record.shift,
      },
      reason: `Alta de usuario #${record.employeeNumber} (${record.name}) con rol ${record.role}`,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true, profile: record };
  };

  const updateEmployeeProfile: GembaContextValue['updateEmployeeProfile'] = async (
    payload,
    reason
  ) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para editar personal.' };
    }
    const parsedUpdate = updateEmployeeSchema.safeParse(payload);
    if (!parsedUpdate.success) {
      return { ok: false, error: formatZodError(parsedUpdate.error) };
    }
    const existing = await offlineDb.profiles.get(parsedUpdate.data.employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el usuario #${parsedUpdate.data.employeeNumber}.` };
    }

    const updated: UserProfileRecord = {
      ...existing,
      name: parsedUpdate.data.name,
      role: parsedUpdate.data.role,
      shift: parsedUpdate.data.shift,
      shiftHours: getShiftHoursLabel(parsedUpdate.data.shift),
      department: parsedUpdate.data.department,
      area:
        parsedUpdate.data.area !== undefined
          ? parsedUpdate.data.area || undefined
          : existing.area,
      title:
        parsedUpdate.data.title ||
        (parsedUpdate.data.role === 'super_admin'
          ? 'Admin Principal'
          : parsedUpdate.data.role === 'maquinista'
            ? `Operador de ${parsedUpdate.data.department}`
            : `Supervisor / Líder de ${parsedUpdate.data.department}`),
      active: true,
      isActive: true,
    };

    await offlineDb.profiles.put(updated);
    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.upsertProfile(updated, user?.sessionToken);
      if (!syncRes.ok) {
        await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return {
          ok: false,
          error: syncRes.error ?? 'Error de conexión al actualizar en Supabase.',
        };
      }
    }

    await appendAuditLog({
      actionType: 'UPDATE',
      entityType: 'user',
      entityId: updated.employeeNumber,
      department: updated.department,
      oldValue: {
        name: existing.name,
        role: existing.role,
        department: existing.department,
        shift: existing.shift,
        area: existing.area ?? null,
      },
      newValue: {
        name: updated.name,
        role: updated.role,
        department: updated.department,
        shift: updated.shift,
        area: updated.area ?? null,
      },
      reason:
        reason?.trim() ||
        `Actualización de perfil/rol de usuario #${updated.employeeNumber} (${existing.role} → ${updated.role})`,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true, profile: updated };
  };

  const resetEmployeePassword: GembaContextValue['resetEmployeePassword'] = async (
    employeeNumber,
    newPassword
  ) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para restablecer contraseñas.' };
    }
    const parsedReset = resetPasswordSchema.safeParse({ employeeNumber, newPassword });
    if (!parsedReset.success) {
      return { ok: false, error: formatZodError(parsedReset.error) };
    }
    const cleanEmp = parsedReset.data.employeeNumber;
    const cleanPwd = parsedReset.data.newPassword;
    const existing = await offlineDb.profiles.get(cleanEmp);
    if (!existing) {
      return { ok: false, error: `No se encontró el empleado #${cleanEmp}.` };
    }

    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.resetProfilePassword(
        cleanEmp,
        cleanPwd,
        user?.sessionToken
      );
      if (!syncRes.ok) {
        return {
          ok: false,
          error: syncRes.error ?? 'Error de conexión al restablecer en Supabase.',
        };
      }
    }

    await appendAuditLog({
      actionType: 'UPDATE',
      entityType: 'user',
      entityId: employeeNumber,
      department: existing.department,
      oldValue: { employeeNumber, name: existing.name, passwordStatus: 'anterior' },
      newValue: { employeeNumber, name: existing.name, passwordStatus: 'restablecida' },
      reason: `Restablecimiento de contraseña de acceso para #${employeeNumber} (${existing.name})`,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  const deleteEmployeeProfile: GembaContextValue['deleteEmployeeProfile'] = async (
    employeeNumber,
    reason
  ) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para desactivar usuarios.' };
    }
    const existing = await offlineDb.profiles.get(employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el usuario #${employeeNumber}.` };
    }

    const nowIso = new Date().toISOString();
    const deletedBy = user ? `${user.name} (#${user.employeeNumber})` : 'Admin Principal';
    const deletionReason = reason?.trim() || 'Usuario desactivado de operación (Soft Delete)';

    const softDeletedProfile: UserProfileRecord = {
      ...existing,
      active: false,
      isActive: false,
      deletedAt: nowIso,
      deletedBy,
      deletionReason,
    };

    // Soft Delete — zero physical DELETE on profiles
    await offlineDb.profiles.put(softDeletedProfile);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.deleteProfileRemote(
        employeeNumber,
        user?.sessionToken,
        deletionReason
      );
      if (!res.ok) {
        await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'No se pudo desactivar el usuario en Supabase.' };
      }
    }

    await appendAuditLog({
      actionType: 'SOFT_DELETE',
      entityType: 'user',
      entityId: employeeNumber,
      department: existing.department,
      oldValue: {
        employeeNumber: existing.employeeNumber,
        name: existing.name,
        role: existing.role,
        department: existing.department,
        isActive: true,
      },
      newValue: {
        employeeNumber: existing.employeeNumber,
        name: existing.name,
        isActive: false,
        deletedAt: nowIso,
        deletedBy,
      },
      reason: deletionReason,
    });

    await refreshFromDb();
    await syncService.emitStatus();
    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
    return { ok: true };
  };

  /**
   * ISO / 21 CFR Part 11 Controlled Storage Media Purge:
   * - Requires `super_admin`, a closed month, non-empty `archiveReference`, and valid bcrypt password signature.
   * - NEVER deletes `tpm_template_items.reference_image_url` (`tpm-references/*`).
   * - NEVER deletes media on open or in-progress Red-Tag tickets (`status !== 'Resuelto'`).
   * - NEVER deletes text rows from any table.
   */
  const purgeArchivedPeriodMedia: GembaContextValue['purgeArchivedPeriodMedia'] = async (
    params
  ) => {
    if (!isSuperAdmin || !user) {
      return {
        ok: false,
        error: 'Acceso denegado. Solo Gerencia (super_admin) puede liberar evidencias archivadas.',
      };
    }

    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error:
          'Se requiere conexión a internet para verificar la firma bcrypt y depurar Supabase Storage de forma atómica.',
      };
    }

    const parsedArchive = archivePurgeSchema.safeParse(params);
    if (!parsedArchive.success) {
      return { ok: false, error: formatZodError(parsedArchive.error) };
    }

    const cleanRef = parsedArchive.data.archiveReference;

    if (!isPeriodClosed(parsedArchive.data.year, parsedArchive.data.month)) {
      return {
        ok: false,
        error: 'Solo se permite liberar fotos de meses cerrados (no del mes en curso o futuro).',
      };
    }

    const sigCheck = await supabaseService.verifyElectronicSignature(
      user.employeeNumber,
      parsedArchive.data.password,
      user.sessionToken
    );
    if (!sigCheck.ok) {
      return {
        ok: false,
        error: sigCheck.error ?? 'Contraseña incorrecta. Firma electrónica rechazada.',
      };
    }

    const periodKey = formatPeriodKey(params.year, params.month);
    const periodLabel = formatPeriodLabel(params.year, params.month);
    const nowIso = sigCheck.verifiedAt ?? new Date().toISOString();
    const actorLabel = `${user.name} (#${user.employeeNumber})`;

    const [allRuns, allTickets, allIncidents] = await Promise.all([
      offlineDb.auditHistory.toArray(),
      offlineDb.tickets.toArray(),
      offlineDb.plantIncidents.toArray(),
    ]);

    const periodRuns = allRuns.filter(
      (r) =>
        r.isActive !== false &&
        isDateInClosedPeriod(getRecordIsoDate(r.createdAtIso, r.answers), params.year, params.month) &&
        !r.evidenceArchived &&
        (r.answers ?? []).some((a) => Boolean(a.photoDataUrl))
    );

    const periodTicketsAll = allTickets.filter(
      (t) =>
        t.isActive !== false &&
        isDateInClosedPeriod(getRecordIsoDate(t.createdAtIso), params.year, params.month)
    );
    const protectedOpenTickets = periodTicketsAll.filter(
      (t) => t.status !== 'Resuelto' && (t.status as string) !== 'Cerrado'
    );
    const eligibleResolvedTickets = periodTicketsAll.filter(
      (t) =>
        (t.status === 'Resuelto' || (t.status as string) === 'Cerrado') &&
        !t.evidenceArchived &&
        Boolean(t.photoDataUrl || t.afterPhotoDataUrl)
    );

    const eligibleResolvedIncidents = allIncidents.filter(
      (inc) =>
        inc.isActive !== false &&
        isDateInClosedPeriod(getRecordIsoDate(inc.createdAtIso), params.year, params.month) &&
        inc.status === 'Resuelto' &&
        !inc.evidenceArchived &&
        Boolean(inc.photoDataUrl)
    );

    const storagePathsToRemove: string[] = [];
    let purgedPhotosCount = 0;

    for (const run of periodRuns) {
      for (const ans of run.answers ?? []) {
        if (ans.photoDataUrl) {
          purgedPhotosCount += 1;
          const sp = extractEvidenceStoragePath(ans.photoDataUrl);
          if (sp) storagePathsToRemove.push(sp);
        }
      }
    }

    for (const t of eligibleResolvedTickets) {
      if (t.photoDataUrl) {
        purgedPhotosCount += 1;
        const sp = extractEvidenceStoragePath(t.photoDataUrl);
        if (sp) storagePathsToRemove.push(sp);
      }
      if (t.afterPhotoDataUrl) {
        purgedPhotosCount += 1;
        const sp = extractEvidenceStoragePath(t.afterPhotoDataUrl);
        if (sp) storagePathsToRemove.push(sp);
      }
    }

    for (const inc of eligibleResolvedIncidents) {
      if (inc.photoDataUrl) {
        purgedPhotosCount += 1;
        const sp = extractEvidenceStoragePath(inc.photoDataUrl);
        if (sp) storagePathsToRemove.push(sp);
      }
    }

    const updatedRecordsCount =
      periodRuns.length + eligibleResolvedTickets.length + eligibleResolvedIncidents.length;

    if (purgedPhotosCount === 0 || updatedRecordsCount === 0) {
      return {
        ok: false,
        error: `No hay fotografías elegibles por depurar en ${periodLabel} (los tickets abiertos se mantienen protegidos).`,
      };
    }

    if (syncService.isEffectivelyOnline() && storagePathsToRemove.length > 0) {
      const storageRes = await supabaseService.removeEvidenceMediaFiles(storagePathsToRemove);
      if (storageRes.failedCount > 0 && storageRes.removedCount === 0 && storageRes.error) {
        return {
          ok: false,
          error: `No se pudieron eliminar las evidencias en Supabase Storage: ${storageRes.error}`,
        };
      }
    }

    const signatureId = generateShortId('SIG');
    const integrityHash = await computeOfflineVerifier(
      `${signatureId}:${user.employeeNumber}:${periodKey}`,
      `${cleanRef}:${purgedPhotosCount}:${nowIso}`
    );

    const esigEntry: ElectronicSignatureEntry = {
      id: signatureId,
      signedAt: nowIso,
      signerEmployeeNumber: user.employeeNumber,
      signerName: user.name,
      signerRole: user.role,
      department: user.department ?? 'Maquinado',
      meaning: `Aprobación de Respaldo Mensual y Liberación Controlada de Evidencias (${periodLabel})`,
      entityType: 'archive',
      entityId: `ARCHIVE-${periodKey}`,
      archiveReference: cleanRef,
      verificationMethod: sigCheck.method,
      recordHash: integrityHash,
      synced: false,
    };

    const rev = makeQueueRevision();

    await offlineDb.transaction(
      'rw',
      [
        offlineDb.auditHistory,
        offlineDb.pendingAudits,
        offlineDb.tickets,
        offlineDb.pendingTickets,
        offlineDb.plantIncidents,
        offlineDb.pendingPlantIncidents,
        offlineDb.electronicSignatures,
        offlineDb.pendingElectronicSignatures,
      ],
      async () => {
        for (const run of periodRuns) {
          const updatedRun: AuditRun = {
            ...run,
            evidenceArchived: true,
            archiveReference: cleanRef,
            archivedAt: nowIso,
            archivedBy: actorLabel,
            answers: (run.answers ?? []).map((ans) => ({
              ...ans,
              photoDataUrl: undefined,
            })),
            synced: false,
          };
          await offlineDb.auditHistory.put(updatedRun);
          await offlineDb.pendingAudits.put({
            id: updatedRun.id,
            assetId: updatedRun.assetId,
            templateId: updatedRun.templateId,
            createdAt: rev,
            payload: updatedRun,
          });
        }

        for (const t of eligibleResolvedTickets) {
          const updatedTicket: Finding = {
            ...t,
            photoDataUrl: undefined,
            afterPhotoDataUrl: undefined,
            evidenceArchived: true,
            archiveReference: cleanRef,
            archivedAt: nowIso,
            archivedBy: actorLabel,
            synced: false,
          };
          await offlineDb.tickets.put(updatedTicket);
          await offlineDb.pendingTickets.put({
            id: updatedTicket.id,
            assetId: updatedTicket.assetId,
            severity: updatedTicket.severity,
            createdAt: rev,
            payload: updatedTicket,
          });
        }

        for (const inc of eligibleResolvedIncidents) {
          const updatedInc: PlantIncident = {
            ...inc,
            photoDataUrl: undefined,
            evidenceArchived: true,
            archiveReference: cleanRef,
            archivedAt: nowIso,
            archivedBy: actorLabel,
            synced: false,
          };
          await offlineDb.plantIncidents.put(updatedInc);
          await offlineDb.pendingPlantIncidents.put({
            id: updatedInc.id,
            type: updatedInc.type,
            severity: updatedInc.severity,
            createdAt: rev,
            payload: updatedInc,
          });
        }

        await offlineDb.electronicSignatures.put(esigEntry);
        await offlineDb.pendingElectronicSignatures.put({
          id: esigEntry.id,
          createdAt: rev,
          payload: esigEntry,
        });
      }
    );

    await appendAuditLog({
      actionType: 'ARCHIVE_PURGE_MEDIA',
      entityType: 'archive',
      entityId: `ARCHIVE-${periodKey}`,
      department: user.department ?? 'Maquinado',
      oldValue: {
        period: periodKey,
        eligibleAudits: periodRuns.length,
        eligibleResolvedTickets: eligibleResolvedTickets.length,
        eligibleResolvedIncidents: eligibleResolvedIncidents.length,
        activePhotosBeforePurge: purgedPhotosCount,
        protectedOpenTicketsSkipped: protectedOpenTickets.length,
      },
      newValue: {
        period: periodKey,
        evidenceArchived: true,
        archiveReference: cleanRef,
        purgedPhotosCount,
        storageObjectsDeleted: storagePathsToRemove.length,
        electronicSignatureId: signatureId,
        verificationMethod: sigCheck.method,
      },
      reason: `Liberación controlada de evidencias de ${periodLabel} respaldadas en: ${cleanRef} (Firma ${signatureId})`,
    });

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return {
      ok: true,
      purgedPhotosCount,
      updatedRecordsCount,
      protectedOpenTicketsCount: protectedOpenTickets.length,
      signatureId,
    };
  };

  const saveSqdcpLog: GembaContextValue['saveSqdcpLog'] = async (rawInput) => {
    if (!user) {
      return { ok: false, error: 'Inicia sesión para guardar el registro SQDCP.' };
    }

    const parsed = sqdcpLogInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: formatZodError(parsed.error) };
    }

    const input = parsed.data;
    const asset = assets.find((a) => a.id === input.machineId);
    if (!asset) {
      return { ok: false, error: 'Máquina no encontrada en el catálogo activo.' };
    }

    const dept: Department = asset.department ?? user.department ?? activeDepartment ?? 'Maquinado';
    const slotKey = buildSqdcpSlotKey(input.machineId, input.workDate, input.shift);
    const existingLocal = await offlineDb.sqdcpLogs.get(slotKey);
    const nowIso = new Date().toISOString();
    const computedFpy = calculateSqdcpFpy(
      input.pallet1Pieces,
      input.pallet2Pieces,
      input.pallet1Scrap,
      input.pallet2Scrap
    );
    const empTag = normalizeSqdcpEmployeeTag(user.employeeNumber);

    // Online path: save authoritatively via server RPC (computes FPY + writes immutable audit_logs)
    if (syncService.isEffectivelyOnline() && isSupabaseConfigured) {
      const remote = await supabaseService.upsertSqdcpLog(input, user.sessionToken);
      if (remote.result.ok && remote.log) {
        const savedLog: SqdcpLog = { ...remote.log, synced: true };
        await offlineDb.transaction(
          'rw',
          [offlineDb.sqdcpLogs, offlineDb.pendingSqdcpLogs],
          async () => {
            await offlineDb.sqdcpLogs.put(savedLog);
            await offlineDb.pendingSqdcpLogs.delete(slotKey);
          }
        );
        await refreshFromCloud();
        await syncService.emitStatus();
        return {
          ok: true,
          log: savedLog,
          syncedToCloud: true,
          action: remote.action ?? (existingLocal ? 'UPDATE' : 'CREATE'),
        };
      }

      // Distinguish authoritative server validation/permission rejections from transient network issues
      const errMsg = remote.result.error || '';
      const isNetworkFailure =
        !navigator.onLine ||
        /failed to fetch|network|timeout|load failed|fetch/i.test(errMsg);
      if (!isNetworkFailure) {
        return {
          ok: false,
          error: errMsg || 'El servidor rechazó el registro SQDCP.',
        };
      }
    }

    // Offline-first fallback: persist in Dexie.js and queue for automatic sync upon Wi-Fi recovery
    const offlineLog: SqdcpLog = {
      id: existingLocal?.id ?? generateShortId('SQDCP'),
      slotKey,
      machineId: input.machineId,
      department: dept,
      workDate: input.workDate,
      shift: input.shift,
      operatorId: existingLocal?.operatorId ?? user.id,
      employeeNumber: existingLocal?.employeeNumber ?? empTag,
      safetyIncidents: input.safetyIncidents,
      pallet1Pieces: input.pallet1Pieces,
      pallet2Pieces: input.pallet2Pieces,
      pallet1Scrap: input.pallet1Scrap,
      pallet2Scrap: input.pallet2Scrap,
      fpyQualityPct: computedFpy,
      pallet1DowntimeMinutes: input.pallet1DowntimeMinutes,
      pallet2DowntimeMinutes: input.pallet2DowntimeMinutes,
      attendance: input.attendance,
      notesActions: input.notesActions,
      createdAt: existingLocal?.createdAt ?? nowIso,
      updatedAt: nowIso,
      synced: !isSupabaseConfigured,
    };

    const totalPieces = offlineLog.pallet1Pieces + (offlineLog.pallet2Pieces ?? 0);
    const totalScrap = offlineLog.pallet1Scrap + (offlineLog.pallet2Scrap ?? 0);

    await offlineDb.transaction(
      'rw',
      [offlineDb.sqdcpLogs, offlineDb.pendingSqdcpLogs],
      async () => {
        await offlineDb.sqdcpLogs.put(offlineLog);
        if (isSupabaseConfigured) {
          await offlineDb.pendingSqdcpLogs.put({
            id: slotKey,
            machineId: offlineLog.machineId,
            workDate: offlineLog.workDate,
            shift: offlineLog.shift,
            createdAt: makeQueueRevision(),
            payload: offlineLog,
          });
        }
      }
    );

    // Local-only dev mode (no Supabase): still record local audit log entry
    if (!isSupabaseConfigured) {
      await appendAuditLog({
        actionType: existingLocal ? 'UPDATE' : 'CREATE',
        entityType: 'sqdcp_log',
        entityId: offlineLog.id,
        department: dept,
        oldValue: existingLocal ?? null,
        newValue: {
          assetName: asset.name,
          workDate: offlineLog.workDate,
          shift: `Turno ${offlineLog.shift}`,
          employeeNumber: offlineLog.employeeNumber,
          safetyIncidents: offlineLog.safetyIncidents,
          pallet1Pieces: offlineLog.pallet1Pieces,
          pallet2Pieces: offlineLog.pallet2Pieces,
          pallet1Scrap: offlineLog.pallet1Scrap,
          pallet2Scrap: offlineLog.pallet2Scrap,
          fpyQualityPct: offlineLog.fpyQualityPct,
          pallet1DowntimeMinutes: offlineLog.pallet1DowntimeMinutes,
          pallet2DowntimeMinutes: offlineLog.pallet2DowntimeMinutes,
          attendance: offlineLog.attendance,
          notesActions: offlineLog.notesActions,
        },
        reason: `${existingLocal ? 'Registro SQDCP actualizado' : 'Registro SQDCP guardado'} — ${asset.name} (Turno ${offlineLog.shift}): ${totalPieces} pzs, ${totalScrap} scrap, FPY ${formatSqdcpFpy(offlineLog.fpyQualityPct)}`,
      });
    }

    await refreshFromDb();
    await syncService.emitStatus();

    return {
      ok: true,
      log: offlineLog,
      syncedToCloud: false,
      action: existingLocal ? 'UPDATE' : 'CREATE',
    };
  };

  const resetDemoData = async () => {
    setSimulatedOffline(false);
    syncService.setSimulatedOffline(false);
    await resetOfflineDatabase();
    await refreshFromDb();
    await syncService.emitStatus();
  };

  const weeklyData = useMemo<WeeklyCompliancePoint[]>(() => [], []);

  return (
    <GembaContext.Provider
      value={{
        isReady,
        isSupabaseEnabled: isSupabaseConfigured,
        profiles,
        assets,
        templates,
        tpmTemplates,
        findings,
        auditRuns,
        plantIncidents,
        machineNotes,
        machinePowerDowntimeLogs,
        sqdcpLogs,
        auditLogs,
        electronicSignatures,
        weeklyData,
        isOnline,
        isBrowserOnline: browserOnline,
        simulatedOffline,
        pendingSyncCount: syncSnapshot.totalPendingCount,
        pendingAuditsCount: syncSnapshot.pendingAuditsCount,
        pendingTicketsCount: syncSnapshot.pendingTicketsCount,
        pendingPlantIncidentsCount: syncSnapshot.pendingPlantIncidentsCount,
        pendingSqdcpLogsCount: syncSnapshot.pendingSqdcpLogsCount,
        isSyncing: syncSnapshot.isSyncing,
        lastSyncedAt: syncSnapshot.lastSyncedAt,
        toggleSimulatedOffline,
        syncNow,
        refreshFromCloud,
        recordAuditRun,
        deleteAuditRun,
        clearAuditHistory,
        createQuickTicket,
        updateFindingStatus,
        resolveFinding,
        cancelFinding,
        createPlantIncident,
        updatePlantIncidentStatus,
        resolvePlantIncident,
        completeMachineWarmup,
        addMachineNote,
        deleteMachineNote,
        saveSqdcpLog,
        updateAssetStatus,
        addAsset,
        deleteAsset,
        saveMachineChecklist,
        saveTemplate,
        deleteTemplate,
        saveTpmTemplate,
        duplicateTpmTemplate,
        deleteTpmTemplate,
        assignTemplateToMachines,
        createEmployeeProfile,
        updateEmployeeProfile,
        resetEmployeePassword,
        deleteEmployeeProfile,
        purgeArchivedPeriodMedia,
        resetDemoData,
      }}
    >
      {children}
    </GembaContext.Provider>
  );
};

export function useGemba(): GembaContextValue {
  const ctx = useContext(GembaContext);
  if (!ctx) {
    throw new Error('useGemba debe utilizarse dentro de GembaProvider');
  }
  return ctx;
}

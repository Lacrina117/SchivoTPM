import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Asset,
  AssetStatus,
  AuditRun,
  AuditTemplate,
  ChecklistItem,
  ChemicalStockStatus,
  Department,
  Finding,
  FindingStatus,
  PlantArea,
  PlantIncident,
  PlantIncidentStatus,
  PlantIncidentType,
  ShiftName,
  UserRole,
  WeeklyCompliancePoint,
} from '../types';
import {
  PLANT_INCIDENT_CATEGORIES,
  canUserReportPlantIncidents,
  canUserViewPlantIncidents,
  getChemicalIncidentImpact,
} from '../types/database';
import {
  AUDIT_TEMPLATES,
  CURRENT_OPERATOR,
  INITIAL_ASSETS,
  INITIAL_AUDIT_RUNS,
  INITIAL_FINDINGS,
} from '../data/mockData';
import { PLANT_OFFICIAL_NAME, type UserProfileRecord } from '../data/mockUsers';
import {
  ensureDatabaseSeeded,
  offlineDb,
  resetOfflineDatabase,
} from '../lib/offlineDb';
import { syncService, type SyncStatusSnapshot } from '../lib/syncService';
import { computeOfflineVerifier, isSupabaseConfigured, supabaseService } from '../lib/supabase';
import { getCurrentShiftBounds, getShiftHoursLabel } from '../utils/shiftHandoverCheck';
import { useAuth } from './AuthContext';

export interface ResolveTicketPayload {
  rootCause: string;
  afterPhotoDataUrl: string;
  resolvedBy?: string;
}

export interface QuickTicketPayload {
  assetId: string;
  category: Finding['category'];
  itemTitle: string;
  description: string;
  severity: Finding['severity'];
  photoDataUrl?: string;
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
}

interface GembaContextValue {
  isReady: boolean;
  isSupabaseEnabled: boolean;
  profiles: UserProfileRecord[];
  assets: Asset[];
  templates: AuditTemplate[];
  findings: Finding[];
  auditRuns: AuditRun[];
  plantIncidents: PlantIncident[];
  weeklyData: WeeklyCompliancePoint[];
  isOnline: boolean;
  isBrowserOnline: boolean;
  simulatedOffline: boolean;
  pendingSyncCount: number;
  pendingAuditsCount: number;
  pendingTicketsCount: number;
  pendingPlantIncidentsCount: number;
  isSyncing: boolean;
  lastSyncedAt: string;
  toggleSimulatedOffline: () => void;
  syncNow: () => Promise<void>;
  refreshFromCloud: () => Promise<void>;
  recordAuditRun: (run: Omit<AuditRun, 'id' | 'synced'>) => Promise<{
    savedRun: AuditRun;
    createdFindings: Finding[];
  }>;
  deleteAuditRun: (runId: string) => Promise<{ ok: boolean; error?: string }>;
  clearAuditHistory: (department?: Department) => Promise<{ ok: boolean; error?: string }>;
  createQuickTicket: (payload: QuickTicketPayload) => Promise<Finding | null>;
  updateFindingStatus: (
    findingId: string,
    status: FindingStatus,
    assignedTo?: string
  ) => Promise<void>;
  resolveFinding: (
    findingId: string,
    payload: ResolveTicketPayload
  ) => Promise<{ assetRestoredToOperational: boolean }>;
  createPlantIncident: (
    payload: CreatePlantIncidentPayload
  ) => Promise<{ ok: boolean; error?: string; incident?: PlantIncident }>;
  updatePlantIncidentStatus: (
    incidentId: string,
    status: Extract<PlantIncidentStatus, 'Activo' | 'En Atención'>
  ) => Promise<{ ok: boolean; error?: string }>;
  resolvePlantIncident: (
    incidentId: string,
    payload?: ResolvePlantIncidentPayload
  ) => Promise<{ ok: boolean; error?: string; incident?: PlantIncident }>;
  updateAssetStatus: (assetId: string, status: AssetStatus) => Promise<{ ok: boolean; error?: string }>;
  addAsset: (
    input: Pick<Asset, 'code' | 'name' | 'model' | 'area' | 'operator' | 'defaultTemplateId'> & {
      department?: Department;
    }
  ) => Promise<{ ok: boolean; error?: string; asset?: Asset }>;
  deleteAsset: (assetId: string) => Promise<{ ok: boolean; error?: string }>;
  saveMachineChecklist: (assetId: string, items: ChecklistItem[], checklistTitle?: string) => Promise<AuditTemplate | null>;
  saveTemplate: (template: AuditTemplate) => Promise<{ ok: boolean; error?: string }>;
  deleteTemplate: (templateId: string) => Promise<{ ok: boolean; error?: string }>;
  createEmployeeProfile: (payload: CreateEmployeePayload) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  updateEmployeeProfile: (payload: UpdateEmployeePayload) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  resetEmployeePassword: (employeeNumber: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  deleteEmployeeProfile: (employeeNumber: string) => Promise<{ ok: boolean; error?: string }>;
  resetDemoData: () => Promise<void>;
}

const GembaContext = createContext<GembaContextValue | null>(null);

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
  const [templates, setTemplates] = useState<AuditTemplate[]>(AUDIT_TEMPLATES);
  const [findings, setFindings] = useState<Finding[]>(INITIAL_FINDINGS);
  const [auditRuns, setAuditRuns] = useState<AuditRun[]>(INITIAL_AUDIT_RUNS);
  const [plantIncidents, setPlantIncidents] = useState<PlantIncident[]>([]);
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStatusSnapshot>({
    pendingAuditsCount: 0,
    pendingTicketsCount: 0,
    pendingPlantIncidentsCount: 0,
    totalPendingCount: 0,
    isSyncing: false,
    lastSyncedAt: 'Hace un momento',
    lastSyncSummary: null,
    backendMode: isSupabaseConfigured ? 'supabase' : 'local-fallback',
  });

  const isOnline = browserOnline && !simulatedOffline;

  const refreshFromDb = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const [dbProfiles, dbAssets, dbTemplates, dbFindings, dbRuns, dbPlantIncidents] =
      await Promise.all([
        offlineDb.profiles.toArray(),
        offlineDb.assets.toArray(),
        offlineDb.templates.toArray(),
        offlineDb.tickets.toArray(),
        offlineDb.auditHistory.toArray(),
        offlineDb.plantIncidents.toArray(),
      ]);

    // Ignore out-of-order stale reads if a newer refresh already started
    if (seq !== refreshSeqRef.current) return;

    const normalizedFindings = dbFindings.map((f) =>
      (f.status as string) === 'Cerrado' ? { ...f, status: 'Resuelto' as FindingStatus } : f
    );

    setProfiles(
      [...dbProfiles].sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber, 'es', { numeric: true }))
    );
    setAssets(dbAssets);
    setTemplates(dbTemplates);
    setFindings(
      [...normalizedFindings].sort((a, b) => {
        const diff = getFindingSortTime(b) - getFindingSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
    setAuditRuns(
      [...dbRuns].sort((a, b) => {
        const diff = getAuditRunSortTime(b) - getAuditRunSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
    setPlantIncidents(
      [...dbPlantIncidents].sort((a, b) => {
        const diff = getPlantIncidentSortTime(b) - getPlantIncidentSortTime(a);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
    );
  }, []);

  const refreshFromCloud = useCallback(async () => {
    if (!syncService.isEffectivelyOnline() || !isSupabaseConfigured) {
      await refreshFromDb();
      return;
    }

    // Drain any queued offline records FIRST so local plant records are never clobbered by stale cloud state
    const [pendingA, pendingT, pendingP] = await Promise.all([
      offlineDb.pendingAudits.count(),
      offlineDb.pendingTickets.count(),
      offlineDb.pendingPlantIncidents.count(),
    ]);
    if (pendingA > 0 || pendingT > 0 || pendingP > 0) {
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
        offlineDb.auditHistory,
        offlineDb.tickets,
        offlineDb.plantIncidents,
        offlineDb.pendingAudits,
        offlineDb.pendingTickets,
        offlineDb.pendingPlantIncidents,
      ],
      async () => {
        if (cloud.profiles && cloud.profiles.length > 0) {
          // Preserve salted SHA-256 offlineVerifier per device so tablets can still log in offline
          // without ever storing plaintext passwords in IndexedDB.
          const existingLocal = await offlineDb.profiles.toArray();
          const verifierByEmp = new Map<string, string>();
          for (const lp of existingLocal) {
            if (lp.offlineVerifier) {
              verifierByEmp.set(lp.employeeNumber, lp.offlineVerifier);
            }
          }
          const mergedProfiles = cloud.profiles.map((cp) => {
            const localVerifier = verifierByEmp.get(cp.employeeNumber);
            return localVerifier ? { ...cp, offlineVerifier: localVerifier } : cp;
          });
          await offlineDb.profiles.clear();
          await offlineDb.profiles.bulkPut(mergedProfiles);
        }
        if (cloud.assets) {
          await offlineDb.assets.clear();
          if (cloud.assets.length > 0) {
            await offlineDb.assets.bulkPut(cloud.assets);
          }
        }
        if (cloud.templates) {
          await offlineDb.templates.clear();
          if (cloud.templates.length > 0) {
            await offlineDb.templates.bulkPut(cloud.templates);
          }
        }
        if (cloud.auditRuns) {
          const pendingRunIds = new Set(
            (await offlineDb.pendingAudits.toArray()).map((p) => p.id)
          );
          const localPendingRuns = (await offlineDb.auditHistory.toArray()).filter((r) =>
            pendingRunIds.has(r.id)
          );
          await offlineDb.auditHistory.clear();
          if (cloud.auditRuns.length > 0) {
            await offlineDb.auditHistory.bulkPut(cloud.auditRuns);
          }
          if (localPendingRuns.length > 0) {
            await offlineDb.auditHistory.bulkPut(localPendingRuns);
          }
        }
        if (cloud.tickets) {
          const pendingTicketIds = new Set(
            (await offlineDb.pendingTickets.toArray()).map((p) => p.id)
          );
          const localPendingTickets = (await offlineDb.tickets.toArray()).filter((t) =>
            pendingTicketIds.has(t.id)
          );
          await offlineDb.tickets.clear();
          if (cloud.tickets.length > 0) {
            await offlineDb.tickets.bulkPut(cloud.tickets);
          }
          if (localPendingTickets.length > 0) {
            await offlineDb.tickets.bulkPut(localPendingTickets);
          }
        }
        if (cloud.plantIncidents) {
          const pendingIncidentIds = new Set(
            (await offlineDb.pendingPlantIncidents.toArray()).map((p) => p.id)
          );
          const localPendingIncidents = (await offlineDb.plantIncidents.toArray()).filter((i) =>
            pendingIncidentIds.has(i.id)
          );
          await offlineDb.plantIncidents.clear();
          if (cloud.plantIncidents.length > 0) {
            await offlineDb.plantIncidents.bulkPut(cloud.plantIncidents);
          }
          if (localPendingIncidents.length > 0) {
            await offlineDb.plantIncidents.bulkPut(localPendingIncidents);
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
        console.warn('[Schivo 360 init fallback]', err);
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
    if (!latest || latest.active === false) {
      if (cloudProfilesSyncedRef.current) {
        logout();
      }
      return;
    }
    const { password: _pwd, offlineVerifier: _ver, active: _act, ...safeUser } = latest;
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
    const savedRun: AuditRun = {
      ...runInput,
      id: runId,
      department: runInput.department ?? activeDepartment ?? 'Maquinado',
      createdAtIso: nowIso,
      synced: false,
    };

    const template = templates.find((t) => t.id === runInput.templateId);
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
          synced: false,
        });
      }
    });

    await offlineDb.transaction(
      'rw',
      [
        offlineDb.auditHistory,
        offlineDb.pendingAudits,
        offlineDb.tickets,
        offlineDb.pendingTickets,
        offlineDb.assets,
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
          // Respect existing unresolved tickets so a clean checklist never clears an active Red-Tag fault
          const assetTickets = await offlineDb.tickets
            .where('assetId')
            .equals(runInput.assetId)
            .toArray();
          const openTickets = assetTickets.filter(
            (t) => t.status !== 'Resuelto' && (t.status as string) !== 'Cerrado'
          );
          const hasAnyOpenCritical = hasCritical || openTickets.some((t) => t.severity === 'Critica');
          const hasAnyOpenNonCritical =
            hasMedium || runInput.noCumpleCount > 0 || openTickets.some((t) => t.severity !== 'Critica');

          let nextStatus: AssetStatus = 'Operativa';
          if (hasAnyOpenCritical) nextStatus = 'Con Falla';
          else if (hasAnyOpenNonCritical) nextStatus = 'Advertencia';

          const updatedAssetForSync: Asset = {
            ...existingAsset,
            status: nextStatus,
            lastAuditAt: nowLabel,
            lastCompliance: runInput.score,
            operator: user ? `${user.name} (#${user.employeeNumber})` : existingAsset.operator,
          };
          await offlineDb.assets.put(updatedAssetForSync);
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
      const updatedRun = (await offlineDb.auditHistory.get(savedRun.id)) ?? savedRun;
      return { savedRun: updatedRun, createdFindings };
    }

    return { savedRun, createdFindings };
  };

  const deleteAuditRun: GembaContextValue['deleteAuditRun'] = async (runId) => {
    if (!isSuperAdmin) {
      return { ok: false, error: 'Solo el Admin Principal puede eliminar auditorías del historial.' };
    }
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para eliminar auditorías del historial en la nube.',
      };
    }

    const existingRun = await offlineDb.auditHistory.get(runId);
    let updatedAsset: Asset | null = null;

    await offlineDb.transaction(
      'rw',
      [offlineDb.auditHistory, offlineDb.pendingAudits, offlineDb.assets],
      async () => {
        await offlineDb.auditHistory.delete(runId);
        await offlineDb.pendingAudits.delete(runId);

        if (existingRun?.assetId) {
          const remainingForAsset = (await offlineDb.auditHistory.toArray())
            .filter((r) => r.assetId === existingRun.assetId)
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
      const res = await supabaseService.deleteAuditRunRemote(runId);
      if (!res.ok) {
        await refreshFromCloud();
        return { ok: false, error: res.error };
      }
      if (updatedAsset) {
        await supabaseService.syncAsset(updatedAsset);
      }
    }

    await refreshFromDb();
    await syncService.emitStatus();
    return { ok: true };
  };

  const clearAuditHistory: GembaContextValue['clearAuditHistory'] = async (department) => {
    if (!isSuperAdmin) {
      return { ok: false, error: 'Solo el Admin Principal puede limpiar el historial de auditorías.' };
    }
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para limpiar el historial en la nube.',
      };
    }

    const resetAssets: Asset[] = [];
    await offlineDb.transaction(
      'rw',
      [offlineDb.auditHistory, offlineDb.pendingAudits, offlineDb.assets],
      async () => {
        if (department) {
          const runsToDelete = (await offlineDb.auditHistory.toArray()).filter(
            (r) => (r.department ?? 'Maquinado') === department
          );
          const idsToDelete = runsToDelete.map((r) => r.id);
          if (idsToDelete.length > 0) {
            await offlineDb.auditHistory.bulkDelete(idsToDelete);
            await offlineDb.pendingAudits.bulkDelete(idsToDelete);
          }
          const deptAssets = (await offlineDb.assets.toArray()).filter(
            (a) => (a.department ?? 'Maquinado') === department
          );
          for (const a of deptAssets) {
            const updated: Asset = {
              ...a,
              lastAuditAt: 'Sin recorrido',
              lastCompliance: 100,
            };
            await offlineDb.assets.put(updated);
            resetAssets.push(updated);
          }
        } else {
          await offlineDb.auditHistory.clear();
          await offlineDb.pendingAudits.clear();
          const allAssets = await offlineDb.assets.toArray();
          for (const a of allAssets) {
            const updated: Asset = {
              ...a,
              lastAuditAt: 'Sin recorrido',
              lastCompliance: 100,
            };
            await offlineDb.assets.put(updated);
            resetAssets.push(updated);
          }
        }
      }
    );

    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.clearAllAuditRunsRemote(department);
      if (!res.ok) {
        await refreshFromCloud();
        return { ok: false, error: res.error };
      }
      await Promise.all(resetAssets.map((a) => supabaseService.syncAsset(a)));
    }

    await refreshFromDb();
    await syncService.emitStatus();
    return { ok: true };
  };

  const createQuickTicket: GembaContextValue['createQuickTicket'] = async (payload) => {
    const asset = await offlineDb.assets.get(payload.assetId);
    if (!asset) return null;

    const nowLabel = formatNowTime();
    const nowIso = new Date().toISOString();
    const ticket: Finding = {
      id: generateShortId('AND'),
      assetId: asset.id,
      assetCode: asset.code,
      assetName: asset.name,
      area: asset.area,
      department: asset.department ?? activeDepartment ?? 'Maquinado',
      category: payload.category,
      itemTitle: payload.itemTitle,
      description: payload.description.trim(),
      severity: payload.severity,
      status: 'Abierto',
      photoDataUrl: payload.photoDataUrl,
      reportedBy: user ? `${user.name} (#${user.employeeNumber})` : CURRENT_OPERATOR.name,
      createdAt: nowLabel,
      createdAtIso: nowIso,
      assignedTo:
        payload.severity === 'Critica' ? 'Mantenimiento Urgente' : 'Equipo de Soporte',
      synced: false,
    };

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets],
      async () => {
        await offlineDb.tickets.put(ticket);
        await offlineDb.pendingTickets.put({
          id: ticket.id,
          assetId: ticket.assetId,
          severity: ticket.severity,
          createdAt: makeQueueRevision(),
          payload: ticket,
        });

        if (payload.severity === 'Critica') {
          await offlineDb.assets.put({ ...asset, status: 'Con Falla' });
        } else if (asset.status === 'Operativa') {
          await offlineDb.assets.put({ ...asset, status: 'Advertencia' });
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    return ticket;
  };

  const updateFindingStatus = async (
    findingId: string,
    status: FindingStatus,
    assignedTo?: string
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

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }
  };

  const resolveFinding: GembaContextValue['resolveFinding'] = async (findingId, payload) => {
    const existing = await offlineDb.tickets.get(findingId);
    if (!existing) return { assetRestoredToOperational: false };

    const nowLabel = formatNowTime();
    let responseMinutes = existing.responseMinutes;
    if (responseMinutes === undefined && existing.createdAtIso) {
      const startMs = Date.parse(existing.createdAtIso);
      if (!Number.isNaN(startMs)) {
        responseMinutes = Math.max(1, Math.round((Date.now() - startMs) / 60000));
      }
    }

    const resolvedTicket: Finding = {
      ...existing,
      status: 'Resuelto',
      rootCause: payload.rootCause.trim(),
      afterPhotoDataUrl: payload.afterPhotoDataUrl,
      resolvedAt: nowLabel,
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

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets],
      async () => {
        await offlineDb.tickets.put(resolvedTicket);
        await offlineDb.pendingTickets.put({
          id: resolvedTicket.id,
          assetId: resolvedTicket.assetId,
          severity: resolvedTicket.severity,
          createdAt: makeQueueRevision(),
          payload: resolvedTicket,
        });

        const assetTickets = await offlineDb.tickets
          .where('assetId')
          .equals(resolvedTicket.assetId)
          .toArray();

        const otherOpenTickets = assetTickets.filter(
          (t) =>
            t.id !== resolvedTicket.id &&
            t.status !== 'Resuelto' &&
            (t.status as string) !== 'Cerrado'
        );
        const hasOtherOpenCritical = otherOpenTickets.some((t) => t.severity === 'Critica');
        const hasOtherOpenNonCritical = otherOpenTickets.some((t) => t.severity !== 'Critica');

        const asset = await offlineDb.assets.get(resolvedTicket.assetId);
        // Only downgrade a 'Con Falla' machine when resolving a Critical ticket (avoids overriding manual fault lock)
        if (
          asset &&
          !hasOtherOpenCritical &&
          (asset.status !== 'Con Falla' || resolvedTicket.severity === 'Critica')
        ) {
          const nextStatus: AssetStatus = hasOtherOpenNonCritical ? 'Advertencia' : 'Operativa';
          if (asset.status !== nextStatus) {
            await offlineDb.assets.put({ ...asset, status: nextStatus });
            assetRestoredToOperational = nextStatus === 'Operativa';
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

    return { assetRestoredToOperational };
  };

  // =========================================================================
  // INCIDENCIAS GENERALES DE PLANTA (Offline Dexie + Supabase Sync)
  // =========================================================================

  const createPlantIncident: GembaContextValue['createPlantIncident'] = async (payload) => {
    if (!canUserReportPlantIncidents(user) || !user) {
      return {
        ok: false,
        error:
          'Solo los Líderes (Supervisores) de Maquinado o Calidad pueden reportar incidencias generales de planta.',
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
      department: user.department,
      shift: autoShift,
      reportedBy: `${user.name} (#${user.employeeNumber})`,
      reportedByEmployeeNumber: user.employeeNumber,
      notes: payload.notes?.trim() || undefined,
      photoDataUrl: payload.photoDataUrl,
      createdAt: nowLabel,
      createdAtIso: nowIso,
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

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    const latest = (await offlineDb.plantIncidents.get(incident.id)) ?? incident;
    return { ok: true, incident: latest };
  };

  const updatePlantIncidentStatus: GembaContextValue['updatePlantIncidentStatus'] = async (
    incidentId,
    status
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

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      await refreshFromDb();
    }

    const latest = (await offlineDb.plantIncidents.get(incidentId)) ?? resolvedIncident;
    return { ok: true, incident: latest };
  };

  const updateAssetStatus: GembaContextValue['updateAssetStatus'] = async (assetId, status) => {
    const previous = await offlineDb.assets.get(assetId);
    if (!previous) return { ok: false, error: 'Máquina no encontrada.' };
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para cambiar el estado de la máquina en la nube.',
      };
    }

    const updated: Asset = { ...previous, status };
    await offlineDb.assets.put(updated);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.syncAsset(updated);
      if (!res.ok) {
        await offlineDb.assets.put(previous);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'Error al actualizar estado en Supabase.' };
      }
    }
    await refreshFromDb();
    return { ok: true };
  };

  const addAsset: GembaContextValue['addAsset'] = async (input) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para registrar nuevas máquinas.',
      };
    }

    const normalizedCode = input.code.trim().toUpperCase();
    const slug = normalizedCode
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id = slug || `asset-${Date.now()}`;

    const existingAssets = await offlineDb.assets.toArray();
    const collision = existingAssets.find(
      (a) => a.id === id || a.code.trim().toUpperCase() === normalizedCode
    );
    if (collision) {
      return {
        ok: false,
        error: `Ya existe una máquina con código o identificador similar (${collision.code}).`,
      };
    }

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
      defaultTemplateId: input.defaultTemplateId || `machine-tpl-${id}`,
      operator: input.operator.trim() || 'Por asignar',
    };
    await offlineDb.assets.put(newAsset);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.syncAsset(newAsset);
      if (!res.ok) {
        await offlineDb.assets.delete(newAsset.id);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'Error al guardar la máquina en Supabase.' };
      }
    }
    await refreshFromDb();
    return { ok: true, asset: newAsset };
  };

  const deleteAsset: GembaContextValue['deleteAsset'] = async (assetId) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return {
        ok: false,
        error: 'Se requiere conexión a internet para eliminar máquinas.',
      };
    }

    const dedicatedTplId = `machine-tpl-${assetId}`;
    const prevAsset = await offlineDb.assets.get(assetId);
    const prevTpl = await offlineDb.templates.get(dedicatedTplId);

    await offlineDb.transaction('rw', [offlineDb.assets, offlineDb.templates], async () => {
      await offlineDb.assets.delete(assetId);
      await offlineDb.templates.delete(dedicatedTplId);
    });
    if (syncService.isEffectivelyOnline()) {
      const [assetRes] = await Promise.all([
        supabaseService.deleteAssetRemote(assetId),
        supabaseService.deleteTemplateRemote(dedicatedTplId),
      ]);
      if (!assetRes.ok) {
        await offlineDb.transaction('rw', [offlineDb.assets, offlineDb.templates], async () => {
          if (prevAsset) await offlineDb.assets.put(prevAsset);
          if (prevTpl) await offlineDb.templates.put(prevTpl);
        });
        await refreshFromDb();
        return { ok: false, error: assetRes.error ?? 'Error al eliminar máquina en Supabase.' };
      }
    }
    await refreshFromDb();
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
    const prevTpl = await offlineDb.templates.get(templateId);
    const machineTemplate: AuditTemplate = {
      id: templateId,
      name: checklistTitle?.trim() || `TPM / 5S — ${asset.name} (${asset.code})`,
      category: 'TPM',
      estimatedMinutes: Math.max(2, Math.ceil(items.length * 0.7)),
      frequency: 'Cada Turno',
      applicableAreas: [asset.area],
      items: items.map((it, idx) => ({
        ...it,
        order: idx + 1,
      })),
    };

    const updatedAsset: Asset = {
      ...asset,
      defaultTemplateId: templateId,
    };

    await offlineDb.transaction('rw', [offlineDb.templates, offlineDb.assets], async () => {
      await offlineDb.templates.put(machineTemplate);
      await offlineDb.assets.put(updatedAsset);
    });

    if (syncService.isEffectivelyOnline()) {
      const [tplRes, assetRes] = await Promise.all([
        supabaseService.syncTemplate(machineTemplate),
        supabaseService.syncAsset(updatedAsset),
      ]);
      if (!tplRes.ok || !assetRes.ok) {
        await offlineDb.transaction('rw', [offlineDb.templates, offlineDb.assets], async () => {
          if (prevTpl) await offlineDb.templates.put(prevTpl);
          else await offlineDb.templates.delete(templateId);
          await offlineDb.assets.put(asset);
        });
        await refreshFromDb();
        return null;
      }
    }

    await refreshFromDb();
    return machineTemplate;
  };

  const saveTemplate: GembaContextValue['saveTemplate'] = async (template) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para guardar plantillas.' };
    }
    const prevTpl = await offlineDb.templates.get(template.id);
    const normalized: AuditTemplate = {
      ...template,
      items: template.items.map((item, idx) => ({
        ...item,
        order: idx + 1,
      })),
    };
    await offlineDb.templates.put(normalized);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.syncTemplate(normalized);
      if (!res.ok) {
        if (prevTpl) await offlineDb.templates.put(prevTpl);
        else await offlineDb.templates.delete(normalized.id);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'Error al guardar plantilla en Supabase.' };
      }
    }
    await refreshFromDb();
    return { ok: true };
  };

  const deleteTemplate: GembaContextValue['deleteTemplate'] = async (templateId) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para eliminar plantillas.' };
    }
    const prevTpl = await offlineDb.templates.get(templateId);
    const affectedAssets: Asset[] = [];
    const prevAssets: Asset[] = [];
    await offlineDb.transaction('rw', [offlineDb.templates, offlineDb.assets], async () => {
      await offlineDb.templates.delete(templateId);
      const allAssets = await offlineDb.assets.toArray();
      for (const a of allAssets) {
        if (a.defaultTemplateId === templateId) {
          prevAssets.push(a);
          const updated = { ...a, defaultTemplateId: '' };
          await offlineDb.assets.put(updated);
          affectedAssets.push(updated);
        }
      }
    });
    if (syncService.isEffectivelyOnline()) {
      const [delRes] = await Promise.all([
        supabaseService.deleteTemplateRemote(templateId),
        ...affectedAssets.map((a) => supabaseService.syncAsset(a)),
      ]);
      if (!delRes.ok) {
        await offlineDb.transaction('rw', [offlineDb.templates, offlineDb.assets], async () => {
          if (prevTpl) await offlineDb.templates.put(prevTpl);
          for (const a of prevAssets) await offlineDb.assets.put(a);
        });
        await refreshFromDb();
        return { ok: false, error: delRes.error ?? 'Error al eliminar plantilla en Supabase.' };
      }
    }
    await refreshFromDb();
    return { ok: true };
  };

  const createEmployeeProfile: GembaContextValue['createEmployeeProfile'] = async (payload) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para dar de alta personal.' };
    }
    const cleanEmp = payload.employeeNumber.trim().replace(/^#/, '');
    const cleanPwd = payload.password.trim();
    if (!cleanEmp || !payload.name.trim()) {
      return { ok: false, error: 'Ingresa el número de empleado y nombre completo.' };
    }
    if (!cleanPwd || cleanPwd.length < 4) {
      return {
        ok: false,
        error: 'La contraseña es obligatoria para todo el personal (mínimo 4 caracteres).',
      };
    }

    const existing = await offlineDb.profiles.get(cleanEmp);
    if (existing) {
      return { ok: false, error: `Ya existe un empleado registrado con el número #${cleanEmp}.` };
    }

    const offlineVerifier = await computeOfflineVerifier(cleanEmp, cleanPwd);
    const record: UserProfileRecord = {
      id: `usr-${cleanEmp}`,
      employeeNumber: cleanEmp,
      name: payload.name.trim(),
      role: payload.role,
      title:
        payload.title?.trim() ||
        (payload.role === 'super_admin'
          ? 'Admin Principal'
          : payload.role === 'maquinista'
            ? `Operador de ${payload.department}`
            : `Supervisor / Líder de ${payload.department}`),
      shift: payload.shift,
      shiftHours: getShiftHoursLabel(payload.shift),
      department: payload.department,
      area: payload.area?.trim() || undefined,
      plant: PLANT_OFFICIAL_NAME,
      offlineVerifier,
      ...(isSupabaseConfigured ? {} : { password: cleanPwd }),
      active: true,
    };

    await offlineDb.profiles.put(record);
    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.upsertProfile(record, user?.sessionToken, cleanPwd);
      if (!syncRes.ok) {
        await offlineDb.profiles.delete(cleanEmp);
        await refreshFromDb();
        return {
          ok: false,
          error: syncRes.error ?? 'Error de conexión al guardar en Supabase.',
        };
      }
    }
    await refreshFromDb();
    return { ok: true, profile: record };
  };

  const updateEmployeeProfile: GembaContextValue['updateEmployeeProfile'] = async (payload) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para editar personal.' };
    }
    const existing = await offlineDb.profiles.get(payload.employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el usuario #${payload.employeeNumber}.` };
    }
    if (!payload.name.trim()) {
      return { ok: false, error: 'El nombre completo es obligatorio.' };
    }

    const { password: _legacyPwd, ...safeExisting } = existing;
    const updated: UserProfileRecord = {
      ...safeExisting,
      ...(isSupabaseConfigured ? {} : { password: _legacyPwd }),
      name: payload.name.trim(),
      role: payload.role,
      shift: payload.shift,
      shiftHours: getShiftHoursLabel(payload.shift),
      department: payload.department,
      area:
        payload.area !== undefined
          ? payload.area.trim() || undefined
          : existing.area,
      title:
        payload.title?.trim() ||
        (payload.role === 'super_admin'
          ? 'Admin Principal'
          : payload.role === 'maquinista'
            ? `Operador de ${payload.department}`
            : `Supervisor / Líder de ${payload.department}`),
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
    await refreshFromDb();
    return { ok: true, profile: updated };
  };

  const resetEmployeePassword: GembaContextValue['resetEmployeePassword'] = async (
    employeeNumber,
    newPassword
  ) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para restablecer contraseñas.' };
    }
    const cleanPwd = newPassword.trim();
    if (!cleanPwd || cleanPwd.length < 4) {
      return { ok: false, error: 'La nueva contraseña debe tener al menos 4 caracteres.' };
    }
    const existing = await offlineDb.profiles.get(employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el empleado #${employeeNumber}.` };
    }

    const offlineVerifier = await computeOfflineVerifier(employeeNumber, cleanPwd);
    const { password: _legacyPwd, ...safeExisting } = existing;
    const updated: UserProfileRecord = {
      ...safeExisting,
      offlineVerifier,
      ...(isSupabaseConfigured ? {} : { password: cleanPwd }),
    };
    await offlineDb.profiles.put(updated);

    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.resetProfilePassword(
        employeeNumber,
        cleanPwd,
        user?.sessionToken
      );
      if (!syncRes.ok) {
        await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return {
          ok: false,
          error: syncRes.error ?? 'Error de conexión al restablecer en Supabase.',
        };
      }
    }

    await refreshFromDb();
    return { ok: true };
  };

  const deleteEmployeeProfile: GembaContextValue['deleteEmployeeProfile'] = async (
    employeeNumber
  ) => {
    if (isSupabaseConfigured && !syncService.isEffectivelyOnline()) {
      return { ok: false, error: 'Se requiere conexión a internet para eliminar usuarios.' };
    }
    const existing = await offlineDb.profiles.get(employeeNumber);
    await offlineDb.profiles.delete(employeeNumber);
    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.deleteProfileRemote(employeeNumber, user?.sessionToken);
      if (!res.ok) {
        if (existing) await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return { ok: false, error: res.error ?? 'No se pudo eliminar el usuario en Supabase.' };
      }
    }
    await refreshFromDb();
    return { ok: true };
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
        findings,
        auditRuns,
        plantIncidents,
        weeklyData,
        isOnline,
        isBrowserOnline: browserOnline,
        simulatedOffline,
        pendingSyncCount: syncSnapshot.totalPendingCount,
        pendingAuditsCount: syncSnapshot.pendingAuditsCount,
        pendingTicketsCount: syncSnapshot.pendingTicketsCount,
        pendingPlantIncidentsCount: syncSnapshot.pendingPlantIncidentsCount,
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
        createPlantIncident,
        updatePlantIncidentStatus,
        resolvePlantIncident,
        updateAssetStatus,
        addAsset,
        deleteAsset,
        saveMachineChecklist,
        saveTemplate,
        deleteTemplate,
        createEmployeeProfile,
        updateEmployeeProfile,
        resetEmployeePassword,
        deleteEmployeeProfile,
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

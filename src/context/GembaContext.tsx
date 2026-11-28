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
import { isSupabaseConfigured, supabaseService } from '../lib/supabase';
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
  clearAuditHistory: () => Promise<{ ok: boolean; error?: string }>;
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
  updateAssetStatus: (assetId: string, status: AssetStatus) => Promise<void>;
  addAsset: (
    input: Pick<Asset, 'code' | 'name' | 'model' | 'area' | 'operator' | 'defaultTemplateId'>
  ) => Promise<Asset>;
  deleteAsset: (assetId: string) => Promise<void>;
  saveMachineChecklist: (assetId: string, items: ChecklistItem[], checklistTitle?: string) => Promise<AuditTemplate | null>;
  saveTemplate: (template: AuditTemplate) => Promise<void>;
  deleteTemplate: (templateId: string) => Promise<void>;
  createEmployeeProfile: (payload: CreateEmployeePayload) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  updateEmployeeProfile: (payload: UpdateEmployeePayload) => Promise<{ ok: boolean; error?: string; profile?: UserProfileRecord }>;
  resetEmployeePassword: (employeeNumber: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  deleteEmployeeProfile: (employeeNumber: string) => Promise<void>;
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
  const { user, isSuperAdmin, activeDepartment, syncActiveUserProfile } = useAuth();
  const [isReady, setIsReady] = useState(false);
  const lastPulledUserEmpRef = useRef<string | null>(null);
  const initialPullDoneRef = useRef(false);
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
    const [dbProfiles, dbAssets, dbTemplates, dbFindings, dbRuns, dbPlantIncidents] =
      await Promise.all([
        offlineDb.profiles.toArray(),
        offlineDb.assets.toArray(),
        offlineDb.templates.toArray(),
        offlineDb.tickets.toArray(),
        offlineDb.auditHistory.toArray(),
        offlineDb.plantIncidents.toArray(),
      ]);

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
          await offlineDb.profiles.clear();
          await offlineDb.profiles.bulkPut(cloud.profiles);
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

    await refreshFromDb();
    syncService.markCloudSynced();
  }, [refreshFromDb]);

  useEffect(() => {
    syncService.startAutoSync();

    const unsubscribe = syncService.subscribe((snapshot) => {
      setSyncSnapshot(snapshot);
      if (!snapshot.isSyncing) {
        void refreshFromDb();
      }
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

  // Pull fresh cloud data when switching accounts (skip duplicate pull right after initial boot)
  useEffect(() => {
    if (!user || !isReady) return;
    if (lastPulledUserEmpRef.current === null && initialPullDoneRef.current) {
      lastPulledUserEmpRef.current = user.employeeNumber;
      return;
    }
    if (lastPulledUserEmpRef.current !== user.employeeNumber) {
      lastPulledUserEmpRef.current = user.employeeNumber;
      void refreshFromCloud();
    }
  }, [user, isReady, refreshFromCloud]);

  // Keep active user session metadata aligned with latest cloud profiles
  useEffect(() => {
    if (!user || profiles.length === 0) return;
    const latest = profiles.find((p) => p.employeeNumber === user.employeeNumber);
    if (latest) {
      const { password: _pwd, active: _act, ...safeUser } = latest;
      syncActiveUserProfile(safeUser);
    }
  }, [profiles, user, syncActiveUserProfile]);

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
          responseMinutes: sev === 'Critica' ? 5 : 12,
          assignedTo: sev === 'Critica' ? 'Mantenimiento Urgente' : 'Pendiente asignar',
          synced: false,
        });
      }
    });

    let updatedAssetForSync: Asset | null = null;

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
        await offlineDb.auditHistory.put(savedRun);
        await offlineDb.pendingAudits.put({
          id: savedRun.id,
          assetId: savedRun.assetId,
          templateId: savedRun.templateId,
          createdAt: nowLabel,
          payload: savedRun,
        });

        for (const ticket of createdFindings) {
          await offlineDb.tickets.put(ticket);
          await offlineDb.pendingTickets.put({
            id: ticket.id,
            assetId: ticket.assetId,
            severity: ticket.severity,
            createdAt: nowLabel,
            payload: ticket,
          });
        }

        const existingAsset = await offlineDb.assets.get(runInput.assetId);
        if (existingAsset) {
          let nextStatus: AssetStatus = 'Operativa';
          if (hasCritical) nextStatus = 'Con Falla';
          else if (hasMedium || runInput.noCumpleCount > 0) nextStatus = 'Advertencia';

          updatedAssetForSync = {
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
      if (updatedAssetForSync) {
        await supabaseService.syncAsset(updatedAssetForSync);
      }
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

  const clearAuditHistory: GembaContextValue['clearAuditHistory'] = async () => {
    if (!isSuperAdmin) {
      return { ok: false, error: 'Solo el Admin Principal puede limpiar el historial de auditorías.' };
    }

    const resetAssets: Asset[] = [];
    await offlineDb.transaction(
      'rw',
      [offlineDb.auditHistory, offlineDb.pendingAudits, offlineDb.assets],
      async () => {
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
    );

    if (syncService.isEffectivelyOnline()) {
      const res = await supabaseService.clearAllAuditRunsRemote();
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
      responseMinutes: payload.severity === 'Critica' ? 4 : 10,
      assignedTo:
        payload.severity === 'Critica' ? 'Mantenimiento Urgente' : 'Equipo de Soporte',
      synced: false,
    };

    let updatedAsset: Asset | null = null;

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets],
      async () => {
        await offlineDb.tickets.put(ticket);
        await offlineDb.pendingTickets.put({
          id: ticket.id,
          assetId: ticket.assetId,
          severity: ticket.severity,
          createdAt: nowLabel,
          payload: ticket,
        });

        if (payload.severity === 'Critica') {
          updatedAsset = { ...asset, status: 'Con Falla' };
          await offlineDb.assets.put(updatedAsset);
        } else if (asset.status === 'Operativa') {
          updatedAsset = { ...asset, status: 'Advertencia' };
          await offlineDb.assets.put(updatedAsset);
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      if (updatedAsset) {
        await supabaseService.syncAsset(updatedAsset);
      }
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

    const updated: Finding = {
      ...existing,
      status,
      assignedTo: assignedTo ?? existing.assignedTo,
      synced: false,
    };

    await offlineDb.transaction('rw', [offlineDb.tickets, offlineDb.pendingTickets], async () => {
      await offlineDb.tickets.put(updated);
      await offlineDb.pendingTickets.put({
        id: updated.id,
        assetId: updated.assetId,
        severity: updated.severity,
        createdAt: updated.createdAt,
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
      synced: false,
    };

    let assetRestoredToOperational = false;
    let updatedAsset: Asset | null = null;

    await offlineDb.transaction(
      'rw',
      [offlineDb.tickets, offlineDb.pendingTickets, offlineDb.assets],
      async () => {
        await offlineDb.tickets.put(resolvedTicket);
        await offlineDb.pendingTickets.put({
          id: resolvedTicket.id,
          assetId: resolvedTicket.assetId,
          severity: resolvedTicket.severity,
          createdAt: resolvedTicket.createdAt,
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
        if (asset && !hasOtherOpenCritical) {
          const nextStatus: AssetStatus = hasOtherOpenNonCritical ? 'Advertencia' : 'Operativa';
          if (asset.status !== nextStatus) {
            updatedAsset = { ...asset, status: nextStatus };
            await offlineDb.assets.put(updatedAsset);
            assetRestoredToOperational = nextStatus === 'Operativa';
          }
        }
      }
    );

    await refreshFromDb();
    await syncService.emitStatus();

    if (syncService.isEffectivelyOnline()) {
      await syncService.syncPendingQueue('post-save');
      if (updatedAsset) {
        await supabaseService.syncAsset(updatedAsset);
      }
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
          createdAt: nowLabel,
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
          createdAt: updated.createdAt,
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
          createdAt: resolvedIncident.createdAt,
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

  const updateAssetStatus = async (assetId: string, status: AssetStatus) => {
    await offlineDb.assets.update(assetId, { status });
    const updated = await offlineDb.assets.get(assetId);
    if (updated && syncService.isEffectivelyOnline()) {
      await supabaseService.syncAsset(updated);
    }
    await refreshFromDb();
  };

  const addAsset: GembaContextValue['addAsset'] = async (input) => {
    const normalizedCode = input.code.trim().toUpperCase();
    const slug = normalizedCode
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id = slug || `asset-${Date.now()}`;
    const newAsset: Asset = {
      id,
      code: normalizedCode,
      name: input.name.trim(),
      model: input.model.trim() || 'Equipo Industrial CNC',
      area: input.area,
      department: activeDepartment ?? 'Maquinado',
      status: 'Operativa',
      lastAuditAt: 'Sin recorrido',
      lastCompliance: 100,
      defaultTemplateId: input.defaultTemplateId || `machine-tpl-${id}`,
      operator: input.operator.trim() || 'Por asignar',
    };
    await offlineDb.assets.put(newAsset);
    if (syncService.isEffectivelyOnline()) {
      await supabaseService.syncAsset(newAsset);
    }
    await refreshFromDb();
    return newAsset;
  };

  const deleteAsset = async (assetId: string) => {
    const dedicatedTplId = `machine-tpl-${assetId}`;
    await offlineDb.transaction('rw', [offlineDb.assets, offlineDb.templates], async () => {
      await offlineDb.assets.delete(assetId);
      await offlineDb.templates.delete(dedicatedTplId);
    });
    if (syncService.isEffectivelyOnline()) {
      await Promise.all([
        supabaseService.deleteAssetRemote(assetId),
        supabaseService.deleteTemplateRemote(dedicatedTplId),
      ]);
    }
    await refreshFromDb();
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
      await Promise.all([
        supabaseService.syncTemplate(machineTemplate),
        supabaseService.syncAsset(updatedAsset),
      ]);
    }

    await refreshFromDb();
    return machineTemplate;
  };

  const saveTemplate = async (template: AuditTemplate) => {
    const normalized: AuditTemplate = {
      ...template,
      items: template.items.map((item, idx) => ({
        ...item,
        order: idx + 1,
      })),
    };
    await offlineDb.templates.put(normalized);
    if (syncService.isEffectivelyOnline()) {
      await supabaseService.syncTemplate(normalized);
    }
    await refreshFromDb();
  };

  const deleteTemplate = async (templateId: string) => {
    const affectedAssets: Asset[] = [];
    await offlineDb.transaction('rw', [offlineDb.templates, offlineDb.assets], async () => {
      await offlineDb.templates.delete(templateId);
      const allAssets = await offlineDb.assets.toArray();
      for (const a of allAssets) {
        if (a.defaultTemplateId === templateId) {
          const updated = { ...a, defaultTemplateId: '' };
          await offlineDb.assets.put(updated);
          affectedAssets.push(updated);
        }
      }
    });
    if (syncService.isEffectivelyOnline()) {
      await Promise.all([
        supabaseService.deleteTemplateRemote(templateId),
        ...affectedAssets.map((a) => supabaseService.syncAsset(a)),
      ]);
    }
    await refreshFromDb();
  };

  const createEmployeeProfile: GembaContextValue['createEmployeeProfile'] = async (payload) => {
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
      password: cleanPwd,
      active: true,
    };

    await offlineDb.profiles.put(record);
    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.upsertProfile(record);
      if (!syncRes.ok) {
        await offlineDb.profiles.delete(cleanEmp);
        await refreshFromDb();
        return {
          ok: false,
          error: `No se pudo guardar en Supabase: ${syncRes.error ?? 'Error de conexión'}`,
        };
      }
    }
    await refreshFromDb();
    return { ok: true, profile: record };
  };

  const updateEmployeeProfile: GembaContextValue['updateEmployeeProfile'] = async (payload) => {
    const existing = await offlineDb.profiles.get(payload.employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el usuario #${payload.employeeNumber}.` };
    }
    if (!payload.name.trim()) {
      return { ok: false, error: 'El nombre completo es obligatorio.' };
    }

    const updated: UserProfileRecord = {
      ...existing,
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
      const syncRes = await supabaseService.upsertProfile(updated);
      if (!syncRes.ok) {
        await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return {
          ok: false,
          error: `No se pudo actualizar en Supabase: ${syncRes.error ?? 'Error de conexión'}`,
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
    const cleanPwd = newPassword.trim();
    if (!cleanPwd || cleanPwd.length < 4) {
      return { ok: false, error: 'La nueva contraseña debe tener al menos 4 caracteres.' };
    }
    const existing = await offlineDb.profiles.get(employeeNumber);
    if (!existing) {
      return { ok: false, error: `No se encontró el empleado #${employeeNumber}.` };
    }

    const updated: UserProfileRecord = { ...existing, password: cleanPwd };
    await offlineDb.profiles.put(updated);

    if (syncService.isEffectivelyOnline()) {
      const syncRes = await supabaseService.resetProfilePassword(employeeNumber, cleanPwd);
      if (!syncRes.ok) {
        await offlineDb.profiles.put(existing);
        await refreshFromDb();
        return {
          ok: false,
          error: `No se pudo restablecer en Supabase: ${syncRes.error ?? 'Error de conexión'}`,
        };
      }
    }

    await refreshFromDb();
    return { ok: true };
  };

  const deleteEmployeeProfile = async (employeeNumber: string) => {
    await offlineDb.profiles.delete(employeeNumber);
    if (syncService.isEffectivelyOnline()) {
      await supabaseService.deleteProfileRemote(employeeNumber);
    }
    await refreshFromDb();
  };

  const resetDemoData = async () => {
    setSimulatedOffline(false);
    syncService.setSimulatedOffline(false);
    await resetOfflineDatabase();
    await refreshFromDb();
    await syncService.emitStatus();
  };

  const weeklyData = useMemo<WeeklyCompliancePoint[]>(() => {
    if (assets.length === 0 && auditRuns.length === 0) return [];

    // Group real audit runs from the last 7 days by day label when timestamps exist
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

    const computeAreaAvg = (area: Asset['area']) => {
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

    return todayPoint['GROB 350'] > 0 || todayPoint['Nakamura-Tome'] > 0
      ? [todayPoint]
      : [];
  }, [assets, auditRuns]);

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

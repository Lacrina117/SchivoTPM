import { offlineDb, putTpmTemplateInDb } from './offlineDb';
import { isSupabaseConfigured, notifyLiveBoardRefresh, supabaseService } from './supabase';
import { safeLogger } from '../utils/safeLogger';

export interface SyncStatusSnapshot {
  pendingAuditsCount: number;
  pendingTicketsCount: number;
  pendingPlantIncidentsCount: number;
  pendingTpmTemplatesCount: number;
  pendingAssetLinksCount: number;
  pendingMachineNotesCount: number;
  pendingAuditLogsCount: number;
  pendingElectronicSignaturesCount: number;
  pendingSqdcpLogsCount: number;
  totalPendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string;
  lastSyncSummary: string | null;
  backendMode: 'supabase' | 'local-fallback';
}

type SyncListener = (snapshot: SyncStatusSnapshot) => void;

function formatClockNow(): string {
  const now = new Date();
  return `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

class OfflineSyncService {
  private listeners = new Set<SyncListener>();
  private isSyncing = false;
  private resyncRequested = false;
  private lastSyncedAt = 'En línea';
  private lastSyncSummary: string | null = null;
  private simulatedOffline = false;
  private initialized = false;

  markCloudSynced(): void {
    this.lastSyncedAt = formatClockNow();
    void this.emitStatus();
  }

  private handleBrowserOnline = () => {
    if (!this.simulatedOffline) {
      void this.syncPendingQueue('auto-online');
    } else {
      void this.emitStatus();
    }
  };

  startAutoSync(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;
    window.addEventListener('online', this.handleBrowserOnline);
  }

  stopAutoSync(): void {
    if (!this.initialized || typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleBrowserOnline);
    this.initialized = false;
  }

  setSimulatedOffline(offline: boolean): void {
    const wasOffline = this.simulatedOffline;
    this.simulatedOffline = offline;
    if (wasOffline && !offline && navigator.onLine) {
      void this.syncPendingQueue('reconnected');
    }
  }

  isEffectivelyOnline(): boolean {
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return browserOnline && !this.simulatedOffline;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    void this.emitStatus();
    return () => {
      this.listeners.delete(listener);
    };
  }

  async getSnapshot(): Promise<SyncStatusSnapshot> {
    const [
      pendingAuditsCount,
      pendingTicketsCount,
      pendingPlantIncidentsCount,
      pendingTpmTemplatesCount,
      pendingAssetLinksCount,
      pendingMachineNotesCount,
      pendingAuditLogsCount,
      pendingElectronicSignaturesCount,
      pendingSqdcpLogsCount,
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
    return {
      pendingAuditsCount,
      pendingTicketsCount,
      pendingPlantIncidentsCount,
      pendingTpmTemplatesCount,
      pendingAssetLinksCount,
      pendingMachineNotesCount,
      pendingAuditLogsCount,
      pendingElectronicSignaturesCount,
      pendingSqdcpLogsCount,
      totalPendingCount:
        pendingAuditsCount +
        pendingTicketsCount +
        pendingPlantIncidentsCount +
        pendingTpmTemplatesCount +
        pendingAssetLinksCount +
        pendingMachineNotesCount +
        pendingAuditLogsCount +
        pendingElectronicSignaturesCount +
        pendingSqdcpLogsCount,
      isSyncing: this.isSyncing,
      lastSyncedAt: this.lastSyncedAt,
      lastSyncSummary: this.lastSyncSummary,
      backendMode: isSupabaseConfigured ? 'supabase' : 'local-fallback',
    };
  }

  async emitStatus(): Promise<void> {
    const snapshot = await this.getSnapshot();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  /**
   * Drains pendingTpmTemplates, pendingAssetLinks, pendingAudits, pendingTickets, and
   * pendingPlantIncidents from IndexedDB when online.
   */
  async syncPendingQueue(
    trigger: 'manual' | 'auto-online' | 'reconnected' | 'post-save' = 'manual'
  ): Promise<number> {
    if (!this.isEffectivelyOnline()) {
      await this.emitStatus();
      return 0;
    }
    if (this.isSyncing) {
      this.resyncRequested = true;
      await this.emitStatus();
      return 0;
    }

    const [
      queuedTemplates,
      queuedAssetLinks,
      queuedAudits,
      queuedTickets,
      queuedPlantIncidents,
      queuedMachineNotes,
      queuedAuditLogs,
      queuedElectronicSignatures,
      queuedSqdcpLogs,
    ] = await Promise.all([
      offlineDb.pendingTpmTemplates.toArray(),
      offlineDb.pendingAssetLinks.toArray(),
      offlineDb.pendingAudits.toArray(),
      offlineDb.pendingTickets.toArray(),
      offlineDb.pendingPlantIncidents.toArray(),
      offlineDb.pendingMachineNotes.toArray(),
      offlineDb.pendingAuditLogs.toArray(),
      offlineDb.pendingElectronicSignatures.toArray(),
      offlineDb.pendingSqdcpLogs.toArray(),
    ]);

    const total =
      queuedTemplates.length +
      queuedAssetLinks.length +
      queuedAudits.length +
      queuedTickets.length +
      queuedPlantIncidents.length +
      queuedMachineNotes.length +
      queuedAuditLogs.length +
      queuedElectronicSignatures.length +
      queuedSqdcpLogs.length;
    if (total === 0) {
      await this.emitStatus();
      return 0;
    }

    this.isSyncing = true;
    await this.emitStatus();

    let needsResyncAfter = false;
    try {
      if (!isSupabaseConfigured) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, trigger === 'post-save' ? 250 : 500)
        );
      }

      // 1. Sync TPM templates FIRST so foreign keys on `assets.template_id` are valid
      const templateResults = await Promise.all(
        queuedTemplates.map(async (rec) => {
          try {
            if (rec.action === 'delete') {
              const res = await supabaseService.softDeleteTpmTemplateRemote(
                rec.id,
                rec.payload?.deletedBy || 'Supervisor',
                rec.payload?.deletionReason || 'Desactivación de plantilla TPM',
                rec.payload?.deletedAt || new Date().toISOString()
              );
              return {
                id: rec.id,
                queuedAt: rec.createdAt,
                action: rec.action,
                template: rec.payload,
                ok: res.ok,
              };
            }
            if (!rec.payload) {
              return {
                id: rec.id,
                queuedAt: rec.createdAt,
                action: rec.action,
                template: undefined,
                ok: true,
              };
            }
            const { template, result } = await supabaseService.syncTpmTemplate(rec.payload);
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              action: rec.action,
              template,
              ok: result.ok,
            };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncTpmTemplate isolated error]', rec.id, err);
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              action: rec.action,
              template: rec.payload,
              ok: false,
            };
          }
        })
      );

      for (const item of templateResults.filter((r) => r.ok)) {
        const currentPending = await offlineDb.pendingTpmTemplates.get(item.id);
        if (!currentPending || currentPending.createdAt === item.queuedAt) {
          if (item.template) {
            await putTpmTemplateInDb(item.template);
          }
          await offlineDb.pendingTpmTemplates.delete(item.id);
        } else {
          needsResyncAfter = true;
        }
      }

      // 2. Sync queued machine-template link / status / downtime updates
      const assetLinkResults = await Promise.all(
        queuedAssetLinks.map(async (rec) => {
          try {
            const res = await supabaseService.syncAsset(rec.payload);
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              ok: res.ok,
              downtimeStartedAt: res.downtimeStartedAt,
              activeFaultDescription: res.activeFaultDescription,
            };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncAsset isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, ok: false };
          }
        })
      );

      for (const item of assetLinkResults.filter((r) => r.ok)) {
        const currentPending = await offlineDb.pendingAssetLinks.get(item.id);
        if (!currentPending || currentPending.createdAt === item.queuedAt) {
          if (item.downtimeStartedAt !== undefined) {
            const localAsset = await offlineDb.assets.get(item.id);
            if (localAsset) {
              await offlineDb.assets.put({
                ...localAsset,
                downtimeStartedAt: item.downtimeStartedAt ?? undefined,
                activeFaultDescription:
                  item.activeFaultDescription !== undefined
                    ? (item.activeFaultDescription ?? undefined)
                    : localAsset.activeFaultDescription,
              });
            }
          }
          await offlineDb.pendingAssetLinks.delete(item.id);
        } else {
          needsResyncAfter = true;
        }
      }

      // 3. Sync audits, tickets, and plant incidents in parallel (isolated per-item so one bad record never blocks the rest)
      const auditResults = await Promise.all(
        queuedAudits.map(async (rec) => {
          try {
            const { run, result } = await supabaseService.syncAuditRun(rec.payload);
            return { id: rec.id, queuedAt: rec.createdAt, run, ok: result.ok };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncAuditRun isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, run: rec.payload, ok: false };
          }
        })
      );

      const ticketResults = await Promise.all(
        queuedTickets.map(async (rec) => {
          try {
            const { ticket, result } = await supabaseService.syncTicket(rec.payload);
            return { id: rec.id, queuedAt: rec.createdAt, ticket, ok: result.ok };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncTicket isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, ticket: rec.payload, ok: false };
          }
        })
      );

      const plantIncidentResults = await Promise.all(
        queuedPlantIncidents.map(async (rec) => {
          try {
            const { incident, result } = await supabaseService.syncPlantIncident(rec.payload);
            return { id: rec.id, queuedAt: rec.createdAt, incident, ok: result.ok };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncPlantIncident isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, incident: rec.payload, ok: false };
          }
        })
      );

      const machineNoteResults = await Promise.all(
        queuedMachineNotes.map(async (rec) => {
          try {
            if (rec.action === 'delete') {
              const res = await supabaseService.deleteMachineNoteRemote(rec.id);
              return {
                id: rec.id,
                queuedAt: rec.createdAt,
                action: rec.action,
                note: undefined,
                ok: res.ok,
              };
            }
            if (!rec.payload) {
              return {
                id: rec.id,
                queuedAt: rec.createdAt,
                action: rec.action,
                note: undefined,
                ok: true,
              };
            }
            const { note, result } = await supabaseService.syncMachineNote(rec.payload);
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              action: rec.action,
              note,
              ok: result.ok,
            };
          } catch (err) {
            safeLogger.warn('[Schivo 360 syncMachineNote isolated error]', rec.id, err);
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              action: rec.action,
              note: rec.payload,
              ok: false,
            };
          }
        })
      );

      const auditLogResults = await Promise.all(
        queuedAuditLogs.map(async (rec) => {
          try {
            const { entry, result } = await supabaseService.insertAuditLog(rec.payload);
            return { id: rec.id, queuedAt: rec.createdAt, entry, ok: result.ok };
          } catch (err) {
            safeLogger.warn('[Schivo 360 insertAuditLog isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, entry: rec.payload, ok: false };
          }
        })
      );

      const esigResults = await Promise.all(
        queuedElectronicSignatures.map(async (rec) => {
          try {
            const { sig, result } = await supabaseService.insertElectronicSignature(rec.payload);
            return { id: rec.id, queuedAt: rec.createdAt, sig, ok: result.ok };
          } catch (err) {
            safeLogger.warn('[Schivo 360 insertElectronicSignature isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, sig: rec.payload, ok: false };
          }
        })
      );

      const sqdcpResults = await Promise.all(
        queuedSqdcpLogs.map(async (rec) => {
          try {
            const p = rec.payload;
            const res = await supabaseService.upsertSqdcpLog({
              machineId: p.machineId,
              workDate: p.workDate,
              shift: p.shift,
              safetyIncidents: p.safetyIncidents,
              pallet1Pieces: p.pallet1Pieces,
              pallet2Pieces: p.pallet2Pieces,
              pallet1Scrap: p.pallet1Scrap,
              pallet2Scrap: p.pallet2Scrap,
              pallet1DowntimeMinutes: p.pallet1DowntimeMinutes,
              pallet2DowntimeMinutes: p.pallet2DowntimeMinutes,
              attendance: p.attendance,
              notesActions: p.notesActions,
            });
            return {
              id: rec.id,
              queuedAt: rec.createdAt,
              log: res.log ?? { ...p, synced: true },
              ok: res.result.ok,
            };
          } catch (err) {
            safeLogger.warn('[Schivo 360 upsertSqdcpLog isolated error]', rec.id, err);
            return { id: rec.id, queuedAt: rec.createdAt, log: rec.payload, ok: false };
          }
        })
      );

      const succeededAudits = auditResults.filter((a) => a.ok);
      const succeededTickets = ticketResults.filter((t) => t.ok);
      const succeededIncidents = plantIncidentResults.filter((p) => p.ok);
      const succeededTemplates = templateResults.filter((t) => t.ok);
      const succeededAssetLinks = assetLinkResults.filter((a) => a.ok);
      const succeededMachineNotes = machineNoteResults.filter((n) => n.ok);
      const succeededAuditLogs = auditLogResults.filter((l) => l.ok);
      const succeededEsigs = esigResults.filter((s) => s.ok);
      const succeededSqdcp = sqdcpResults.filter((s) => s.ok);

      await offlineDb.transaction(
        'rw',
        [
          offlineDb.pendingAudits,
          offlineDb.pendingTickets,
          offlineDb.pendingPlantIncidents,
          offlineDb.pendingMachineNotes,
          offlineDb.pendingAuditLogs,
          offlineDb.pendingElectronicSignatures,
          offlineDb.pendingSqdcpLogs,
          offlineDb.auditHistory,
          offlineDb.tickets,
          offlineDb.plantIncidents,
          offlineDb.machineNotes,
          offlineDb.auditLogs,
          offlineDb.electronicSignatures,
          offlineDb.sqdcpLogs,
        ],
        async () => {
          for (const item of succeededAudits) {
            const currentPending = await offlineDb.pendingAudits.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.auditHistory.put({ ...item.run, synced: true });
              await offlineDb.pendingAudits.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededTickets) {
            const currentPending = await offlineDb.pendingTickets.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.tickets.put({ ...item.ticket, synced: true });
              await offlineDb.pendingTickets.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededIncidents) {
            const currentPending = await offlineDb.pendingPlantIncidents.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.plantIncidents.put({ ...item.incident, synced: true });
              await offlineDb.pendingPlantIncidents.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededMachineNotes) {
            const currentPending = await offlineDb.pendingMachineNotes.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              if (item.action === 'upsert' && item.note) {
                await offlineDb.machineNotes.put({ ...item.note, synced: true });
              } else if (item.action === 'delete') {
                await offlineDb.machineNotes.delete(item.id);
              }
              await offlineDb.pendingMachineNotes.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededAuditLogs) {
            const currentPending = await offlineDb.pendingAuditLogs.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.auditLogs.put({ ...item.entry, synced: true });
              await offlineDb.pendingAuditLogs.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededEsigs) {
            const currentPending = await offlineDb.pendingElectronicSignatures.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.electronicSignatures.put({ ...item.sig, synced: true });
              await offlineDb.pendingElectronicSignatures.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }

          for (const item of succeededSqdcp) {
            const currentPending = await offlineDb.pendingSqdcpLogs.get(item.id);
            if (!currentPending || currentPending.createdAt === item.queuedAt) {
              await offlineDb.sqdcpLogs.put({ ...item.log, synced: true });
              await offlineDb.pendingSqdcpLogs.delete(item.id);
            } else {
              needsResyncAfter = true;
            }
          }
        }
      );

      // Push updated asset status/compliance for every machine affected by synced offline records
      const affectedAssetIds = new Set<string>([
        ...succeededAudits.map((a) => a.run.assetId),
        ...succeededTickets.map((t) => t.ticket.assetId),
      ]);
      if (affectedAssetIds.size > 0 && isSupabaseConfigured) {
        const localAssets = await Promise.all(
          [...affectedAssetIds].map((id) => offlineDb.assets.get(id))
        );
        await Promise.all(
          localAssets
            .filter((a): a is NonNullable<typeof a> => Boolean(a))
            .map(async (asset) => {
              const res = await supabaseService.syncAsset(asset);
              if (res.ok && res.downtimeStartedAt !== undefined) {
                const latest = await offlineDb.assets.get(asset.id);
                if (latest) {
                  await offlineDb.assets.put({
                    ...latest,
                    downtimeStartedAt: res.downtimeStartedAt ?? undefined,
                    activeFaultDescription:
                      res.activeFaultDescription !== undefined
                        ? (res.activeFaultDescription ?? undefined)
                        : latest.activeFaultDescription,
                  });
                }
              }
            })
        );
      }

      const syncedCount =
        succeededTemplates.length +
        succeededAssetLinks.length +
        succeededAudits.length +
        succeededTickets.length +
        succeededIncidents.length +
        succeededMachineNotes.length +
        succeededAuditLogs.length +
        succeededEsigs.length +
        succeededSqdcp.length;
      const failedCount = total - syncedCount;

      if (syncedCount > 0) {
        this.lastSyncedAt = formatClockNow();
        notifyLiveBoardRefresh();
      }
      this.lastSyncSummary =
        failedCount > 0
          ? `${syncedCount} sincronizado(s), ${failedCount} pendiente(s) por reintentar`
          : `${syncedCount} registro(s) sincronizados (${
              isSupabaseConfigured ? 'Supabase' : 'Local'
            })`;
      return syncedCount;
    } finally {
      this.isSyncing = false;
      const shouldDrainAgain = this.resyncRequested || needsResyncAfter;
      this.resyncRequested = false;
      await this.emitStatus();
      if (shouldDrainAgain && this.isEffectivelyOnline()) {
        void this.syncPendingQueue('post-save');
      }
    }
  }
}

export const syncService = new OfflineSyncService();

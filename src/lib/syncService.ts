import { offlineDb } from './offlineDb';
import { isSupabaseConfigured, supabaseService } from './supabase';

export interface SyncStatusSnapshot {
  pendingAuditsCount: number;
  pendingTicketsCount: number;
  pendingPlantIncidentsCount: number;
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
    const [pendingAuditsCount, pendingTicketsCount, pendingPlantIncidentsCount] =
      await Promise.all([
        offlineDb.pendingAudits.count(),
        offlineDb.pendingTickets.count(),
        offlineDb.pendingPlantIncidents.count(),
      ]);
    return {
      pendingAuditsCount,
      pendingTicketsCount,
      pendingPlantIncidentsCount,
      totalPendingCount: pendingAuditsCount + pendingTicketsCount + pendingPlantIncidentsCount,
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
   * Drains pendingAudits and pendingTickets from IndexedDB when online.
   * When VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are configured, uploads compressed
   * evidence photos to the `audit-evidence` Storage bucket and upserts records to Supabase.
   * Otherwise performs clean local fallback synchronization without breaking.
   */
  async syncPendingQueue(
    trigger: 'manual' | 'auto-online' | 'reconnected' | 'post-save' = 'manual'
  ): Promise<number> {
    if (this.isSyncing || !this.isEffectivelyOnline()) {
      await this.emitStatus();
      return 0;
    }

    const [queuedAudits, queuedTickets, queuedPlantIncidents] = await Promise.all([
      offlineDb.pendingAudits.toArray(),
      offlineDb.pendingTickets.toArray(),
      offlineDb.pendingPlantIncidents.toArray(),
    ]);

    const total =
      queuedAudits.length + queuedTickets.length + queuedPlantIncidents.length;
    if (total === 0) {
      await this.emitStatus();
      return 0;
    }

    this.isSyncing = true;
    await this.emitStatus();

    try {
      if (!isSupabaseConfigured) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, trigger === 'post-save' ? 300 : 550)
        );
      }

      const auditResults = await Promise.all(
        queuedAudits.map(async (rec) => {
          const { run, result } = await supabaseService.syncAuditRun(rec.payload);
          return { id: rec.id, run, ok: result.ok };
        })
      );

      const ticketResults = await Promise.all(
        queuedTickets.map(async (rec) => {
          const { ticket, result } = await supabaseService.syncTicket(rec.payload);
          return { id: rec.id, ticket, ok: result.ok };
        })
      );

      const plantIncidentResults = await Promise.all(
        queuedPlantIncidents.map(async (rec) => {
          const { incident, result } = await supabaseService.syncPlantIncident(rec.payload);
          return { id: rec.id, incident, ok: result.ok };
        })
      );

      const succeededAudits = auditResults.filter((a) => a.ok);
      const succeededTickets = ticketResults.filter((t) => t.ok);
      const succeededIncidents = plantIncidentResults.filter((p) => p.ok);

      await offlineDb.transaction(
        'rw',
        [
          offlineDb.pendingAudits,
          offlineDb.pendingTickets,
          offlineDb.pendingPlantIncidents,
          offlineDb.auditHistory,
          offlineDb.tickets,
          offlineDb.plantIncidents,
        ],
        async () => {
          for (const item of succeededAudits) {
            await offlineDb.auditHistory.put({ ...item.run, synced: true });
            await offlineDb.pendingAudits.delete(item.id);
          }

          for (const item of succeededTickets) {
            await offlineDb.tickets.put({ ...item.ticket, synced: true });
            await offlineDb.pendingTickets.delete(item.id);
          }

          for (const item of succeededIncidents) {
            await offlineDb.plantIncidents.put({ ...item.incident, synced: true });
            await offlineDb.pendingPlantIncidents.delete(item.id);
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
            .map((asset) => supabaseService.syncAsset(asset))
        );
      }

      const syncedCount =
        succeededAudits.length + succeededTickets.length + succeededIncidents.length;
      const failedCount = total - syncedCount;

      if (syncedCount > 0) {
        this.lastSyncedAt = formatClockNow();
      }
      this.lastSyncSummary =
        failedCount > 0
          ? `${syncedCount} sincronizado(s), ${failedCount} pendiente(s) por reintentar`
          : `${succeededAudits.length} auditoría(s), ${succeededTickets.length} ticket(s) y ${succeededIncidents.length} incidencia(s) sincronizados (${
              isSupabaseConfigured ? 'Supabase' : 'Local'
            })`;
      return syncedCount;
    } finally {
      this.isSyncing = false;
      await this.emitStatus();
    }
  }
}

export const syncService = new OfflineSyncService();

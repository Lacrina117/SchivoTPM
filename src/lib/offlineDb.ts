import Dexie, { type EntityTable } from 'dexie';
import type { Asset, AuditRun, AuditTemplate, Finding } from '../types';
import type { UserProfileRecord } from '../data/mockUsers';
import { INITIAL_SUPERVISOR_PROFILES } from '../data/mockUsers';

export interface PendingAuditRecord {
  id: string;
  assetId: string;
  templateId: string;
  createdAt: string;
  payload: AuditRun;
}

export interface PendingTicketRecord {
  id: string;
  assetId: string;
  severity: Finding['severity'];
  createdAt: string;
  payload: Finding;
}

class GembaOfflineDatabase extends Dexie {
  assets!: EntityTable<Asset, 'id'>;
  templates!: EntityTable<AuditTemplate, 'id'>;
  pendingAudits!: EntityTable<PendingAuditRecord, 'id'>;
  pendingTickets!: EntityTable<PendingTicketRecord, 'id'>;
  auditHistory!: EntityTable<AuditRun, 'id'>;
  tickets!: EntityTable<Finding, 'id'>;
  profiles!: EntityTable<UserProfileRecord, 'employeeNumber'>;

  constructor() {
    super('GembaFlowTPM_DB');
    this.version(1).stores({
      assets: 'id, &code, area, status',
      templates: 'id, category, name',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      auditHistory: 'id, assetId, completedAt, synced',
      tickets: 'id, assetId, severity, status, synced',
    });
    this.version(2).stores({
      assets: 'id, &code, area, status',
      templates: 'id, category, name',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      auditHistory: 'id, assetId, completedAt, synced',
      tickets: 'id, assetId, severity, status, synced',
      profiles: 'employeeNumber, id, role, shift',
    });
  }
}

export const offlineDb = new GembaOfflineDatabase();

const CLEAN_SLATE_KEY = 'schivo_production_clean_slate_v3';
let seedPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      // Purge any test handover records cached locally; real data is re-pulled from Supabase immediately
      const alreadyCleaned = localStorage.getItem(CLEAN_SLATE_KEY) === 'true';
      if (!alreadyCleaned) {
        await offlineDb.transaction(
          'rw',
          [
            offlineDb.assets,
            offlineDb.templates,
            offlineDb.pendingAudits,
            offlineDb.pendingTickets,
            offlineDb.auditHistory,
            offlineDb.tickets,
          ],
          async () => {
            await Promise.all([
              offlineDb.assets.clear(),
              offlineDb.templates.clear(),
              offlineDb.pendingAudits.clear(),
              offlineDb.pendingTickets.clear(),
              offlineDb.auditHistory.clear(),
              offlineDb.tickets.clear(),
            ]);
          }
        );
        localStorage.removeItem('schivo_shift_handover_ack_v1');
        localStorage.removeItem('schivo_hourly_notes_v1');
        localStorage.removeItem('schivo_supervision_followups_v1');
        localStorage.setItem(CLEAN_SLATE_KEY, 'true');
      }

      const profileCount = await offlineDb.profiles.count();
      if (profileCount === 0) {
        await offlineDb.profiles.bulkPut(INITIAL_SUPERVISOR_PROFILES);
      }
    })();
  }

  return seedPromise;
}

export async function resetOfflineDatabase(): Promise<void> {
  seedPromise = null;
  localStorage.removeItem(CLEAN_SLATE_KEY);
  await ensureDatabaseSeeded();
}

import Dexie, { type EntityTable } from 'dexie';
import type {
  Asset,
  AuditRun,
  AuditTemplate,
  Finding,
  PlantIncident,
  UserProfileRecord,
} from '../types/database';
import { INITIAL_USER_PROFILES } from '../data/mockUsers';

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

export interface PendingPlantIncidentRecord {
  id: string;
  type: PlantIncident['type'];
  severity: PlantIncident['severity'];
  createdAt: string;
  payload: PlantIncident;
}

class GembaOfflineDatabase extends Dexie {
  assets!: EntityTable<Asset, 'id'>;
  templates!: EntityTable<AuditTemplate, 'id'>;
  pendingAudits!: EntityTable<PendingAuditRecord, 'id'>;
  pendingTickets!: EntityTable<PendingTicketRecord, 'id'>;
  auditHistory!: EntityTable<AuditRun, 'id'>;
  tickets!: EntityTable<Finding, 'id'>;
  profiles!: EntityTable<UserProfileRecord, 'employeeNumber'>;
  plantIncidents!: EntityTable<PlantIncident, 'id'>;
  pendingPlantIncidents!: EntityTable<PendingPlantIncidentRecord, 'id'>;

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
    this.version(3).stores({
      assets: 'id, &code, area, status, department',
      templates: 'id, category, name',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department',
      tickets: 'id, assetId, severity, status, synced, department',
      profiles: 'employeeNumber, id, role, shift, department',
    });
    this.version(4).stores({
      assets: 'id, &code, area, status, department',
      templates: 'id, category, name',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department',
      tickets: 'id, assetId, severity, status, synced, department',
      profiles: 'employeeNumber, id, role, shift, department',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced',
      pendingPlantIncidents: 'id, type, severity, createdAt',
    });
  }
}

export const offlineDb = new GembaOfflineDatabase();

const CLEAN_SLATE_KEY = 'schivo_production_clean_slate_v3';
const PROFILES_SEED_V2_KEY = 'schivo_profiles_multidept_seed_v1';
let seedPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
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
            offlineDb.plantIncidents,
            offlineDb.pendingPlantIncidents,
          ],
          async () => {
            await Promise.all([
              offlineDb.assets.clear(),
              offlineDb.templates.clear(),
              offlineDb.pendingAudits.clear(),
              offlineDb.pendingTickets.clear(),
              offlineDb.auditHistory.clear(),
              offlineDb.tickets.clear(),
              offlineDb.plantIncidents.clear(),
              offlineDb.pendingPlantIncidents.clear(),
            ]);
          }
        );
        localStorage.removeItem('schivo_shift_handover_ack_v1');
        localStorage.removeItem('schivo_hourly_notes_v1');
        localStorage.removeItem('schivo_supervision_followups_v1');
        localStorage.setItem(CLEAN_SLATE_KEY, 'true');
      }

      const profileCount = await offlineDb.profiles.count();
      const seededMultiDept = localStorage.getItem(PROFILES_SEED_V2_KEY) === 'true';

      if (profileCount === 0 || !seededMultiDept) {
        const existingProfiles = await offlineDb.profiles.toArray();
        const existingNumbers = new Set(existingProfiles.map((p) => p.employeeNumber));
        const missingDefaults = INITIAL_USER_PROFILES.filter(
          (p) => !existingNumbers.has(p.employeeNumber)
        );
        if (missingDefaults.length > 0) {
          await offlineDb.profiles.bulkPut(missingDefaults);
        }
        // Normalize existing local profiles that lacked department or password
        for (const prof of existingProfiles) {
          if (!prof.department || !prof.password) {
            await offlineDb.profiles.put({
              ...prof,
              department: prof.department ?? 'Maquinado',
              password: prof.password || '1234',
            });
          }
        }
        localStorage.setItem(PROFILES_SEED_V2_KEY, 'true');
      }
    })();
  }

  return seedPromise;
}

export async function resetOfflineDatabase(): Promise<void> {
  seedPromise = null;
  localStorage.removeItem(CLEAN_SLATE_KEY);
  localStorage.removeItem(PROFILES_SEED_V2_KEY);
  await ensureDatabaseSeeded();
}

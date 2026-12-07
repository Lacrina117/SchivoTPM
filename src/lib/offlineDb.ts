import Dexie, { type EntityTable } from 'dexie';
import type {
  Asset,
  AuditLogEntry,
  AuditRun,
  AuditTemplate,
  ElectronicSignatureEntry,
  Finding,
  MachineMaintenanceNote,
  MachinePowerDowntimeLog,
  PlantIncident,
  SqdcpLog,
  TpmTemplate,
  TpmTemplateItem,
  UserProfileRecord,
} from '../types/database';
import {
  auditTemplateToTpmTemplate,
  tpmTemplateToAuditTemplate,
} from '../types/database';
import { INITIAL_TPM_TEMPLATES } from '../data/mockData';
import { INITIAL_USER_PROFILES } from '../data/mockUsers';

export type TpmTemplateRecord = Omit<TpmTemplate, 'items'>;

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

export interface PendingTpmTemplateRecord {
  id: string;
  action: 'upsert' | 'delete';
  createdAt: string;
  payload?: TpmTemplate;
}

export interface PendingAssetLinkRecord {
  id: string;
  createdAt: string;
  payload: Asset;
}

export interface PendingMachineNoteRecord {
  id: string;
  action: 'upsert' | 'delete';
  createdAt: string;
  payload?: MachineMaintenanceNote;
}

export interface PendingAuditLogRecord {
  id: string;
  createdAt: string;
  payload: AuditLogEntry;
}

export interface PendingElectronicSignatureRecord {
  id: string;
  createdAt: string;
  payload: ElectronicSignatureEntry;
}

export interface PendingSqdcpLogRecord {
  /** Uses deterministic slotKey `${machineId}|${workDate}|${shift}` so offline re-edits coalesce */
  id: string;
  machineId: string;
  workDate: string;
  shift: SqdcpLog['shift'];
  createdAt: string;
  payload: SqdcpLog;
}

class GembaOfflineDatabase extends Dexie {
  assets!: EntityTable<Asset, 'id'>;
  templates!: EntityTable<AuditTemplate, 'id'>;
  tpmTemplates!: EntityTable<TpmTemplateRecord, 'id'>;
  tpmTemplateItems!: EntityTable<TpmTemplateItem, 'id'>;
  pendingAudits!: EntityTable<PendingAuditRecord, 'id'>;
  pendingTickets!: EntityTable<PendingTicketRecord, 'id'>;
  pendingTpmTemplates!: EntityTable<PendingTpmTemplateRecord, 'id'>;
  pendingAssetLinks!: EntityTable<PendingAssetLinkRecord, 'id'>;
  auditHistory!: EntityTable<AuditRun, 'id'>;
  tickets!: EntityTable<Finding, 'id'>;
  profiles!: EntityTable<UserProfileRecord, 'employeeNumber'>;
  plantIncidents!: EntityTable<PlantIncident, 'id'>;
  pendingPlantIncidents!: EntityTable<PendingPlantIncidentRecord, 'id'>;
  machineNotes!: EntityTable<MachineMaintenanceNote, 'id'>;
  pendingMachineNotes!: EntityTable<PendingMachineNoteRecord, 'id'>;
  auditLogs!: EntityTable<AuditLogEntry, 'id'>;
  pendingAuditLogs!: EntityTable<PendingAuditLogRecord, 'id'>;
  electronicSignatures!: EntityTable<ElectronicSignatureEntry, 'id'>;
  pendingElectronicSignatures!: EntityTable<PendingElectronicSignatureRecord, 'id'>;
  machinePowerDowntimeLogs!: EntityTable<MachinePowerDowntimeLog, 'id'>;
  sqdcpLogs!: EntityTable<SqdcpLog, 'slotKey'>;
  pendingSqdcpLogs!: EntityTable<PendingSqdcpLogRecord, 'id'>;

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
    this.version(5).stores({
      assets: 'id, &code, area, status, department, templateId',
      templates: 'id, category, name, department',
      tpmTemplates: 'id, department, name, category, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department',
      tickets: 'id, assetId, severity, status, synced, department',
      profiles: 'employeeNumber, id, role, shift, department',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced',
      pendingPlantIncidents: 'id, type, severity, createdAt',
    });
    this.version(6).stores({
      assets: 'id, &code, area, status, department, templateId',
      templates: 'id, category, name, department',
      tpmTemplates: 'id, department, name, category, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department',
      tickets: 'id, assetId, severity, status, synced, department',
      profiles: 'employeeNumber, id, role, shift, department',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced',
      pendingPlantIncidents: 'id, type, severity, createdAt',
      machineNotes: 'id, assetId, department, noteType, createdAtIso, synced',
      pendingMachineNotes: 'id, action, createdAt',
    });
    this.version(7).stores({
      assets: 'id, &code, area, status, department, templateId, isActive',
      templates: 'id, category, name, department, isActive',
      tpmTemplates: 'id, department, name, category, documentCode, version, isActive, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department, isActive',
      tickets: 'id, assetId, severity, status, synced, department, isActive',
      profiles: 'employeeNumber, id, role, shift, department, active',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced, isActive',
      pendingPlantIncidents: 'id, type, severity, createdAt',
      machineNotes: 'id, assetId, department, noteType, createdAtIso, synced',
      pendingMachineNotes: 'id, action, createdAt',
      auditLogs: 'id, serverTimestamp, actorId, department, actionType, entityType, entityId, synced',
      pendingAuditLogs: 'id, createdAt',
    });
    this.version(8).stores({
      assets: 'id, &code, area, status, department, templateId, isActive',
      templates: 'id, category, name, department, isActive',
      tpmTemplates: 'id, department, name, category, documentCode, version, isActive, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department, isActive',
      tickets: 'id, assetId, severity, status, synced, department, isActive',
      profiles: 'employeeNumber, id, role, shift, department, active',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced, isActive',
      pendingPlantIncidents: 'id, type, severity, createdAt',
      machineNotes: 'id, assetId, department, noteType, createdAtIso, synced',
      pendingMachineNotes: 'id, action, createdAt',
      auditLogs: 'id, serverTimestamp, actorId, department, actionType, entityType, entityId, synced',
      pendingAuditLogs: 'id, createdAt',
      electronicSignatures: 'id, signedAt, signerEmployeeNumber, entityType, entityId, synced',
      pendingElectronicSignatures: 'id, createdAt',
    });
    this.version(9).stores({
      assets: 'id, &code, area, status, department, templateId, isActive, activePlantIncidentId',
      templates: 'id, category, name, department, isActive',
      tpmTemplates: 'id, department, name, category, documentCode, version, isActive, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department, isActive',
      tickets: 'id, assetId, severity, status, synced, department, isActive',
      profiles: 'employeeNumber, id, role, shift, department, active',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced, isActive',
      pendingPlantIncidents: 'id, type, severity, createdAt',
      machineNotes: 'id, assetId, department, noteType, createdAtIso, synced',
      pendingMachineNotes: 'id, action, createdAt',
      auditLogs: 'id, serverTimestamp, actorId, department, actionType, entityType, entityId, synced',
      pendingAuditLogs: 'id, createdAt',
      electronicSignatures: 'id, signedAt, signerEmployeeNumber, entityType, entityId, synced',
      pendingElectronicSignatures: 'id, createdAt',
      machinePowerDowntimeLogs:
        'id, plantIncidentId, machineId, department, outageStartedAt, warmupStatus, synced',
    });
    this.version(10).stores({
      assets: 'id, &code, area, status, department, templateId, isActive, activePlantIncidentId',
      templates: 'id, category, name, department, isActive',
      tpmTemplates: 'id, department, name, category, documentCode, version, isActive, updatedAt',
      tpmTemplateItems: 'id, templateId, orderIndex',
      pendingAudits: 'id, assetId, templateId, createdAt',
      pendingTickets: 'id, assetId, severity, createdAt',
      pendingTpmTemplates: 'id, action, createdAt',
      pendingAssetLinks: 'id, createdAt',
      auditHistory: 'id, assetId, completedAt, synced, department, isActive',
      tickets: 'id, assetId, severity, status, synced, department, isActive',
      profiles: 'employeeNumber, id, role, shift, department, active',
      plantIncidents: 'id, type, severity, status, department, shift, createdAtIso, synced, isActive',
      pendingPlantIncidents: 'id, type, severity, createdAt',
      machineNotes: 'id, assetId, department, noteType, createdAtIso, synced',
      pendingMachineNotes: 'id, action, createdAt',
      auditLogs: 'id, serverTimestamp, actorId, department, actionType, entityType, entityId, synced',
      pendingAuditLogs: 'id, createdAt',
      electronicSignatures: 'id, signedAt, signerEmployeeNumber, entityType, entityId, synced',
      pendingElectronicSignatures: 'id, createdAt',
      machinePowerDowntimeLogs:
        'id, plantIncidentId, machineId, department, outageStartedAt, warmupStatus, synced',
      sqdcpLogs: 'slotKey, id, machineId, department, workDate, shift, employeeNumber, synced',
      pendingSqdcpLogs: 'id, machineId, workDate, shift, createdAt',
    });
  }
}

export const offlineDb = new GembaOfflineDatabase();

export async function putTpmTemplateInDb(template: TpmTemplate): Promise<void> {
  const { items, ...header } = template;
  const normalizedItems: TpmTemplateItem[] = items.map((it, idx) => ({
    ...it,
    templateId: template.id,
    orderIndex: idx + 1,
  }));
  const fullNormalized: TpmTemplate = { ...header, items: normalizedItems };
  const auditMirror = tpmTemplateToAuditTemplate(fullNormalized);

  await offlineDb.transaction(
    'rw',
    [offlineDb.tpmTemplates, offlineDb.tpmTemplateItems, offlineDb.templates],
    async () => {
      await offlineDb.tpmTemplates.put(header);
      await offlineDb.tpmTemplateItems.where('templateId').equals(template.id).delete();
      if (normalizedItems.length > 0) {
        await offlineDb.tpmTemplateItems.bulkPut(normalizedItems);
      }
      await offlineDb.templates.put(auditMirror);
    }
  );
}

export async function deleteTpmTemplateFromDb(templateId: string): Promise<void> {
  await offlineDb.transaction(
    'rw',
    [offlineDb.tpmTemplates, offlineDb.tpmTemplateItems, offlineDb.templates],
    async () => {
      await offlineDb.tpmTemplates.delete(templateId);
      await offlineDb.tpmTemplateItems.where('templateId').equals(templateId).delete();
      await offlineDb.templates.delete(templateId);
    }
  );
}

export async function loadAllTpmTemplatesFromDb(): Promise<TpmTemplate[]> {
  const [headers, allItems, legacyTemplates] = await Promise.all([
    offlineDb.tpmTemplates.toArray(),
    offlineDb.tpmTemplateItems.toArray(),
    offlineDb.templates.toArray(),
  ]);

  const itemsByTpl = new Map<string, TpmTemplateItem[]>();
  for (const item of allItems) {
    const list = itemsByTpl.get(item.templateId) ?? [];
    list.push(item);
    itemsByTpl.set(item.templateId, list);
  }

  const resultMap = new Map<string, TpmTemplate>();
  for (const header of headers) {
    const sorted = [...(itemsByTpl.get(header.id) ?? [])].sort(
      (a, b) => a.orderIndex - b.orderIndex
    );
    resultMap.set(header.id, { ...header, items: sorted });
  }

  // Merge any legacy templates that haven't been mirrored to tpmTemplates yet
  for (const legacy of legacyTemplates) {
    if (!resultMap.has(legacy.id)) {
      resultMap.set(legacy.id, auditTemplateToTpmTemplate(legacy));
    }
  }

  return Array.from(resultMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

const CLEAN_SLATE_KEY = 'schivo_production_clean_slate_v3';
const OPERATIONAL_CLEAN_RESET_KEY = 'schivo360_clean_reset_v1';
const PROFILES_SEED_V2_KEY = 'schivo_profiles_multidept_seed_v1';
const STRIP_SENSITIVE_FIELDS_KEY = 'schivo_strip_sensitive_fields_v2';
const TPM_SAMPLE_SEED_KEY = 'schivo_tpm_templates_sample_v1';
let seedPromise: Promise<void> | null = null;

/**
 * Strips any legacy password, password_hash, offlineVerifier, or sessionToken fields
 * from Dexie.js `profiles` records so IndexedDB NEVER retains credentials or hashes.
 */
export async function scrubSensitiveCredentialsFromDexie(): Promise<void> {
  try {
    const cachedProfiles = await offlineDb.profiles.toArray();
    for (const prof of cachedProfiles) {
      const raw = prof as unknown as Record<string, unknown>;
      if (
        'password' in raw ||
        'password_hash' in raw ||
        'offlineVerifier' in raw ||
        'sessionToken' in raw
      ) {
        const {
          password: _p,
          password_hash: _ph,
          offlineVerifier: _ov,
          sessionToken: _st,
          ...safeProf
        } = raw;
        await offlineDb.profiles.put(safeProf as unknown as UserProfileRecord);
      }
    }
  } catch {
    // Ignore storage access errors during scrub
  }
}

/**
 * Clears all sensitive session/auth/draft state from browser memory on logout
 * while strictly preserving unsynced offline operational queues in Dexie.js.
 */
export async function clearSensitiveLocalSessionArtifacts(): Promise<void> {
  try {
    localStorage.removeItem('schivo_tpm_auth_user_v1');
    const draftKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('schivo_audit_draft_v1_')) {
        draftKeys.push(k);
      }
    }
    draftKeys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage cleanup errors
  }

  try {
    sessionStorage.clear();
  } catch {
    // Ignore sessionStorage cleanup errors
  }

  await scrubSensitiveCredentialsFromDexie();
}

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
            offlineDb.tpmTemplates,
            offlineDb.tpmTemplateItems,
            offlineDb.pendingAudits,
            offlineDb.pendingTickets,
            offlineDb.pendingTpmTemplates,
            offlineDb.pendingAssetLinks,
            offlineDb.auditHistory,
            offlineDb.tickets,
            offlineDb.plantIncidents,
            offlineDb.pendingPlantIncidents,
          ],
          async () => {
            await Promise.all([
              offlineDb.assets.clear(),
              offlineDb.templates.clear(),
              offlineDb.tpmTemplates.clear(),
              offlineDb.tpmTemplateItems.clear(),
              offlineDb.pendingAudits.clear(),
              offlineDb.pendingTickets.clear(),
              offlineDb.pendingTpmTemplates.clear(),
              offlineDb.pendingAssetLinks.clear(),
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

      // One-time pre-production operational cleanup across shop-floor devices:
      // Clears ONLY local operational records & pending offline sync queues so old test records
      // from tablets/phones NEVER re-sync into Supabase, while preserving profiles, assets & TPM templates.
      const alreadyResetOperational =
        localStorage.getItem(OPERATIONAL_CLEAN_RESET_KEY) === 'true';
      if (!alreadyResetOperational) {
        await offlineDb.transaction(
          'rw',
          [
            offlineDb.assets,
            offlineDb.auditHistory,
            offlineDb.pendingAudits,
            offlineDb.tickets,
            offlineDb.pendingTickets,
            offlineDb.plantIncidents,
            offlineDb.pendingPlantIncidents,
            offlineDb.machineNotes,
            offlineDb.pendingMachineNotes,
            offlineDb.auditLogs,
            offlineDb.pendingAuditLogs,
            offlineDb.electronicSignatures,
            offlineDb.pendingElectronicSignatures,
            offlineDb.pendingAssetLinks,
            offlineDb.pendingTpmTemplates,
          ],
          async () => {
            await Promise.all([
              offlineDb.auditHistory.clear(),
              offlineDb.pendingAudits.clear(),
              offlineDb.tickets.clear(),
              offlineDb.pendingTickets.clear(),
              offlineDb.plantIncidents.clear(),
              offlineDb.pendingPlantIncidents.clear(),
              offlineDb.machineNotes.clear(),
              offlineDb.pendingMachineNotes.clear(),
              offlineDb.auditLogs.clear(),
              offlineDb.pendingAuditLogs.clear(),
              offlineDb.electronicSignatures.clear(),
              offlineDb.pendingElectronicSignatures.clear(),
              offlineDb.pendingAssetLinks.clear(),
              offlineDb.pendingTpmTemplates.clear(),
            ]);

            const cachedAssets = await offlineDb.assets.toArray();
            if (cachedAssets.length > 0) {
              await offlineDb.assets.bulkPut(
                cachedAssets.map((a) => ({
                  ...a,
                  status: 'Operativa',
                  lastAuditAt: 'Sin recorrido',
                  lastCompliance: 100,
                  activeFaultDescription: undefined,
                  downtimeStartedAt: undefined,
                }))
              );
            }
          }
        );

        try {
          localStorage.removeItem('schivo_shift_handover_ack_v1');
          localStorage.removeItem('schivo_shift_handover_ack_v2');
          localStorage.removeItem('schivo_next_shift_entered_v2');
          localStorage.removeItem('schivo_hourly_notes_v1');
          localStorage.removeItem('schivo_supervision_followups_v1');
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i);
            if (k && k.startsWith('schivo_audit_draft_v1_')) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
        } catch {
          // Ignore storage cleanup errors
        }

        localStorage.setItem(OPERATIONAL_CLEAN_RESET_KEY, 'true');
      }

      // Zero Trust security scrub: strip any legacy passwords, hashes, verifiers or tokens in IndexedDB
      const alreadyStripped = localStorage.getItem(STRIP_SENSITIVE_FIELDS_KEY) === 'true';
      if (!alreadyStripped) {
        await scrubSensitiveCredentialsFromDexie();
        localStorage.setItem(STRIP_SENSITIVE_FIELDS_KEY, 'true');
      }

      // Migrate any existing legacy `templates` rows into `tpmTemplates` + `tpmTemplateItems`
      const [existingTpmCount, existingLegacyTemplates] = await Promise.all([
        offlineDb.tpmTemplates.count(),
        offlineDb.templates.toArray(),
      ]);

      if (existingTpmCount === 0 && existingLegacyTemplates.length > 0) {
        for (const legacy of existingLegacyTemplates) {
          await putTpmTemplateInDb(auditTemplateToTpmTemplate(legacy));
        }
      }

      const supabaseConfigured = Boolean(
        (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() &&
          (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()
      );

      // Seed sample TPM template ONLY in local offline dev mode (never inject mock templates when Supabase is configured)
      if (!supabaseConfigured) {
        const sampleSeeded = localStorage.getItem(TPM_SAMPLE_SEED_KEY) === 'true';
        if (!sampleSeeded) {
          const currentHeaders = await offlineDb.tpmTemplates.toArray();
          const existingIds = new Set(currentHeaders.map((t) => t.id));
          for (const sampleTpl of INITIAL_TPM_TEMPLATES) {
            if (!existingIds.has(sampleTpl.id)) {
              await putTpmTemplateInDb(sampleTpl);
            }
          }
          localStorage.setItem(TPM_SAMPLE_SEED_KEY, 'true');
        }
      }

      // Only seed demo/local profiles when running purely offline without Supabase configured
      if (!supabaseConfigured) {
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
          localStorage.setItem(PROFILES_SEED_V2_KEY, 'true');
        }
      }
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }

  return seedPromise;
}

export async function resetOfflineDatabase(): Promise<void> {
  seedPromise = null;
  localStorage.removeItem(CLEAN_SLATE_KEY);
  localStorage.removeItem(PROFILES_SEED_V2_KEY);
  localStorage.removeItem(TPM_SAMPLE_SEED_KEY);
  localStorage.removeItem('schivo_deleted_sample_tpls_v1');
  await ensureDatabaseSeeded();
}

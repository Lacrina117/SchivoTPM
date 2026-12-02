import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Asset,
  AuditActionType,
  AuditEntityType,
  AuditLogEntry,
  AuditRun,
  AuditTemplate,
  AuditTemplateSnapshotItem,
  AuthUser,
  ChecklistCategory,
  ChemicalStockStatus,
  Department,
  ElectronicSignatureEntry,
  Finding,
  MachineMaintenanceNote,
  MaintenanceNoteType,
  PlantArea,
  PlantIncident,
  PlantIncidentSeverity,
  PlantIncidentStatus,
  PlantIncidentType,
  ShiftName,
  TpmTemplate,
  TpmTemplateItem,
  UserProfileRecord,
  UserRole,
} from '../types/database';
import {
  DEPARTMENTS,
  PLANT_AREAS,
  auditTemplateToTpmTemplate,
  isAssetStopped,
  tpmTemplateToAuditTemplate,
} from '../types/database';
import { INITIAL_USER_PROFILES, PLANT_OFFICIAL_NAME } from '../data/mockUsers';
import { ensureDatabaseSeeded, offlineDb } from './offlineDb';
import { getShiftHoursLabel } from '../utils/shiftHandoverCheck';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const EVIDENCE_BUCKET = 'audit-evidence';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseAnonKey && supabaseUrl.startsWith('http')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

function normalizeDepartment(raw: unknown): Department {
  if (typeof raw === 'string' && (DEPARTMENTS as string[]).includes(raw)) {
    return raw as Department;
  }
  return 'Maquinado';
}

function normalizePlantArea(raw: unknown): PlantArea {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === 'Tornos CNC') return 'Nakamura-Tome';
    if (trimmed.length > 0) return trimmed;
  }
  return 'GROB 350';
}

function normalizeOptionalArea(raw: unknown): PlantArea | undefined {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed === 'Tornos CNC') return 'Nakamura-Tome';
    return trimmed;
  }
  return undefined;
}

async function dataUrlToBlob(dataUrl: string): Promise<{ blob: Blob; ext: string }> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const mime = blob.type || 'image/jpeg';
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  return { blob, ext };
}

export function extractEvidenceStoragePath(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
  const marker = `/storage/v1/object/public/${EVIDENCE_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = url.slice(idx + marker.length).split('?')[0];
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    decoded = rawPath;
  }
  const normalized = decoded.replace(/^\/+/, '');
  const lower = normalized.toLowerCase();
  // STRICT ISO PROTECTION: Never extract or allow deleting TPM template reference photos or traversal paths!
  if (
    !normalized ||
    lower.startsWith('tpm-references/') ||
    lower.includes('/tpm-references/') ||
    normalized.includes('..')
  ) {
    return null;
  }
  return normalized;
}

export async function uploadEvidencePhoto(
  dataUrl: string | undefined,
  folderPath: string
): Promise<string | undefined> {
  if (!dataUrl) return undefined;
  if (!supabase || !dataUrl.startsWith('data:')) {
    return dataUrl;
  }

  try {
    const { blob, ext } = await dataUrlToBlob(dataUrl);
    const fileName = `${folderPath}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error } = await supabase.storage
      .from(EVIDENCE_BUCKET)
      .upload(fileName, blob, {
        contentType: blob.type || 'image/jpeg',
        cacheControl: '3600',
        upsert: true,
      });

    if (error) {
      console.warn('[Schivo 360 Storage fallback]', error.message);
      return dataUrl;
    }

    const { data } = supabase.storage.from(EVIDENCE_BUCKET).getPublicUrl(fileName);
    return data?.publicUrl || dataUrl;
  } catch (err) {
    console.warn('[Schivo 360 Storage fallback]', err);
    return dataUrl;
  }
}

export interface RemoteSyncResult {
  mode: 'supabase' | 'local-fallback';
  ok: boolean;
  error?: string;
}

/**
 * Computes a salted SHA-256 verifier for offline login fallback on shop-floor tablets
 * when Wi-Fi is temporarily unavailable. Plaintext passwords are NEVER persisted locally.
 */
export async function computeOfflineVerifier(
  employeeNumber: string,
  password: string
): Promise<string> {
  const input = `schivo360:offline:v1:${employeeNumber.trim().replace(/^#/, '')}:${password.trim()}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic non-plaintext digest for non-secure LAN HTTP contexts
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb:${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

function mapProfileRow(row: Record<string, unknown>): UserProfileRecord {
  const role = ((row.role as UserRole) || 'maquinista') as UserRole;
  const shift: ShiftName = row.shift === 'Turno Noche' ? 'Turno Noche' : 'Turno Día';
  const department = normalizeDepartment(row.department);
  const isProfileActive = row.active !== false && row.is_active !== false;
  return {
    id: String(row.id),
    employeeNumber: String(row.employee_number),
    name: String(row.full_name),
    role,
    title: String(
      row.title ||
        (role === 'super_admin'
          ? 'Admin Principal'
          : role === 'maquinista'
            ? 'Operador / Maquinista'
            : 'Supervisor / Líder')
    ),
    shift,
    shiftHours: getShiftHoursLabel(shift),
    department,
    area: normalizeOptionalArea(row.area),
    plant: PLANT_OFFICIAL_NAME,
    active: isProfileActive,
    isActive: isProfileActive,
  };
}

export const supabaseService = {
  isConfigured: () => isSupabaseConfigured,

  async syncAuditRun(run: AuditRun): Promise<{ run: AuditRun; result: RemoteSyncResult }> {
    if (!supabase) {
      return { run, result: { mode: 'local-fallback', ok: true } };
    }

    try {
      const uploadedAnswers = await Promise.all(
        run.answers.map(async (ans) => {
          if (!ans.photoDataUrl) return ans;
          const uploadedUrl = await uploadEvidencePhoto(
            ans.photoDataUrl,
            `audits/${run.assetCode}/${run.id}`
          );
          return { ...ans, photoDataUrl: uploadedUrl };
        })
      );

      const enrichedRun: AuditRun = {
        ...run,
        department: run.department ?? 'Maquinado',
        answers: uploadedAnswers,
        synced: true,
      };

      const baseAuditPayload = {
        id: enrichedRun.id,
        asset_id: enrichedRun.assetId,
        asset_code: enrichedRun.assetCode,
        asset_name: enrichedRun.assetName,
        area: enrichedRun.area,
        department: enrichedRun.department,
        template_id: enrichedRun.templateId,
        template_name: enrichedRun.templateName,
        category: enrichedRun.category,
        operator_name: enrichedRun.operatorName,
        operator_employee_number: enrichedRun.operatorEmployeeNumber ?? null,
        shift: enrichedRun.shift,
        started_at: enrichedRun.startedAt,
        completed_at: enrichedRun.completedAt,
        duration_seconds: enrichedRun.durationSeconds,
        score: enrichedRun.score,
        cumple_count: enrichedRun.cumpleCount,
        no_cumple_count: enrichedRun.noCumpleCount,
        na_count: enrichedRun.naCount,
        answers: enrichedRun.answers,
        ...(enrichedRun.createdAtIso ? { created_at: enrichedRun.createdAtIso } : {}),
      };

      let { error } = await supabase.from('audit_runs').upsert({
        ...baseAuditPayload,
        document_code: enrichedRun.documentCode ?? null,
        template_version: enrichedRun.templateVersion ?? null,
        template_snapshot: enrichedRun.templateSnapshot ?? null,
        is_active: enrichedRun.isActive !== false,
        deleted_at: enrichedRun.deletedAt ?? null,
        deleted_by: enrichedRun.deletedBy ?? null,
        deletion_reason: enrichedRun.deletionReason ?? null,
        evidence_archived: Boolean(enrichedRun.evidenceArchived),
        archive_reference: enrichedRun.archiveReference ?? null,
        archived_at: enrichedRun.archivedAt ?? null,
        archived_by: enrichedRun.archivedBy ?? null,
      });

      if (
        error &&
        /document_code|template_version|template_snapshot|is_active|deleted_at|evidence_archived|archive_reference|column/i.test(
          error.message
        )
      ) {
        const retry = await supabase.from('audit_runs').upsert(baseAuditPayload);
        error = retry.error;
      }

      if (error) {
        console.warn('[Schivo 360 audit_runs sync error]', error.message);
        return {
          run: { ...run, answers: uploadedAnswers, synced: false },
          result: { mode: 'supabase', ok: false, error: error.message },
        };
      }

      return { run: enrichedRun, result: { mode: 'supabase', ok: true } };
    } catch (err) {
      return {
        run: { ...run, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error de red Supabase',
        },
      };
    }
  },

  async syncTicket(ticket: Finding): Promise<{ ticket: Finding; result: RemoteSyncResult }> {
    if (!supabase) {
      return { ticket, result: { mode: 'local-fallback', ok: true } };
    }

    try {
      const [beforeUrl, afterUrl] = await Promise.all([
        uploadEvidencePhoto(ticket.photoDataUrl, `tickets/${ticket.assetCode}/${ticket.id}/before`),
        uploadEvidencePhoto(
          ticket.afterPhotoDataUrl,
          `tickets/${ticket.assetCode}/${ticket.id}/after`
        ),
      ]);

      const enrichedTicket: Finding = {
        ...ticket,
        department: ticket.department ?? 'Maquinado',
        photoDataUrl: beforeUrl,
        afterPhotoDataUrl: afterUrl,
        synced: true,
      };

      const baseTicketPayload = {
        id: enrichedTicket.id,
        audit_run_id: enrichedTicket.auditRunId ?? null,
        asset_id: enrichedTicket.assetId,
        asset_code: enrichedTicket.assetCode,
        asset_name: enrichedTicket.assetName,
        area: enrichedTicket.area,
        department: enrichedTicket.department,
        category: enrichedTicket.category,
        item_title: enrichedTicket.itemTitle,
        description: enrichedTicket.description,
        severity: enrichedTicket.severity,
        status: enrichedTicket.status,
        before_photo_url: enrichedTicket.photoDataUrl ?? null,
        after_photo_url: enrichedTicket.afterPhotoDataUrl ?? null,
        root_cause: enrichedTicket.rootCause ?? null,
        resolved_at: enrichedTicket.resolvedAt ?? null,
        resolved_by: enrichedTicket.resolvedBy ?? null,
        reported_by: enrichedTicket.reportedBy,
        assigned_to: enrichedTicket.assignedTo ?? null,
        created_at_label: enrichedTicket.createdAt,
        response_minutes: enrichedTicket.responseMinutes ?? null,
        ...(enrichedTicket.createdAtIso ? { created_at: enrichedTicket.createdAtIso } : {}),
      };

      let { error } = await supabase.from('tickets').upsert({
        ...baseTicketPayload,
        resolved_at_iso: enrichedTicket.resolvedAtIso ?? null,
        stopped_machine: Boolean(
          enrichedTicket.stoppedMachine ?? enrichedTicket.severity === 'Critica'
        ),
        is_active: enrichedTicket.isActive !== false,
        deleted_at: enrichedTicket.deletedAt ?? null,
        deleted_by: enrichedTicket.deletedBy ?? null,
        deletion_reason: enrichedTicket.deletionReason ?? null,
        evidence_archived: Boolean(enrichedTicket.evidenceArchived),
        archive_reference: enrichedTicket.archiveReference ?? null,
        archived_at: enrichedTicket.archivedAt ?? null,
        archived_by: enrichedTicket.archivedBy ?? null,
      });

      if (
        error &&
        /resolved_at_iso|stopped_machine|is_active|deleted_at|evidence_archived|archive_reference|column/i.test(
          error.message
        )
      ) {
        const retry = await supabase.from('tickets').upsert(baseTicketPayload);
        error = retry.error;
      }

      if (error) {
        console.warn('[Schivo 360 tickets sync error]', error.message);
        return {
          ticket: { ...ticket, photoDataUrl: beforeUrl, afterPhotoDataUrl: afterUrl, synced: false },
          result: { mode: 'supabase', ok: false, error: error.message },
        };
      }

      return { ticket: enrichedTicket, result: { mode: 'supabase', ok: true } };
    } catch (err) {
      return {
        ticket: { ...ticket, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error de red Supabase',
        },
      };
    }
  },

  async syncPlantIncident(
    incident: PlantIncident
  ): Promise<{ incident: PlantIncident; result: RemoteSyncResult }> {
    if (!supabase) {
      return { incident, result: { mode: 'local-fallback', ok: true } };
    }

    try {
      const uploadedPhotoUrl = await uploadEvidencePhoto(
        incident.photoDataUrl,
        `plant-incidents/${incident.department}/${incident.id}`
      );

      const enrichedIncident: PlantIncident = {
        ...incident,
        photoDataUrl: uploadedPhotoUrl,
        synced: true,
      };

      const baseIncidentPayload = {
        id: enrichedIncident.id,
        type: enrichedIncident.type,
        title: enrichedIncident.title,
        operational_impact: enrichedIncident.operationalImpact,
        severity: enrichedIncident.severity,
        status: enrichedIncident.status,
        chemical_status: enrichedIncident.chemicalStatus ?? null,
        chemical_name: enrichedIncident.chemicalName ?? null,
        department: enrichedIncident.department,
        shift: enrichedIncident.shift,
        reported_by: enrichedIncident.reportedBy,
        reported_by_employee_number: enrichedIncident.reportedByEmployeeNumber ?? null,
        notes: enrichedIncident.notes ?? null,
        photo_url: enrichedIncident.photoDataUrl ?? null,
        created_at_label: enrichedIncident.createdAt,
        attended_at_label: enrichedIncident.attendedAt ?? null,
        attended_at: enrichedIncident.attendedAtIso ?? null,
        attended_by: enrichedIncident.attendedBy ?? null,
        resolved_at_label: enrichedIncident.resolvedAt ?? null,
        resolved_at: enrichedIncident.resolvedAtIso ?? null,
        resolved_by: enrichedIncident.resolvedBy ?? null,
        resolution_notes: enrichedIncident.resolutionNotes ?? null,
        duration_seconds: enrichedIncident.durationSeconds ?? null,
        duration_minutes: enrichedIncident.durationMinutes ?? null,
        created_at: enrichedIncident.createdAtIso,
      };

      let { error } = await supabase.from('plant_incidents').upsert({
        ...baseIncidentPayload,
        is_active: enrichedIncident.isActive !== false,
        deleted_at: enrichedIncident.deletedAt ?? null,
        deleted_by: enrichedIncident.deletedBy ?? null,
        deletion_reason: enrichedIncident.deletionReason ?? null,
        evidence_archived: Boolean(enrichedIncident.evidenceArchived),
        archive_reference: enrichedIncident.archiveReference ?? null,
        archived_at: enrichedIncident.archivedAt ?? null,
        archived_by: enrichedIncident.archivedBy ?? null,
      });

      if (
        error &&
        /is_active|deleted_at|evidence_archived|archive_reference|column/i.test(error.message)
      ) {
        const retry = await supabase.from('plant_incidents').upsert(baseIncidentPayload);
        error = retry.error;
      }

      if (error) {
        console.warn('[Schivo 360 plant_incidents sync error]', error.message);
        return {
          incident: { ...incident, photoDataUrl: uploadedPhotoUrl, synced: false },
          result: { mode: 'supabase', ok: false, error: error.message },
        };
      }

      return { incident: enrichedIncident, result: { mode: 'supabase', ok: true } };
    } catch (err) {
      return {
        incident: { ...incident, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error de red Supabase',
        },
      };
    }
  },

  async syncAsset(
    asset: Asset,
    options?: { useServerDowntimeNow?: boolean }
  ): Promise<RemoteSyncResult & { downtimeStartedAt?: string | null; activeFaultDescription?: string | null }> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    const resolvedTemplateId = (asset.templateId || asset.defaultTemplateId || '').trim();
    const stopped = isAssetStopped(asset);
    const basePayload = {
      id: asset.id,
      code: asset.code,
      name: asset.name,
      model: asset.model,
      area: asset.area,
      department: asset.department ?? 'Maquinado',
      status: asset.status,
      last_audit_at: asset.lastAuditAt,
      last_compliance: asset.lastCompliance,
      default_template_id: resolvedTemplateId,
      operator: asset.operator,
    };
    try {
      const { data, error } = await supabase
        .from('assets')
        .upsert({
          ...basePayload,
          template_id: resolvedTemplateId || null,
          active_fault_description: stopped ? (asset.activeFaultDescription?.trim() || null) : null,
          downtime_started_at: stopped
            ? options?.useServerDowntimeNow
              ? null
              : (asset.downtimeStartedAt ?? null)
            : null,
          is_active: asset.isActive !== false,
          deleted_at: asset.deletedAt ?? null,
          deleted_by: asset.deletedBy ?? null,
          deletion_reason: asset.deletionReason ?? null,
        })
        .select('downtime_started_at, active_fault_description')
        .maybeSingle();
      if (error) {
        if (
          /template_id|active_fault_description|downtime_started_at|is_active|deleted_at|column|foreign key|violates/i.test(
            error.message
          )
        ) {
          const retry = await supabase.from('assets').upsert(basePayload);
          if (!retry.error) return { mode: 'supabase', ok: true };
          return { mode: 'supabase', ok: false, error: retry.error.message };
        }
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return {
        mode: 'supabase',
        ok: true,
        downtimeStartedAt: data?.downtime_started_at ? String(data.downtime_started_at) : null,
        activeFaultDescription: data?.active_fault_description
          ? String(data.active_fault_description)
          : null,
      };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error Supabase assets',
      };
    }
  },

  /** ISO 13485 Soft Delete — ZERO physical DELETE on machines/assets */
  async softDeleteAssetRemote(
    assetId: string,
    deletedBy: string,
    deletionReason: string,
    deletedAt: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase
        .from('assets')
        .update({
          is_active: false,
          deleted_at: deletedAt,
          deleted_by: deletedBy,
          deletion_reason: deletionReason,
        })
        .eq('id', assetId);
      if (error) {
        if (/is_active|deleted_at|column/i.test(error.message)) {
          return { mode: 'local-fallback', ok: true };
        }
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al desactivar máquina en Supabase',
      };
    }
  },

  async syncTpmTemplate(
    template: TpmTemplate
  ): Promise<{ template: TpmTemplate; result: RemoteSyncResult }> {
    if (!supabase) return { template, result: { mode: 'local-fallback', ok: true } };
    try {
      const nowIso = new Date().toISOString();
      const uploadedItems: TpmTemplateItem[] = await Promise.all(
        template.items.map(async (item, idx) => {
          let refUrl = item.referenceImageUrl;
          if (refUrl && refUrl.startsWith('data:') && !refUrl.startsWith('data:image/svg+xml')) {
            refUrl = await uploadEvidencePhoto(
              refUrl,
              `tpm-references/${template.id}/${item.id}`
            );
          }
          return {
            ...item,
            templateId: template.id,
            orderIndex: idx + 1,
            referenceImageUrl: refUrl,
            updatedAt: nowIso,
          };
        })
      );

      const enrichedTemplate: TpmTemplate = {
        ...template,
        updatedAt: nowIso,
        items: uploadedItems,
      };

      const baseTplHeader = {
        id: enrichedTemplate.id,
        name: enrichedTemplate.name,
        description: enrichedTemplate.description ?? null,
        department: enrichedTemplate.department,
        category: enrichedTemplate.category,
        estimated_minutes: enrichedTemplate.estimatedMinutes,
        frequency: enrichedTemplate.frequency,
        applicable_areas: enrichedTemplate.applicableAreas,
        created_by: enrichedTemplate.createdBy ?? null,
        updated_at: nowIso,
      };

      let { error: headerErr } = await supabase.from('tpm_templates').upsert({
        ...baseTplHeader,
        document_code: enrichedTemplate.documentCode || 'FOR-TPM-01',
        version: enrichedTemplate.version >= 1 ? enrichedTemplate.version : 1,
        updated_reason: enrichedTemplate.updatedReason ?? null,
        is_active: enrichedTemplate.isActive !== false,
        deleted_at: enrichedTemplate.deletedAt ?? null,
        deleted_by: enrichedTemplate.deletedBy ?? null,
        deletion_reason: enrichedTemplate.deletionReason ?? null,
      });

      if (headerErr && /document_code|version|updated_reason|is_active|deleted_at|column/i.test(headerErr.message)) {
        const retry = await supabase.from('tpm_templates').upsert(baseTplHeader);
        headerErr = retry.error;
      }

      const tableMissing = Boolean(
        headerErr && /relation|does not exist|schema cache|tpm_templates/i.test(headerErr.message)
      );

      if (!headerErr) {
        // Sync relational tpm_template_items cleanly
        const { error: delErr } = await supabase
          .from('tpm_template_items')
          .delete()
          .eq('template_id', enrichedTemplate.id);

        if (delErr) {
          console.warn('[Schivo 360 tpm_template_items delete]', delErr.message);
        }

        if (uploadedItems.length > 0) {
          const { error: itemsErr } = await supabase.from('tpm_template_items').upsert(
            uploadedItems.map((it, idx) => ({
              id: it.id,
              template_id: enrichedTemplate.id,
              order_index: idx + 1,
              title: it.title,
              description: it.description ?? '',
              question: it.question ?? null,
              category_tag: it.categoryTag || enrichedTemplate.category || 'TPM',
              critical_safety: Boolean(it.criticalSafety),
              reference_image_url: it.referenceImageUrl ?? null,
              updated_at: nowIso,
            }))
          );
          if (itemsErr) {
            return {
              template: enrichedTemplate,
              result: { mode: 'supabase', ok: false, error: itemsErr.message },
            };
          }
        }
      } else if (!tableMissing) {
        return {
          template: enrichedTemplate,
          result: { mode: 'supabase', ok: false, error: headerErr.message },
        };
      }

      // Mirror to legacy `templates` table so older clients / queries stay synchronized
      const auditMirror = tpmTemplateToAuditTemplate(enrichedTemplate);
      const baseLegacyPayload = {
        id: auditMirror.id,
        name: auditMirror.name,
        category: auditMirror.category,
        estimated_minutes: auditMirror.estimatedMinutes,
        frequency: auditMirror.frequency,
        applicable_areas: auditMirror.applicableAreas,
        items: auditMirror.items,
      };
      let { error: legacyErr } = await supabase.from('templates').upsert({
        ...baseLegacyPayload,
        document_code: auditMirror.documentCode ?? 'FOR-TPM-01',
        version: auditMirror.version ?? 1,
        updated_reason: auditMirror.updatedReason ?? null,
        is_active: auditMirror.isActive !== false,
        deleted_at: auditMirror.deletedAt ?? null,
        deleted_by: auditMirror.deletedBy ?? null,
        deletion_reason: auditMirror.deletionReason ?? null,
      });
      if (legacyErr && /document_code|version|updated_reason|is_active|deleted_at|column/i.test(legacyErr.message)) {
        const retry = await supabase.from('templates').upsert(baseLegacyPayload);
        legacyErr = retry.error;
      }
      if (tableMissing && legacyErr) {
        return {
          template: enrichedTemplate,
          result: { mode: 'supabase', ok: false, error: legacyErr.message },
        };
      }

      return { template: enrichedTemplate, result: { mode: 'supabase', ok: true } };
    } catch (err) {
      return {
        template,
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error Supabase tpm_templates',
        },
      };
    }
  },

  /** ISO 13485 Soft Delete — ZERO physical DELETE on templates */
  async softDeleteTpmTemplateRemote(
    templateId: string,
    deletedBy: string,
    deletionReason: string,
    deletedAt: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    const patch = {
      is_active: false,
      deleted_at: deletedAt,
      deleted_by: deletedBy,
      deletion_reason: deletionReason,
    };
    try {
      const [tpmRes, legacyRes] = await Promise.all([
        supabase.from('tpm_templates').update(patch).eq('id', templateId),
        supabase.from('templates').update(patch).eq('id', templateId),
      ]);
      const tpmMissingOrNoCol = Boolean(
        tpmRes.error &&
          /relation|does not exist|schema cache|tpm_templates|is_active|column/i.test(
            tpmRes.error.message
          )
      );
      if (tpmRes.error && !tpmMissingOrNoCol) {
        return { mode: 'supabase', ok: false, error: tpmRes.error.message };
      }
      const legacyNoCol = Boolean(
        legacyRes.error && /is_active|column/i.test(legacyRes.error.message)
      );
      if (tpmMissingOrNoCol && legacyRes.error && !legacyNoCol) {
        return { mode: 'supabase', ok: false, error: legacyRes.error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al desactivar plantilla en Supabase',
      };
    }
  },

  async syncTemplate(template: AuditTemplate): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    const { result } = await this.syncTpmTemplate(auditTemplateToTpmTemplate(template));
    return result;
  },

  /** Append-only immutable ISO 13485 audit log insert (NEVER update or delete) */
  async insertAuditLog(
    entry: AuditLogEntry
  ): Promise<{ entry: AuditLogEntry; result: RemoteSyncResult }> {
    if (!supabase) {
      return { entry: { ...entry, synced: true }, result: { mode: 'local-fallback', ok: true } };
    }
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .insert({
          id: entry.id,
          actor_id: entry.actorId,
          actor_name: entry.actorName,
          actor_role: entry.actorRole,
          department: entry.department,
          action_type: entry.actionType,
          entity_type: entry.entityType,
          entity_id: entry.entityId,
          old_value: entry.oldValue,
          new_value: entry.newValue,
          reason: entry.reason,
        })
        .select('server_timestamp')
        .maybeSingle();

      if (error) {
        // Duplicate primary key means already recorded in immutable log -> treat as synced
        if (/duplicate key|unique constraint|23505/i.test(error.message)) {
          return { entry: { ...entry, synced: true }, result: { mode: 'supabase', ok: true } };
        }
        if (/relation|does not exist|schema cache|audit_logs/i.test(error.message)) {
          return { entry: { ...entry, synced: true }, result: { mode: 'local-fallback', ok: true } };
        }
        return {
          entry: { ...entry, synced: false },
          result: { mode: 'supabase', ok: false, error: error.message },
        };
      }

      return {
        entry: {
          ...entry,
          serverTimestamp: data?.server_timestamp
            ? String(data.server_timestamp)
            : entry.serverTimestamp,
          synced: true,
        },
        result: { mode: 'supabase', ok: true },
      };
    } catch (err) {
      return {
        entry: { ...entry, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error al insertar audit_logs',
        },
      };
    }
  },

  /** Append-only immutable 21 CFR Part 11 electronic signature insert */
  async insertElectronicSignature(
    sig: ElectronicSignatureEntry
  ): Promise<{ sig: ElectronicSignatureEntry; result: RemoteSyncResult }> {
    if (!supabase) {
      return { sig: { ...sig, synced: true }, result: { mode: 'local-fallback', ok: true } };
    }
    try {
      const { data, error } = await supabase
        .from('electronic_signatures')
        .insert({
          id: sig.id,
          signer_employee_number: sig.signerEmployeeNumber,
          signer_name: sig.signerName,
          signer_role: sig.signerRole,
          department: sig.department,
          meaning: sig.meaning,
          entity_type: sig.entityType,
          entity_id: sig.entityId,
          archive_reference: sig.archiveReference ?? null,
          verification_method: sig.verificationMethod,
          record_hash: sig.recordHash ?? null,
        })
        .select('signed_at')
        .maybeSingle();

      if (error) {
        if (/duplicate key|unique constraint|23505/i.test(error.message)) {
          return { sig: { ...sig, synced: true }, result: { mode: 'supabase', ok: true } };
        }
        if (/relation|does not exist|schema cache|electronic_signatures/i.test(error.message)) {
          return { sig: { ...sig, synced: true }, result: { mode: 'local-fallback', ok: true } };
        }
        return {
          sig: { ...sig, synced: false },
          result: { mode: 'supabase', ok: false, error: error.message },
        };
      }

      return {
        sig: {
          ...sig,
          signedAt: data?.signed_at ? String(data.signed_at) : sig.signedAt,
          synced: true,
        },
        result: { mode: 'supabase', ok: true },
      };
    } catch (err) {
      return {
        sig: { ...sig, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error al insertar electronic_signatures',
        },
      };
    }
  },

  /**
   * Verifies the signer's password against bcrypt on Supabase (21 CFR Part 11).
   * Uses `verify_electronic_signature` RPC and falls back to `authenticate_employee` (also bcrypt)
   * if the dedicated RPC hasn't been executed yet, or local offline verifier if disconnected.
   */
  async verifyElectronicSignature(
    employeeNumber: string,
    password: string
  ): Promise<{
    ok: boolean;
    method: 'bcrypt_password' | 'offline_verifier';
    verifiedAt?: string;
    error?: string;
  }> {
    const cleanEmp = employeeNumber.trim().replace(/^#/, '');
    const cleanPwd = password.trim();
    if (!cleanEmp || !cleanPwd) {
      return {
        ok: false,
        method: 'bcrypt_password',
        error: 'Ingresa tu contraseña para completar la firma electrónica.',
      };
    }

    if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const { data, error } = await supabase.rpc('verify_electronic_signature', {
          p_employee_number: cleanEmp,
          p_password: cleanPwd,
        });

        if (!error && data) {
          const payload = data as { ok?: boolean; verified_at?: string; error?: string };
          if (payload.ok) {
            return {
              ok: true,
              method: 'bcrypt_password',
              verifiedAt: payload.verified_at ?? new Date().toISOString(),
            };
          }
          return {
            ok: false,
            method: 'bcrypt_password',
            error: payload.error ?? 'Contraseña incorrecta. Firma electrónica rechazada.',
          };
        }

        if (error && /function|signature|does not exist|schema cache/i.test(error.message)) {
          const authRes = await supabase.rpc('authenticate_employee', {
            p_employee_number: cleanEmp,
            p_password: cleanPwd,
          });
          if (!authRes.error && authRes.data) {
            const payload = authRes.data as { ok?: boolean; session_token?: string; error_code?: string };
            if (payload.ok) {
              if (payload.session_token) {
                void supabase.rpc('logout_employee_session', {
                  p_session_token: payload.session_token,
                });
              }
              return {
                ok: true,
                method: 'bcrypt_password',
                verifiedAt: new Date().toISOString(),
              };
            }
            return {
              ok: false,
              method: 'bcrypt_password',
              error: 'Contraseña incorrecta. Firma electrónica rechazada.',
            };
          }
        }
      } catch (err) {
        console.warn('[Schivo 360 verifyElectronicSignature fallback]', err);
      }
    }

    try {
      await ensureDatabaseSeeded();
      const localProfile = await offlineDb.profiles.get(cleanEmp);
      if (localProfile) {
        if (localProfile.active === false || localProfile.isActive === false) {
          return {
            ok: false,
            method: 'offline_verifier',
            error: 'La cuenta se encuentra desactivada. Firma electrónica rechazada.',
          };
        }
        if (localProfile.offlineVerifier) {
          const expected = await computeOfflineVerifier(cleanEmp, cleanPwd);
          if (expected === localProfile.offlineVerifier) {
            return {
              ok: true,
              method: 'offline_verifier',
              verifiedAt: new Date().toISOString(),
            };
          }
          return {
            ok: false,
            method: 'offline_verifier',
            error: 'Contraseña incorrecta. Firma electrónica rechazada.',
          };
        }
        // Plaintext local demo password allowed ONLY when Supabase is NOT configured
        if (!supabase && localProfile.password && localProfile.password === cleanPwd) {
          return {
            ok: true,
            method: 'offline_verifier',
            verifiedAt: new Date().toISOString(),
          };
        }
      }
      if (!supabase) {
        const fallbackUser = INITIAL_USER_PROFILES.find((u) => u.employeeNumber === cleanEmp);
        if (fallbackUser && fallbackUser.password === cleanPwd) {
          return {
            ok: true,
            method: 'offline_verifier',
            verifiedAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall through to error
    }

    return {
      ok: false,
      method: 'bcrypt_password',
      error: 'No se pudo verificar la contraseña. Revisa tu conexión o credenciales.',
    };
  },

  /**
   * Controlled Storage Media Purge: removes ONLY non-reference evidence paths in Supabase Storage.
   * Hard guard guarantees `tpm-references/*` files are NEVER deleted under any circumstance.
   */
  async removeEvidenceMediaFiles(
    storagePaths: string[]
  ): Promise<{ removedCount: number; failedCount: number; error?: string }> {
    const safePaths = Array.from(
      new Set(
        storagePaths
          .map((p) => p.trim().replace(/^\/+/, ''))
          .filter((p) => {
            const lower = p.toLowerCase();
            return (
              p.length > 0 &&
              !lower.startsWith('tpm-references/') &&
              !lower.includes('/tpm-references/') &&
              !p.includes('..')
            );
          })
      )
    );
    if (safePaths.length === 0) {
      return { removedCount: 0, failedCount: 0 };
    }
    if (!supabase) {
      return { removedCount: safePaths.length, failedCount: 0 };
    }

    let removedCount = 0;
    let failedCount = 0;
    let lastError: string | undefined;

    for (let i = 0; i < safePaths.length; i += 50) {
      const batch = safePaths.slice(i, i + 50);
      try {
        const { error } = await supabase.storage.from(EVIDENCE_BUCKET).remove(batch);
        if (error) {
          failedCount += batch.length;
          lastError = error.message;
          console.warn('[Schivo 360 Storage purge batch error]', error.message);
        } else {
          removedCount += batch.length;
        }
      } catch (err) {
        failedCount += batch.length;
        lastError = err instanceof Error ? err.message : 'Error al depurar Supabase Storage';
      }
    }

    return { removedCount, failedCount, error: lastError };
  },

  async syncMachineNote(
    note: MachineMaintenanceNote
  ): Promise<{ note: MachineMaintenanceNote; result: RemoteSyncResult }> {
    if (!supabase) return { note: { ...note, synced: true }, result: { mode: 'local-fallback', ok: true } };
    try {
      const { error } = await supabase.from('machine_maintenance_notes').upsert({
        id: note.id,
        asset_id: note.assetId,
        asset_code: note.assetCode,
        asset_name: note.assetName,
        department: note.department,
        note_type: note.noteType,
        title: note.title,
        content: note.content,
        downtime_minutes: note.downtimeMinutes ?? null,
        author_name: note.authorName,
        author_employee_number: note.authorEmployeeNumber ?? null,
        created_at_label: note.createdAt,
        created_at: note.createdAtIso,
      });
      if (error) {
        if (/relation|does not exist|schema cache|machine_maintenance_notes/i.test(error.message)) {
          return { note: { ...note, synced: true }, result: { mode: 'local-fallback', ok: true } };
        }
        return { note: { ...note, synced: false }, result: { mode: 'supabase', ok: false, error: error.message } };
      }
      return { note: { ...note, synced: true }, result: { mode: 'supabase', ok: true } };
    } catch (err) {
      return {
        note: { ...note, synced: false },
        result: {
          mode: 'supabase',
          ok: false,
          error: err instanceof Error ? err.message : 'Error Supabase machine_maintenance_notes',
        },
      };
    }
  },

  async deleteMachineNoteRemote(noteId: string): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase
        .from('machine_maintenance_notes')
        .delete()
        .eq('id', noteId);
      if (error) {
        if (/relation|does not exist|schema cache|machine_maintenance_notes/i.test(error.message)) {
          return { mode: 'local-fallback', ok: true };
        }
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al eliminar nota en Supabase',
      };
    }
  },

  /** ISO 13485 Soft Delete — ZERO physical DELETE on audit_runs */
  async softDeleteAuditRunRemote(
    runId: string,
    deletedBy: string,
    deletionReason: string,
    deletedAt: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase
        .from('audit_runs')
        .update({
          is_active: false,
          deleted_at: deletedAt,
          deleted_by: deletedBy,
          deletion_reason: deletionReason,
        })
        .eq('id', runId);
      if (error) {
        if (/is_active|deleted_at|column/i.test(error.message)) {
          return { mode: 'local-fallback', ok: true };
        }
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al archivar auditoría en Supabase',
      };
    }
  },

  async softClearAllAuditRunsRemote(
    deletedBy: string,
    deletionReason: string,
    deletedAt: string,
    department?: Department
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const patch = {
        is_active: false,
        deleted_at: deletedAt,
        deleted_by: deletedBy,
        deletion_reason: deletionReason,
      };
      const query = department
        ? supabase.from('audit_runs').update(patch).eq('department', department)
        : supabase.from('audit_runs').update(patch).neq('id', '');
      const { error } = await query;
      if (error) {
        if (/is_active|deleted_at|column/i.test(error.message)) {
          return { mode: 'local-fallback', ok: true };
        }
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al archivar historial en Supabase',
      };
    }
  },

  async logoutSession(sessionToken?: string): Promise<void> {
    if (!supabase || !sessionToken) return;
    try {
      await supabase.rpc('logout_employee_session', { p_session_token: sessionToken });
    } catch {
      // Best-effort revocation
    }
  },

  async upsertProfile(
    profile: UserProfileRecord,
    sessionToken?: string,
    rawPassword?: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { data, error } = await supabase.rpc('upsert_employee_profile', {
        p_employee_number: profile.employeeNumber,
        p_full_name: profile.name,
        p_role: profile.role,
        p_title: profile.title,
        p_shift: profile.shift,
        p_department: profile.department ?? 'Maquinado',
        p_area: profile.area ?? null,
        p_password: rawPassword?.trim() || null,
        p_active: profile.active !== false,
        p_session_token: sessionToken ?? null,
      });
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      const payload = data as { ok?: boolean; error?: string } | null;
      if (payload && payload.ok === false) {
        return { mode: 'supabase', ok: false, error: payload.error ?? 'Operación denegada.' };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error Supabase profiles',
      };
    }
  },

  async resetProfilePassword(
    employeeNumber: string,
    newPassword: string,
    sessionToken?: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { data, error } = await supabase.rpc('reset_employee_password', {
        p_employee_number: employeeNumber,
        p_new_password: newPassword,
        p_session_token: sessionToken ?? null,
      });
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      const payload = data as { ok?: boolean; error?: string } | null;
      if (payload && payload.ok === false) {
        return { mode: 'supabase', ok: false, error: payload.error ?? 'Operación denegada.' };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al actualizar contraseña en Supabase',
      };
    }
  },

  async deleteProfileRemote(
    employeeNumber: string,
    sessionToken?: string,
    reason?: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      let { data, error } = await supabase.rpc('delete_employee_profile', {
        p_employee_number: employeeNumber,
        p_session_token: sessionToken ?? null,
        p_reason: reason?.trim() || null,
      });
      if (error && /p_reason|function|signature|parameter/i.test(error.message)) {
        const retry = await supabase.rpc('delete_employee_profile', {
          p_employee_number: employeeNumber,
          p_session_token: sessionToken ?? null,
        });
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        console.warn('[Schivo 360 deleteProfileRemote]', error.message);
        return { mode: 'supabase', ok: false, error: error.message };
      }
      const payload = data as { ok?: boolean; error?: string } | null;
      if (payload && payload.ok === false) {
        return { mode: 'supabase', ok: false, error: payload.error ?? 'Operación denegada.' };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      console.warn('[Schivo 360 deleteProfileRemote]', err);
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al desactivar usuario en Supabase',
      };
    }
  },

  async pullCloudSnapshot(): Promise<{
    pulled: boolean;
    profiles?: UserProfileRecord[];
    assets?: Asset[];
    templates?: AuditTemplate[];
    tpmTemplates?: TpmTemplate[];
    auditRuns?: AuditRun[];
    tickets?: Finding[];
    plantIncidents?: PlantIncident[];
    machineNotes?: MachineMaintenanceNote[];
    auditLogs?: AuditLogEntry[];
    electronicSignatures?: ElectronicSignatureEntry[];
  }> {
    if (!supabase) return { pulled: false };
    try {
      const [
        profRes,
        assetRes,
        tplRes,
        tpmTplRes,
        tpmItemsRes,
        runRes,
        ticketRes,
        plantIncRes,
        notesRes,
        logsRes,
        esigRes,
      ] = await Promise.all([
        supabase.rpc('list_profiles_public'),
        supabase.from('assets').select('*').order('code'),
        supabase.from('templates').select('*'),
        supabase.from('tpm_templates').select('*').order('name'),
        supabase.from('tpm_template_items').select('*').order('order_index'),
        supabase.from('audit_runs').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase.from('tickets').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase
          .from('plant_incidents')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('machine_maintenance_notes')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('audit_logs')
          .select('*')
          .order('server_timestamp', { ascending: false })
          .limit(1000),
        supabase
          .from('electronic_signatures')
          .select('*')
          .order('signed_at', { ascending: false })
          .limit(500),
      ]);

      const profiles =
        !profRes.error && Array.isArray(profRes.data)
          ? (profRes.data as Record<string, unknown>[]).map((r) => mapProfileRow(r))
          : undefined;

      const assets: Asset[] | undefined =
        !assetRes.error && assetRes.data
          ? assetRes.data.map((r) => {
              const resolvedTplId = String(r.template_id || r.default_template_id || '').trim();
              return {
                id: String(r.id),
                code: String(r.code),
                name: String(r.name),
                model: String(r.model || 'Equipo CNC'),
                area: normalizePlantArea(r.area),
                department: normalizeDepartment(r.department),
                status: (r.status as Asset['status']) || 'Operativa',
                lastAuditAt: String(r.last_audit_at || 'Sin recorrido'),
                lastCompliance: Number(r.last_compliance ?? 100),
                templateId: resolvedTplId || undefined,
                defaultTemplateId: resolvedTplId,
                operator: String(r.operator || 'Sin asignar'),
                activeFaultDescription: r.active_fault_description
                  ? String(r.active_fault_description)
                  : undefined,
                downtimeStartedAt: r.downtime_started_at
                  ? String(r.downtime_started_at)
                  : undefined,
                isActive: r.is_active !== false,
                deletedAt: r.deleted_at ? String(r.deleted_at) : undefined,
                deletedBy: r.deleted_by ? String(r.deleted_by) : undefined,
                deletionReason: r.deletion_reason ? String(r.deletion_reason) : undefined,
              };
            })
          : undefined;

      const legacyTemplates: AuditTemplate[] | undefined =
        !tplRes.error && tplRes.data
          ? tplRes.data.map((r) => ({
              id: String(r.id),
              name: String(r.name),
              description: r.description ? String(r.description) : undefined,
              department: r.department ? normalizeDepartment(r.department) : 'Maquinado',
              category: (r.category as ChecklistCategory) || 'TPM',
              estimatedMinutes: Number(r.estimated_minutes ?? 5),
              frequency: String(r.frequency || 'Cada Turno'),
              applicableAreas: Array.isArray(r.applicable_areas)
                ? r.applicable_areas.map((a: unknown) => normalizePlantArea(a))
                : [...PLANT_AREAS],
              documentCode: r.document_code ? String(r.document_code) : 'FOR-TPM-01',
              version: Number(r.version ?? 1) >= 1 ? Number(r.version ?? 1) : 1,
              updatedReason: r.updated_reason ? String(r.updated_reason) : undefined,
              isActive: r.is_active !== false,
              deletedAt: r.deleted_at ? String(r.deleted_at) : undefined,
              deletedBy: r.deleted_by ? String(r.deleted_by) : undefined,
              deletionReason: r.deletion_reason ? String(r.deletion_reason) : undefined,
              items: Array.isArray(r.items) ? r.items : [],
            }))
          : undefined;

      let tpmTemplates: TpmTemplate[] | undefined;
      if (!tpmTplRes.error && Array.isArray(tpmTplRes.data)) {
        const itemsByTpl = new Map<string, TpmTemplateItem[]>();
        if (!tpmItemsRes.error && Array.isArray(tpmItemsRes.data)) {
          for (const row of tpmItemsRes.data) {
            const tid = String(row.template_id);
            const list = itemsByTpl.get(tid) ?? [];
            list.push({
              id: String(row.id),
              templateId: tid,
              orderIndex: Number(row.order_index ?? list.length + 1),
              title: String(row.title || ''),
              description: String(row.description || ''),
              question: row.question ? String(row.question) : undefined,
              categoryTag: String(row.category_tag || 'TPM'),
              criticalSafety: Boolean(row.critical_safety),
              referenceImageUrl: row.reference_image_url
                ? String(row.reference_image_url)
                : undefined,
              createdAt: row.created_at ? String(row.created_at) : undefined,
              updatedAt: row.updated_at ? String(row.updated_at) : undefined,
            });
            itemsByTpl.set(tid, list);
          }
        }

        const mergedMap = new Map<string, TpmTemplate>();
        for (const row of tpmTplRes.data) {
          const tid = String(row.id);
          const sortedItems = [...(itemsByTpl.get(tid) ?? [])].sort(
            (a, b) => a.orderIndex - b.orderIndex
          );
          mergedMap.set(tid, {
            id: tid,
            name: String(row.name || 'Plantilla TPM'),
            description: row.description ? String(row.description) : undefined,
            department: normalizeDepartment(row.department),
            category: (row.category as ChecklistCategory) || 'TPM',
            estimatedMinutes: Number(row.estimated_minutes ?? 5),
            frequency: String(row.frequency || 'Cada Turno'),
            applicableAreas: Array.isArray(row.applicable_areas)
              ? row.applicable_areas.map((a: unknown) => normalizePlantArea(a))
              : [],
            documentCode: row.document_code ? String(row.document_code) : 'FOR-TPM-01',
            version: Number(row.version ?? 1) >= 1 ? Number(row.version ?? 1) : 1,
            updatedReason: row.updated_reason ? String(row.updated_reason) : undefined,
            isActive: row.is_active !== false,
            deletedAt: row.deleted_at ? String(row.deleted_at) : undefined,
            deletedBy: row.deleted_by ? String(row.deleted_by) : undefined,
            deletionReason: row.deletion_reason ? String(row.deletion_reason) : undefined,
            createdBy: row.created_by ? String(row.created_by) : undefined,
            createdAt: row.created_at ? String(row.created_at) : undefined,
            updatedAt: row.updated_at ? String(row.updated_at) : undefined,
            items: sortedItems,
          });
        }

        // Preserve any legacy templates not yet migrated to tpm_templates
        if (legacyTemplates) {
          for (const legacy of legacyTemplates) {
            if (!mergedMap.has(legacy.id)) {
              mergedMap.set(legacy.id, auditTemplateToTpmTemplate(legacy));
            }
          }
        }

        tpmTemplates = Array.from(mergedMap.values());
      } else if (legacyTemplates) {
        tpmTemplates = legacyTemplates.map(auditTemplateToTpmTemplate);
      }

      const templates: AuditTemplate[] | undefined = tpmTemplates
        ? tpmTemplates.map(tpmTemplateToAuditTemplate)
        : legacyTemplates;

      const auditRuns: AuditRun[] | undefined =
        !runRes.error && runRes.data
          ? runRes.data.map((r) => ({
              id: String(r.id),
              assetId: String(r.asset_id || ''),
              assetCode: String(r.asset_code),
              assetName: String(r.asset_name),
              area: normalizePlantArea(r.area),
              department: normalizeDepartment(r.department),
              templateId: String(r.template_id || ''),
              templateName: String(r.template_name),
              documentCode: r.document_code ? String(r.document_code) : undefined,
              templateVersion:
                r.template_version !== null && r.template_version !== undefined
                  ? Number(r.template_version)
                  : undefined,
              templateSnapshot: Array.isArray(r.template_snapshot)
                ? (r.template_snapshot as AuditTemplateSnapshotItem[])
                : undefined,
              category: r.category,
              operatorName: String(r.operator_name),
              operatorEmployeeNumber: r.operator_employee_number
                ? String(r.operator_employee_number)
                : undefined,
              shift: String(r.shift || 'Turno Día'),
              startedAt: String(r.started_at || ''),
              completedAt: String(r.completed_at || ''),
              createdAtIso: r.created_at ? String(r.created_at) : undefined,
              durationSeconds: Number(r.duration_seconds ?? 0),
              score: Number(r.score ?? 100),
              cumpleCount: Number(r.cumple_count ?? 0),
              noCumpleCount: Number(r.no_cumple_count ?? 0),
              naCount: Number(r.na_count ?? 0),
              answers: Array.isArray(r.answers) ? r.answers : [],
              isActive: r.is_active !== false,
              deletedAt: r.deleted_at ? String(r.deleted_at) : undefined,
              deletedBy: r.deleted_by ? String(r.deleted_by) : undefined,
              deletionReason: r.deletion_reason ? String(r.deletion_reason) : undefined,
              evidenceArchived: Boolean(r.evidence_archived),
              archiveReference: r.archive_reference ? String(r.archive_reference) : undefined,
              archivedAt: r.archived_at ? String(r.archived_at) : undefined,
              archivedBy: r.archived_by ? String(r.archived_by) : undefined,
              synced: true,
            }))
          : undefined;

      const tickets: Finding[] | undefined =
        !ticketRes.error && ticketRes.data
          ? ticketRes.data.map((r) => ({
              id: String(r.id),
              auditRunId: r.audit_run_id ? String(r.audit_run_id) : undefined,
              assetId: String(r.asset_id || ''),
              assetCode: String(r.asset_code),
              assetName: String(r.asset_name),
              area: normalizePlantArea(r.area),
              department: normalizeDepartment(r.department),
              category: r.category,
              itemTitle: String(r.item_title),
              description: String(r.description),
              severity: r.severity,
              status: r.status === 'Cerrado' ? 'Resuelto' : r.status,
              photoDataUrl: r.before_photo_url ? String(r.before_photo_url) : undefined,
              afterPhotoDataUrl: r.after_photo_url ? String(r.after_photo_url) : undefined,
              rootCause: r.root_cause ? String(r.root_cause) : undefined,
              resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
              resolvedAtIso: r.resolved_at_iso ? String(r.resolved_at_iso) : undefined,
              resolvedBy: r.resolved_by ? String(r.resolved_by) : undefined,
              reportedBy: String(r.reported_by),
              assignedTo: r.assigned_to ? String(r.assigned_to) : undefined,
              createdAt: String(r.created_at_label || ''),
              createdAtIso: r.created_at ? String(r.created_at) : undefined,
              responseMinutes: r.response_minutes ? Number(r.response_minutes) : undefined,
              stoppedMachine:
                r.stopped_machine !== undefined && r.stopped_machine !== null
                  ? Boolean(r.stopped_machine)
                  : r.severity === 'Critica',
              isActive: r.is_active !== false,
              deletedAt: r.deleted_at ? String(r.deleted_at) : undefined,
              deletedBy: r.deleted_by ? String(r.deleted_by) : undefined,
              deletionReason: r.deletion_reason ? String(r.deletion_reason) : undefined,
              evidenceArchived: Boolean(r.evidence_archived),
              archiveReference: r.archive_reference ? String(r.archive_reference) : undefined,
              archivedAt: r.archived_at ? String(r.archived_at) : undefined,
              archivedBy: r.archived_by ? String(r.archived_by) : undefined,
              synced: true,
            }))
          : undefined;

      const plantIncidents: PlantIncident[] | undefined =
        !plantIncRes.error && plantIncRes.data
          ? plantIncRes.data.map((r) => ({
              id: String(r.id),
              type: (r.type as PlantIncidentType) || 'falta_agua',
              title: String(r.title || ''),
              operationalImpact: String(r.operational_impact || ''),
              severity: (r.severity as PlantIncidentSeverity) || 'Critica',
              status: (r.status as PlantIncidentStatus) || 'Activo',
              chemicalStatus: r.chemical_status
                ? (r.chemical_status as ChemicalStockStatus)
                : undefined,
              chemicalName: r.chemical_name ? String(r.chemical_name) : undefined,
              department: normalizeDepartment(r.department),
              shift: r.shift === 'Turno Noche' ? 'Turno Noche' : 'Turno Día',
              reportedBy: String(r.reported_by || 'Líder de Área'),
              reportedByEmployeeNumber: r.reported_by_employee_number
                ? String(r.reported_by_employee_number)
                : undefined,
              notes: r.notes ? String(r.notes) : undefined,
              photoDataUrl: r.photo_url ? String(r.photo_url) : undefined,
              createdAt: String(r.created_at_label || ''),
              createdAtIso: r.created_at ? String(r.created_at) : new Date().toISOString(),
              attendedAt: r.attended_at_label ? String(r.attended_at_label) : undefined,
              attendedAtIso: r.attended_at ? String(r.attended_at) : undefined,
              attendedBy: r.attended_by ? String(r.attended_by) : undefined,
              resolvedAt: r.resolved_at_label ? String(r.resolved_at_label) : undefined,
              resolvedAtIso: r.resolved_at ? String(r.resolved_at) : undefined,
              resolvedBy: r.resolved_by ? String(r.resolved_by) : undefined,
              resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : undefined,
              durationSeconds:
                r.duration_seconds !== null && r.duration_seconds !== undefined
                  ? Number(r.duration_seconds)
                  : undefined,
              durationMinutes:
                r.duration_minutes !== null && r.duration_minutes !== undefined
                  ? Number(r.duration_minutes)
                  : undefined,
              isActive: r.is_active !== false,
              deletedAt: r.deleted_at ? String(r.deleted_at) : undefined,
              deletedBy: r.deleted_by ? String(r.deleted_by) : undefined,
              deletionReason: r.deletion_reason ? String(r.deletion_reason) : undefined,
              evidenceArchived: Boolean(r.evidence_archived),
              archiveReference: r.archive_reference ? String(r.archive_reference) : undefined,
              archivedAt: r.archived_at ? String(r.archived_at) : undefined,
              archivedBy: r.archived_by ? String(r.archived_by) : undefined,
              synced: true,
            }))
          : undefined;

      const machineNotes: MachineMaintenanceNote[] | undefined =
        !notesRes.error && Array.isArray(notesRes.data)
          ? notesRes.data.map((r) => ({
              id: String(r.id),
              assetId: String(r.asset_id || ''),
              assetCode: String(r.asset_code || ''),
              assetName: String(r.asset_name || ''),
              department: normalizeDepartment(r.department),
              noteType: (r.note_type as MaintenanceNoteType) || 'Observación',
              title: String(r.title || ''),
              content: String(r.content || ''),
              downtimeMinutes:
                r.downtime_minutes !== null && r.downtime_minutes !== undefined
                  ? Number(r.downtime_minutes)
                  : undefined,
              authorName: String(r.author_name || 'Mantenimiento'),
              authorEmployeeNumber: r.author_employee_number
                ? String(r.author_employee_number)
                : undefined,
              createdAt: String(r.created_at_label || ''),
              createdAtIso: r.created_at ? String(r.created_at) : new Date().toISOString(),
              synced: true,
            }))
          : undefined;

      const auditLogs: AuditLogEntry[] | undefined =
        !logsRes.error && Array.isArray(logsRes.data)
          ? logsRes.data.map((r) => ({
              id: String(r.id),
              serverTimestamp: String(r.server_timestamp || new Date().toISOString()),
              actorId: String(r.actor_id || '—'),
              actorName: String(r.actor_name || 'Sistema'),
              actorRole: String(r.actor_role || 'supervisor'),
              department: normalizeDepartment(r.department),
              actionType: (r.action_type as AuditActionType) || 'UPDATE',
              entityType: (r.entity_type as AuditEntityType) || 'machine',
              entityId: String(r.entity_id || ''),
              oldValue:
                r.old_value && typeof r.old_value === 'object'
                  ? (r.old_value as Record<string, unknown>)
                  : null,
              newValue:
                r.new_value && typeof r.new_value === 'object'
                  ? (r.new_value as Record<string, unknown>)
                  : null,
              reason: String(r.reason || ''),
              synced: true,
            }))
          : undefined;

      const electronicSignatures: ElectronicSignatureEntry[] | undefined =
        !esigRes.error && Array.isArray(esigRes.data)
          ? esigRes.data.map((r) => ({
              id: String(r.id),
              signedAt: String(r.signed_at || new Date().toISOString()),
              signerEmployeeNumber: String(r.signer_employee_number || '—'),
              signerName: String(r.signer_name || 'Admin'),
              signerRole: String(r.signer_role || 'super_admin'),
              department: normalizeDepartment(r.department),
              meaning: String(r.meaning || ''),
              entityType: String(r.entity_type || 'archive'),
              entityId: String(r.entity_id || ''),
              archiveReference: r.archive_reference ? String(r.archive_reference) : undefined,
              verificationMethod:
                r.verification_method === 'offline_verifier'
                  ? 'offline_verifier'
                  : 'bcrypt_password',
              recordHash: r.record_hash ? String(r.record_hash) : undefined,
              synced: true,
            }))
          : undefined;

      return {
        pulled: true,
        profiles,
        assets,
        templates,
        tpmTemplates,
        auditRuns,
        tickets,
        plantIncidents,
        machineNotes,
        auditLogs,
        electronicSignatures,
      };
    } catch (err) {
      console.warn('[Schivo 360 pullCloudSnapshot fallback]', err);
      return { pulled: false };
    }
  },

  /**
   * Authenticates an employee server-side via Supabase `authenticate_employee` RPC (pgcrypto bcrypt).
   * Passwords NEVER travel back to the client or persist in plaintext in IndexedDB.
   * When completely offline, falls back to a salted SHA-256 `offlineVerifier` cached on successful login.
   */
  async authenticateEmployee(params: {
    employeeNumber: string;
    password: string;
    expectedRoleGroup: 'maquinista' | 'supervisor';
    department: Department;
  }): Promise<{ user: AuthUser | null; error?: string; source: 'supabase' | 'local-fallback' }> {
    const cleanEmp = params.employeeNumber.trim().replace(/^#/, '');
    const cleanPwd = params.password.trim();

    if (!cleanEmp) {
      return { user: null, error: 'Ingresa tu número de empleado.', source: 'local-fallback' };
    }
    if (!cleanPwd) {
      return { user: null, error: 'La contraseña es obligatoria.', source: 'local-fallback' };
    }

    await ensureDatabaseSeeded();

    let foundProfile: UserProfileRecord | null = null;
    let sessionToken: string | undefined;
    let source: 'supabase' | 'local-fallback' = 'local-fallback';
    let remoteAuthoritativeLookup = false;
    let serverPasswordVerified = false;

    if (supabase) {
      try {
        const { data, error } = await supabase.rpc('authenticate_employee', {
          p_employee_number: cleanEmp,
          p_password: cleanPwd,
        });

        if (!error && data && typeof data === 'object') {
          remoteAuthoritativeLookup = true;
          source = 'supabase';
          const res = data as {
            ok?: boolean;
            error_code?: string;
            session_token?: string;
            profile?: Record<string, unknown>;
          };

          if (res.ok && res.profile) {
            foundProfile = mapProfileRow(res.profile);
            sessionToken = typeof res.session_token === 'string' ? res.session_token : undefined;
            serverPasswordVerified = true;
            // Cache safe profile + salted SHA-256 verifier (NEVER plaintext password) for offline resilience
            const offlineVerifier = await computeOfflineVerifier(cleanEmp, cleanPwd);
            await offlineDb.profiles.put({ ...foundProfile, offlineVerifier });
          } else if (res.error_code === 'invalid_password') {
            return {
              user: null,
              error:
                'Contraseña incorrecta. Verifica tus credenciales o solicita un restablecimiento a tu Líder.',
              source,
            };
          } else if (res.error_code === 'inactive') {
            // Soft-deactivate cached local profile (no physical delete) and reject login clearly
            const cached = await offlineDb.profiles.get(cleanEmp);
            if (cached) {
              await offlineDb.profiles.put({
                ...cached,
                active: false,
                isActive: false,
              });
            }
            return {
              user: null,
              error: `La cuenta del empleado #${cleanEmp} se encuentra desactivada. Contacta a tu Líder o Gerencia.`,
              source,
            };
          } else if (res.error_code === 'not_found') {
            // Authoritatively absent in Supabase: remove any stale local copy
            await offlineDb.profiles.delete(cleanEmp);
          }
        }
      } catch (err) {
        console.warn('[Schivo 360 Auth offline fallback]', err);
      }
    }

    // Offline fallback ONLY when Supabase is unavailable or not configured
    if (!foundProfile && !remoteAuthoritativeLookup) {
      const localFound = await offlineDb.profiles.get(cleanEmp);
      if (localFound) {
        foundProfile = localFound;
      } else if (!supabase) {
        const localCount = await offlineDb.profiles.count();
        if (localCount === 0) {
          foundProfile =
            INITIAL_USER_PROFILES.find((p) => p.employeeNumber === cleanEmp) ?? null;
        }
      }
    }

    if (!foundProfile || foundProfile.active === false || foundProfile.isActive === false) {
      return {
        user: null,
        error:
          foundProfile && (foundProfile.active === false || foundProfile.isActive === false)
            ? `La cuenta del empleado #${cleanEmp} se encuentra desactivada. Contacta a tu Líder o Gerencia.`
            : params.expectedRoleGroup === 'maquinista'
              ? `El operador #${cleanEmp} no está registrado. Solicita a tu Líder de Área que te dé de alta.`
              : `No se encontró el Supervisor / Líder #${cleanEmp}. Verifica tu número de empleado.`,
        source,
      };
    }

    const isSuperAdmin = foundProfile.role === 'super_admin';
    const isElevated =
      isSuperAdmin || foundProfile.role === 'supervisor' || foundProfile.role === 'admin';

    // 1. Validate password offline using salted SHA-256 verifier (or demo password only when Supabase is unconfigured)
    if (!serverPasswordVerified) {
      const candidateVerifier = await computeOfflineVerifier(cleanEmp, cleanPwd);
      const matchesVerifier = Boolean(
        foundProfile.offlineVerifier && foundProfile.offlineVerifier === candidateVerifier
      );
      const matchesLocalDev = Boolean(
        !supabase && foundProfile.password && cleanPwd === foundProfile.password
      );
      if (!matchesVerifier && !matchesLocalDev) {
        return {
          user: null,
          error: !foundProfile.offlineVerifier && supabase
            ? 'Sin conexión a internet. Inicia sesión al menos una vez con conexión para habilitar acceso offline en este dispositivo.'
            : 'Contraseña incorrecta. Verifica tus credenciales o solicita un restablecimiento a tu Líder.',
          source,
        };
      }
    }

    // 2. Validate role tab
    if (params.expectedRoleGroup === 'supervisor' && !isElevated) {
      return {
        user: null,
        error: `El empleado #${cleanEmp} (${foundProfile.name}) tiene rol Operador / Maquinista. Ingresa en la pestaña "Operador / Maquinista".`,
        source,
      };
    }

    if (params.expectedRoleGroup === 'maquinista' && isElevated) {
      return {
        user: null,
        error: isSuperAdmin
          ? `El usuario #${cleanEmp} (${foundProfile.name}) es Admin Principal. Ingresa en la pestaña "Supervisor / Líder".`
          : `El empleado #${cleanEmp} (${foundProfile.name}) es Supervisor / Líder. Ingresa en la pestaña "Supervisor / Líder".`,
        source,
      };
    }

    // 3. Validate department (Admin Principal has universal free access to any department)
    const userDept = foundProfile.department ?? 'Maquinado';
    if (!isSuperAdmin && userDept !== params.department) {
      return {
        user: null,
        error: `El empleado #${cleanEmp} (${foundProfile.name}) pertenece al departamento de ${userDept}, no a ${params.department}. Selecciona tu departamento correcto.`,
        source,
      };
    }

    const { password: _pwd, offlineVerifier: _ver, active: _act, ...safeUser } = foundProfile;
    return {
      user: {
        ...safeUser,
        department: userDept,
        activeDepartment: isSuperAdmin ? params.department : userDept,
        ...(sessionToken ? { sessionToken } : {}),
      },
      source,
    };
  },
};

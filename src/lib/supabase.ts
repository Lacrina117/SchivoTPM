import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Asset,
  AuditRun,
  AuditTemplate,
  AuthUser,
  ChemicalStockStatus,
  Department,
  Finding,
  PlantArea,
  PlantIncident,
  PlantIncidentSeverity,
  PlantIncidentStatus,
  PlantIncidentType,
  ShiftName,
  UserProfileRecord,
  UserRole,
} from '../types/database';
import { DEPARTMENTS, PLANT_AREAS } from '../types/database';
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
    active: row.active !== false,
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

      const { error } = await supabase.from('audit_runs').upsert({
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
      });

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

      const { error } = await supabase.from('tickets').upsert({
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
      });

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

      const { error } = await supabase.from('plant_incidents').upsert({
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
      });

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

  async syncAsset(asset: Asset): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('assets').upsert({
        id: asset.id,
        code: asset.code,
        name: asset.name,
        model: asset.model,
        area: asset.area,
        department: asset.department ?? 'Maquinado',
        status: asset.status,
        last_audit_at: asset.lastAuditAt,
        last_compliance: asset.lastCompliance,
        default_template_id: asset.defaultTemplateId,
        operator: asset.operator,
      });
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error Supabase assets',
      };
    }
  },

  async deleteAssetRemote(assetId: string): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('assets').delete().eq('id', assetId);
      if (error) {
        console.warn('[Schivo 360 deleteAssetRemote]', error.message);
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      console.warn('[Schivo 360 deleteAssetRemote]', err);
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al eliminar máquina en Supabase',
      };
    }
  },

  async syncTemplate(template: AuditTemplate): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('templates').upsert({
        id: template.id,
        name: template.name,
        category: template.category,
        estimated_minutes: template.estimatedMinutes,
        frequency: template.frequency,
        applicable_areas: template.applicableAreas,
        items: template.items,
      });
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error Supabase templates',
      };
    }
  },

  async deleteTemplateRemote(templateId: string): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('templates').delete().eq('id', templateId);
      if (error) {
        console.warn('[Schivo 360 deleteTemplateRemote]', error.message);
        return { mode: 'supabase', ok: false, error: error.message };
      }
      return { mode: 'supabase', ok: true };
    } catch (err) {
      console.warn('[Schivo 360 deleteTemplateRemote]', err);
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al eliminar plantilla en Supabase',
      };
    }
  },

  async deleteAuditRunRemote(runId: string): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('audit_runs').delete().eq('id', runId);
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al eliminar auditoría en Supabase',
      };
    }
  },

  async clearAllAuditRunsRemote(department?: Department): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const query = department
        ? supabase.from('audit_runs').delete().eq('department', department)
        : supabase.from('audit_runs').delete().neq('id', '');
      const { error } = await query;
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error al limpiar historial en Supabase',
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
    sessionToken?: string
  ): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { data, error } = await supabase.rpc('delete_employee_profile', {
        p_employee_number: employeeNumber,
        p_session_token: sessionToken ?? null,
      });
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
        error: err instanceof Error ? err.message : 'Error al eliminar usuario en Supabase',
      };
    }
  },

  async pullCloudSnapshot(): Promise<{
    pulled: boolean;
    profiles?: UserProfileRecord[];
    assets?: Asset[];
    templates?: AuditTemplate[];
    auditRuns?: AuditRun[];
    tickets?: Finding[];
    plantIncidents?: PlantIncident[];
  }> {
    if (!supabase) return { pulled: false };
    try {
      const [profRes, assetRes, tplRes, runRes, ticketRes, plantIncRes] = await Promise.all([
        supabase.rpc('list_profiles_public'),
        supabase.from('assets').select('*').order('code'),
        supabase.from('templates').select('*'),
        supabase.from('audit_runs').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase.from('tickets').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase
          .from('plant_incidents')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
      ]);

      const profiles =
        !profRes.error && Array.isArray(profRes.data)
          ? (profRes.data as Record<string, unknown>[]).map((r) => mapProfileRow(r))
          : undefined;

      const assets: Asset[] | undefined =
        !assetRes.error && assetRes.data
          ? assetRes.data.map((r) => ({
              id: String(r.id),
              code: String(r.code),
              name: String(r.name),
              model: String(r.model || 'Equipo CNC'),
              area: normalizePlantArea(r.area),
              department: normalizeDepartment(r.department),
              status: (r.status as Asset['status']) || 'Operativa',
              lastAuditAt: String(r.last_audit_at || 'Sin recorrido'),
              lastCompliance: Number(r.last_compliance ?? 100),
              defaultTemplateId: String(r.default_template_id || ''),
              operator: String(r.operator || 'Sin asignar'),
            }))
          : undefined;

      const templates: AuditTemplate[] | undefined =
        !tplRes.error && tplRes.data
          ? tplRes.data.map((r) => ({
              id: String(r.id),
              name: String(r.name),
              category: r.category,
              estimatedMinutes: Number(r.estimated_minutes ?? 5),
              frequency: String(r.frequency || 'Cada Turno'),
              applicableAreas: Array.isArray(r.applicable_areas)
                ? r.applicable_areas.map((a: unknown) => normalizePlantArea(a))
                : [...PLANT_AREAS],
              items: Array.isArray(r.items) ? r.items : [],
            }))
          : undefined;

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
              resolvedBy: r.resolved_by ? String(r.resolved_by) : undefined,
              reportedBy: String(r.reported_by),
              assignedTo: r.assigned_to ? String(r.assigned_to) : undefined,
              createdAt: String(r.created_at_label || ''),
              createdAtIso: r.created_at ? String(r.created_at) : undefined,
              responseMinutes: r.response_minutes ? Number(r.response_minutes) : undefined,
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
              synced: true,
            }))
          : undefined;

      return { pulled: true, profiles, assets, templates, auditRuns, tickets, plantIncidents };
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
          } else if (res.error_code === 'not_found' || res.error_code === 'inactive') {
            // Authoritatively absent/inactive in Supabase: remove any stale local copy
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

    if (!foundProfile || foundProfile.active === false) {
      return {
        user: null,
        error:
          params.expectedRoleGroup === 'maquinista'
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

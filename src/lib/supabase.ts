import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Asset,
  AuditRun,
  AuditTemplate,
  AuthUser,
  Finding,
  PlantArea,
  ShiftName,
  UserRole,
} from '../types';
import {
  INITIAL_SUPERVISOR_PROFILES,
  PLANT_OFFICIAL_NAME,
  type UserProfileRecord,
} from '../data/mockUsers';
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
      console.warn('[Schivo TPM Storage fallback]', error.message);
      return dataUrl;
    }

    const { data } = supabase.storage.from(EVIDENCE_BUCKET).getPublicUrl(fileName);
    return data?.publicUrl || dataUrl;
  } catch (err) {
    console.warn('[Schivo TPM Storage fallback]', err);
    return dataUrl;
  }
}

export interface RemoteSyncResult {
  mode: 'supabase' | 'local-fallback';
  ok: boolean;
  error?: string;
}

function mapProfileRow(row: Record<string, unknown>): UserProfileRecord {
  const role = ((row.role as UserRole) || 'maquinista') as UserRole;
  const shift: ShiftName = row.shift === 'Turno Noche' ? 'Turno Noche' : 'Turno Día';
  return {
    id: String(row.id),
    employeeNumber: String(row.employee_number),
    name: String(row.full_name),
    role,
    title: String(row.title || (role === 'maquinista' ? 'Maquinista CNC' : 'Supervisor / Líder')),
    shift,
    shiftHours: getShiftHoursLabel(shift),
    area: (row.area as PlantArea | null) ?? undefined,
    plant: PLANT_OFFICIAL_NAME,
    password: (row.password_hash as string | null) ?? undefined,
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

      const enrichedRun: AuditRun = { ...run, answers: uploadedAnswers, synced: true };

      const { error } = await supabase.from('audit_runs').upsert({
        id: enrichedRun.id,
        asset_id: enrichedRun.assetId,
        asset_code: enrichedRun.assetCode,
        asset_name: enrichedRun.assetName,
        area: enrichedRun.area,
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
      });

      if (error) {
        console.warn('[Schivo TPM audit_runs sync error]', error.message);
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
      });

      if (error) {
        console.warn('[Schivo TPM tickets sync error]', error.message);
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

  async syncAsset(asset: Asset): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('assets').upsert({
        id: asset.id,
        code: asset.code,
        name: asset.name,
        model: asset.model,
        area: asset.area,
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

  async deleteAssetRemote(assetId: string): Promise<void> {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('assets').delete().eq('id', assetId);
      if (error) console.warn('[Schivo TPM deleteAssetRemote]', error.message);
    } catch (err) {
      console.warn('[Schivo TPM deleteAssetRemote]', err);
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

  async deleteTemplateRemote(templateId: string): Promise<void> {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('templates').delete().eq('id', templateId);
      if (error) console.warn('[Schivo TPM deleteTemplateRemote]', error.message);
    } catch (err) {
      console.warn('[Schivo TPM deleteTemplateRemote]', err);
    }
  },

  async upsertProfile(profile: UserProfileRecord): Promise<RemoteSyncResult> {
    if (!supabase) return { mode: 'local-fallback', ok: true };
    try {
      const { error } = await supabase.from('profiles').upsert(
        {
          employee_number: profile.employeeNumber,
          full_name: profile.name,
          role: profile.role,
          title: profile.title,
          shift: profile.shift,
          area: profile.area ?? null,
          password_hash: profile.role === 'maquinista' ? null : profile.password ?? null,
          active: profile.active !== false,
        },
        { onConflict: 'employee_number' }
      );
      if (error) return { mode: 'supabase', ok: false, error: error.message };
      return { mode: 'supabase', ok: true };
    } catch (err) {
      return {
        mode: 'supabase',
        ok: false,
        error: err instanceof Error ? err.message : 'Error Supabase profiles',
      };
    }
  },

  async deleteProfileRemote(employeeNumber: string): Promise<void> {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('profiles').delete().eq('employee_number', employeeNumber);
      if (error) console.warn('[Schivo TPM deleteProfileRemote]', error.message);
    } catch (err) {
      console.warn('[Schivo TPM deleteProfileRemote]', err);
    }
  },

  /**
   * Pulls latest operational records (profiles, assets, templates, audit_runs, tickets)
   * from Supabase into local IndexedDB so leaders immediately see TPMs submitted by machinists
   * from other devices.
   */
  async pullCloudSnapshot(): Promise<{
    pulled: boolean;
    profiles?: UserProfileRecord[];
    assets?: Asset[];
    templates?: AuditTemplate[];
    auditRuns?: AuditRun[];
    tickets?: Finding[];
  }> {
    if (!supabase) return { pulled: false };
    try {
      const [profRes, assetRes, tplRes, runRes, ticketRes] = await Promise.all([
        supabase.from('profiles').select('*').order('employee_number'),
        supabase.from('assets').select('*').order('code'),
        supabase.from('templates').select('*'),
        supabase.from('audit_runs').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('tickets').select('*').order('created_at', { ascending: false }).limit(200),
      ]);

      const profiles =
        !profRes.error && profRes.data
          ? profRes.data.map((r) => mapProfileRow(r as Record<string, unknown>))
          : undefined;

      const assets: Asset[] | undefined =
        !assetRes.error && assetRes.data
          ? assetRes.data.map((r) => ({
              id: String(r.id),
              code: String(r.code),
              name: String(r.name),
              model: String(r.model || 'Equipo CNC'),
              area: (r.area as PlantArea) || 'Centros de Maquinado',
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
                ? r.applicable_areas
                : ['Tornos CNC', 'Centros de Maquinado', 'Ensamble'],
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
              area: (r.area as PlantArea) || 'Centros de Maquinado',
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
              area: (r.area as PlantArea) || 'Centros de Maquinado',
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

      return { pulled: true, profiles, assets, templates, auditRuns, tickets };
    } catch (err) {
      console.warn('[Schivo TPM pullCloudSnapshot fallback]', err);
      return { pulled: false };
    }
  },

  /**
   * Authenticates an employee against Supabase `profiles` table first, falling back
   * to local IndexedDB `profiles` (managed exclusively by Supervisors/Leaders in Admin).
   * No hardcoded mock machinists exist — machinists must be registered by a Supervisor.
   */
  async authenticateEmployee(params: {
    employeeNumber: string;
    password?: string;
    expectedRoleGroup: 'maquinista' | 'supervisor';
  }): Promise<{ user: AuthUser | null; error?: string; source: 'supabase' | 'local-fallback' }> {
    const cleanEmp = params.employeeNumber.trim().replace(/^#/, '');
    if (!cleanEmp) {
      return { user: null, error: 'Ingresa tu número de empleado.', source: 'local-fallback' };
    }

    await ensureDatabaseSeeded();

    let foundProfile: UserProfileRecord | null = null;
    let source: 'supabase' | 'local-fallback' = 'local-fallback';

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('employee_number', cleanEmp)
          .maybeSingle();

        if (!error && data) {
          foundProfile = mapProfileRow(data as Record<string, unknown>);
          source = 'supabase';
          // Cache in IndexedDB for offline login later
          await offlineDb.profiles.put(foundProfile);
        }
      } catch (err) {
        console.warn('[Schivo TPM Auth fallback]', err);
      }
    }

    if (!foundProfile) {
      const localFound = await offlineDb.profiles.get(cleanEmp);
      if (localFound) {
        foundProfile = localFound;
      } else {
        foundProfile =
          INITIAL_SUPERVISOR_PROFILES.find((p) => p.employeeNumber === cleanEmp) ?? null;
      }
    }

    if (!foundProfile || foundProfile.active === false) {
      return {
        user: null,
        error:
          params.expectedRoleGroup === 'maquinista'
            ? `El empleado #${cleanEmp} no está registrado. Solicita a tu Supervisor / Líder que te dé de alta en Admin.`
            : `No se encontró el Supervisor / Líder #${cleanEmp}. Verifica tu número de empleado.`,
        source,
      };
    }

    const isElevated = foundProfile.role === 'supervisor' || foundProfile.role === 'admin';

    if (params.expectedRoleGroup === 'supervisor') {
      if (!isElevated) {
        return {
          user: null,
          error: `El empleado #${cleanEmp} (${foundProfile.name}) tiene rol Maquinista. Ingresa en la pestaña "Maquinista".`,
          source,
        };
      }
      if (!params.password || params.password !== foundProfile.password) {
        return {
          user: null,
          error: 'Contraseña incorrecta para acceso de Supervisor / Líder.',
          source,
        };
      }
    } else if (isElevated) {
      return {
        user: null,
        error: `El empleado #${cleanEmp} es Supervisor / Líder y requiere contraseña en la pestaña "Supervisor / Líder".`,
        source,
      };
    }

    const { password: _pwd, active: _act, ...safeUser } = foundProfile;
    return { user: safeUser, source };
  },
};

import type { AuditActionType, AuditEntityType, AuditLogEntry } from '../types/database';
import { PLANT_INCIDENT_CATEGORIES, formatTemplateRevision } from '../types/database';

/**
 * Technical / internal keys that must NEVER appear in PDF, Excel/CSV, or Audit Log UI.
 */
const IGNORED_TECHNICAL_KEYS = new Set<string>([
  'id',
  'templateId',
  'template_id',
  'defaultTemplateId',
  'default_template_id',
  'orderIndex',
  'order_index',
  'criticalSafety',
  'critical_safety',
  'hasReferenceImage',
  'has_reference_image',
  'referenceImageUrl',
  'reference_image_url',
  'auditRunId',
  'audit_run_id',
  'assetId',
  'asset_id',
  'electronicSignatureId',
  'verificationMethod',
  'storageObjectsDeleted',
  'recordHash',
  'deletedAt',
  'deleted_at',
  'createdAt',
  'updatedAt',
  'synced',
  'password',
  'password_hash',
  'offlineVerifier',
  'sessionToken',
]);

const HUMAN_FIELD_LABELS: Record<string, string> = {
  name: 'Nombre',
  full_name: 'Nombre',
  employeeNumber: 'No. Empleado',
  employee_number: 'No. Empleado',
  code: 'Código',
  assetCode: 'Código Máquina',
  assetName: 'Máquina',
  area: 'Área',
  department: 'Departamento',
  shift: 'Turno',
  role: 'Rol',
  status: 'Estado',
  severity: 'Severidad',
  itemTitle: 'Concepto',
  title: 'Título',
  description: 'Descripción',
  activeFaultDescription: 'Falla activa',
  rootCause: 'Causa raíz',
  assignedTo: 'Asignado a',
  resolvedBy: 'Resuelto por',
  attendedBy: 'Atendido por',
  deletedBy: 'Desactivado por',
  documentCode: 'Código documento',
  version: 'Revisión',
  score: 'Cumplimiento',
  durationMinutes: 'Duración (min)',
  period: 'Periodo',
  archiveReference: 'Respaldo oficial',
  purgedPhotosCount: 'Fotos liberadas',
  eligibleAudits: 'Auditorías',
  eligibleResolvedTickets: 'Hallazgos resueltos',
  eligibleResolvedIncidents: 'Incidencias resueltas',
  protectedOpenTicketsSkipped: 'Hallazgos abiertos protegidos',
  activeAuditRuns: 'Auditorías activas',
  archivedCount: 'Registros archivados',
  scope: 'Alcance',
  warmupRequirement: 'Requisito Warm-Up',
  warmupStatus: 'Estado Warm-Up',
  warmupDecision: 'Decisión Warm-Up',
  outageMinutes: 'Minutos de apagón',
  warmupMinutes: 'Minutos de Warm-Up',
  totalDowntimeMinutes: 'Tiempo muerto total (min)',
  affectedMachinesCount: 'Máquinas detenidas',
  protectedFaultMachinesCount: 'Equipos con Tarjeta Roja protegidos',
  operationalMachinesCount: 'Máquinas a Operativa',
  warmupMachinesCount: 'Máquinas a Warm-Up',
  completedBy: 'Liberada por',
};

export function translateActionType(actionType: AuditActionType | string): string {
  switch (actionType) {
    case 'CREATE':
      return 'Alta';
    case 'UPDATE':
      return 'Edición';
    case 'SOFT_DELETE':
      return 'Desactivación';
    case 'STATUS_CHANGE':
      return 'Cambio de estado';
    case 'ARCHIVE_PURGE_MEDIA':
      return 'Depuración de evidencias';
    default:
      return cleanHumanText(String(actionType));
  }
}

export function translateEntityType(entityType: AuditEntityType | string): string {
  switch (entityType) {
    case 'user':
      return 'Usuario';
    case 'machine':
      return 'Máquina';
    case 'tpm_template':
      return 'Plantilla TPM';
    case 'ticket':
      return 'Hallazgo';
    case 'plant_incident':
      return 'Incidencia de Planta';
    case 'archive':
      return 'Archivo Mensual';
    case 'electronic_signature':
      return 'Firma Electrónica';
    case 'sqdcp_log':
      return 'Tablero SQDCP';
    default:
      return cleanHumanText(String(entityType));
  }
}

export function translateRole(role: unknown): string {
  const raw = String(role ?? '').trim().toLowerCase();
  switch (raw) {
    case 'maquinista':
      return 'Operador / Maquinista';
    case 'supervisor':
      return 'Supervisor / Líder';
    case 'admin':
      return 'Administrador';
    case 'super_admin':
      return 'Admin Principal';
    default:
      return raw ? cleanHumanText(String(role)) : 'Personal';
  }
}

export function translateStatusValue(status: unknown): string {
  const raw = String(status ?? '').trim();
  if (!raw) return '—';
  if (raw === 'Con Falla' || raw === 'Detenida / Con Falla') {
    return 'Detenida por falla';
  }
  if (raw === 'Detenida por Planta') {
    return 'Detenida por falla eléctrica en planta';
  }
  if (raw === 'En Warm-Up') {
    return 'En Warm-Up';
  }
  if (raw === 'Cerrado') return 'Resuelto';
  if (raw === 'Activo') return 'Activo';
  return raw;
}

export function translateWarmupRequirement(req: unknown): string {
  const raw = String(req ?? '').trim();
  switch (raw) {
    case 'mandatory':
      return 'Warm-Up obligatorio (>60 min)';
    case 'supervisor_requested':
      return 'Warm-Up solicitado por supervisor (40–60 min)';
    case 'none':
      return 'No requerido';
    default:
      return raw ? cleanHumanText(raw) : '—';
  }
}

export function translateWarmupStatus(status: unknown): string {
  const raw = String(status ?? '').trim();
  switch (raw) {
    case 'not_required':
      return 'No requerido (<40 min)';
    case 'bypassed_by_supervisor':
      return 'Omitido por supervisor (Arranque directo)';
    case 'pending':
      return 'En Warm-Up (Pendiente de liberar)';
    case 'completed':
      return 'Warm-Up completado';
    default:
      return raw ? cleanHumanText(raw) : '—';
  }
}

export function translateSeverityValue(severity: unknown): string {
  const raw = String(severity ?? '').trim();
  if (raw === 'Critica') return 'Crítica';
  return raw || '—';
}

function cleanHumanText(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' | ')
    .replace(/[{}[\]]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function readString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') {
    const cleaned = cleanHumanText(val);
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  return null;
}

function truncateText(text: string, maxLen = 90): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatMachineSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];

  // Bulk audit history archive event
  if (data.activeAuditRuns !== undefined || data.archivedCount !== undefined) {
    const scope = readString(data, 'scope');
    if (scope) parts.push(`Alcance: ${scope}`);
    if (data.activeAuditRuns !== undefined) {
      parts.push(`Auditorías activas: ${Number(data.activeAuditRuns)}`);
    }
    if (data.archivedCount !== undefined) {
      parts.push(`Auditorías archivadas: ${Number(data.archivedCount)}`);
    }
    const deletedBy = readString(data, 'deletedBy');
    if (deletedBy) parts.push(`Responsable: ${deletedBy}`);
    return parts.join(' | ') || 'Historial de auditorías actualizado';
  }

  // Single archived audit run
  if (data.score !== undefined && (data.assetCode || data.assetName)) {
    const label = readString(data, 'assetName') || readString(data, 'assetCode') || 'Equipo';
    parts.push(`Máquina: ${label}`);
    parts.push(`Cumplimiento: ${Number(data.score)}%`);
    if (data.isActive === false) parts.push('Estado: Archivado');
    return parts.join(' | ');
  }

  const name = readString(data, 'name') || readString(data, 'assetName');
  const code = readString(data, 'code') || readString(data, 'assetCode');
  if (name && code && name.toUpperCase() !== code.toUpperCase()) {
    parts.push(`Máquina: ${name} (${code})`);
  } else if (name || code) {
    parts.push(`Máquina: ${name || code}`);
  }

  const area = readString(data, 'area');
  if (area) parts.push(`Área: ${area}`);

  const status = readString(data, 'status');
  if (status) parts.push(`Estado: ${translateStatusValue(status)}`);

  const fault = readString(data, 'activeFaultDescription');
  if (fault) parts.push(`Falla activa: ${truncateText(fault, 80)}`);

  const warmupReq = readString(data, 'warmupRequirement');
  if (warmupReq) parts.push(`Warm-Up: ${translateWarmupRequirement(warmupReq)}`);

  const warmupSt = readString(data, 'warmupStatus');
  if (warmupSt) parts.push(`Estado Warm-Up: ${translateWarmupStatus(warmupSt)}`);

  if (typeof data.outageMinutes === 'number') {
    parts.push(`Apagón: ${data.outageMinutes} min`);
  }
  if (typeof data.warmupMinutes === 'number') {
    parts.push(`Warm-Up: ${data.warmupMinutes} min`);
  }
  if (typeof data.totalDowntimeMinutes === 'number') {
    parts.push(`Tiempo muerto total: ${data.totalDowntimeMinutes} min`);
  }
  const completedBy = readString(data, 'completedBy');
  if (completedBy) parts.push(`Liberada por: ${completedBy}`);

  if (data.isActive === false) {
    parts.push('Estado del registro: Desactivada');
    const deletedBy = readString(data, 'deletedBy');
    if (deletedBy) parts.push(`Desactivada por: ${deletedBy}`);
  } else if (data.isActive === true && !status) {
    parts.push('Estado del registro: Activa');
  }

  return parts.join(' | ') || 'Datos de máquina actualizados';
}

function formatTpmTemplateSnapshot(data: Record<string, unknown>): string {
  const name = readString(data, 'name') || 'Plantilla TPM';
  const docCode = readString(data, 'documentCode');
  const versionRaw = data.version;
  const versionNum =
    typeof versionRaw === 'number' && Number.isFinite(versionRaw) ? versionRaw : undefined;

  let header = `Plantilla: ${name}`;
  if (docCode && versionNum) {
    header += ` · ${docCode} (${formatTemplateRevision(versionNum)})`;
  } else if (versionNum) {
    header += ` (${formatTemplateRevision(versionNum)})`;
  }

  const rawItems = data.items;
  if (Array.isArray(rawItems)) {
    const titles = rawItems
      .map((item) => {
        if (typeof item === 'string') return cleanHumanText(item);
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          return readString(rec, 'title') || readString(rec, 'question');
        }
        return null;
      })
      .filter((t): t is string => Boolean(t));

    const countLabel = `${rawItems.length} ${rawItems.length === 1 ? 'punto' : 'puntos'}`;
    if (titles.length > 0) {
      const preview = titles.slice(0, 4).join(', ');
      const suffix = titles.length > 4 ? '…' : '';
      header += ` (${countLabel}: ${preview}${suffix})`;
    } else {
      header += ` (${countLabel})`;
    }
  } else if (typeof data.itemsCount === 'number') {
    const count = data.itemsCount;
    header += ` (${count} ${count === 1 ? 'punto' : 'puntos'})`;
  }

  const parts = [header];
  const dept = readString(data, 'department');
  if (dept) parts.push(`Departamento: ${dept}`);
  if (data.isActive === false) {
    parts.push('Estado: Desactivada');
  }

  return parts.join(' | ');
}

function formatUserSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];
  const name = readString(data, 'name') || readString(data, 'full_name');
  const empNum = readString(data, 'employeeNumber') || readString(data, 'employee_number');
  if (name && empNum) {
    parts.push(`Nombre: ${name} (#${empNum})`);
  } else if (name) {
    parts.push(`Nombre: ${name}`);
  } else if (empNum) {
    parts.push(`Empleado: #${empNum}`);
  }

  const role = readString(data, 'role');
  if (role) parts.push(`Rol: ${translateRole(role)}`);

  const dept = readString(data, 'department');
  if (dept) parts.push(`Departamento: ${dept}`);

  const area = readString(data, 'area');
  if (area) parts.push(`Área: ${area}`);

  const shift = readString(data, 'shift');
  if (shift) parts.push(`Turno: ${shift}`);

  if (data.isActive === false || data.active === false) {
    parts.push('Estado: Desactivado');
  } else if (data.isActive === true || data.active === true) {
    parts.push('Estado: Activo');
  }

  return parts.join(' | ') || 'Perfil de usuario actualizado';
}

function formatTicketSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];

  const assetName = readString(data, 'assetName');
  const assetCode = readString(data, 'assetCode');
  if (assetName && assetCode) {
    parts.push(`Máquina: ${assetName} (${assetCode})`);
  } else if (assetName || assetCode) {
    parts.push(`Máquina: ${assetName || assetCode}`);
  }

  const itemTitle = readString(data, 'itemTitle');
  if (itemTitle) parts.push(`Hallazgo: ${truncateText(itemTitle, 60)}`);

  const desc = readString(data, 'description');
  if (desc) parts.push(`Descripción: ${truncateText(desc, 80)}`);

  const sev = readString(data, 'severity');
  if (sev) parts.push(`Severidad: ${translateSeverityValue(sev)}`);

  const status = readString(data, 'status');
  if (status) parts.push(`Estado: ${translateStatusValue(status)}`);

  if (data.stoppedMachine === true) {
    parts.push('Paro de máquina: Sí (Fuera de servicio)');
  }

  const assignedTo = readString(data, 'assignedTo');
  if (assignedTo) parts.push(`Asignado a: ${assignedTo}`);

  const rootCause = readString(data, 'rootCause');
  if (rootCause) parts.push(`Causa raíz: ${truncateText(rootCause, 90)}`);

  const resolvedBy = readString(data, 'resolvedBy');
  if (resolvedBy) parts.push(`Resuelto por: ${resolvedBy}`);

  if (data.isActive === false) {
    parts.push('Registro: Cancelado');
  }

  return parts.join(' | ') || 'Hallazgo actualizado';
}

function formatPlantIncidentSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];

  const title = readString(data, 'title');
  const rawType = readString(data, 'type');
  const typeLabel =
    rawType && rawType in PLANT_INCIDENT_CATEGORIES
      ? PLANT_INCIDENT_CATEGORIES[rawType as keyof typeof PLANT_INCIDENT_CATEGORIES].label
      : null;

  if (title) {
    parts.push(`Incidencia: ${title}`);
  } else if (typeLabel) {
    parts.push(`Tipo: ${typeLabel}`);
  }

  const sev = readString(data, 'severity');
  if (sev) parts.push(`Severidad: ${translateSeverityValue(sev)}`);

  const status = readString(data, 'status');
  if (status) parts.push(`Estado: ${translateStatusValue(status)}`);

  const attendedBy = readString(data, 'attendedBy');
  if (attendedBy) parts.push(`Atendido por: ${attendedBy}`);

  const resolvedBy = readString(data, 'resolvedBy');
  if (resolvedBy) parts.push(`Resuelto por: ${resolvedBy}`);

  if (typeof data.durationMinutes === 'number') {
    parts.push(`Duración: ${data.durationMinutes} min`);
  }
  if (typeof data.outageMinutes === 'number') {
    parts.push(`Apagón: ${data.outageMinutes} min`);
  }

  const warmupDecision = readString(data, 'warmupDecision');
  if (warmupDecision) parts.push(`Decisión: ${truncateText(warmupDecision, 110)}`);

  if (typeof data.affectedMachinesCount === 'number') {
    const names = Array.isArray(data.affectedMachines)
      ? data.affectedMachines.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
    parts.push(
      names.length > 0
        ? `Máquinas detenidas: ${data.affectedMachinesCount} (${names.slice(0, 6).join(', ')})`
        : `Máquinas detenidas: ${data.affectedMachinesCount}`
    );
  }

  if (typeof data.protectedFaultMachinesCount === 'number' && data.protectedFaultMachinesCount > 0) {
    const pNames = Array.isArray(data.protectedFaultMachines)
      ? data.protectedFaultMachines.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
    parts.push(
      pNames.length > 0
        ? `Protegidas con Tarjeta Roja: ${data.protectedFaultMachinesCount} (${pNames.slice(0, 5).join(', ')})`
        : `Protegidas con Tarjeta Roja: ${data.protectedFaultMachinesCount}`
    );
  }

  if (typeof data.operationalMachinesCount === 'number' && data.operationalMachinesCount > 0) {
    parts.push(`Regresadas a Operativa: ${data.operationalMachinesCount}`);
  }
  if (typeof data.warmupMachinesCount === 'number' && data.warmupMachinesCount > 0) {
    parts.push(`Enviadas a Warm-Up: ${data.warmupMachinesCount}`);
  }

  return parts.join(' | ') || 'Incidencia de planta actualizada';
}

function formatArchiveSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];
  const period = readString(data, 'period');
  if (period) parts.push(`Periodo: ${period}`);

  if (typeof data.eligibleAudits === 'number') {
    parts.push(`Auditorías: ${data.eligibleAudits}`);
  }
  if (typeof data.eligibleResolvedTickets === 'number') {
    parts.push(`Hallazgos resueltos: ${data.eligibleResolvedTickets}`);
  }
  if (typeof data.eligibleResolvedIncidents === 'number') {
    parts.push(`Incidencias resueltas: ${data.eligibleResolvedIncidents}`);
  }
  if (typeof data.activePhotosBeforePurge === 'number') {
    parts.push(`Fotos elegibles: ${data.activePhotosBeforePurge}`);
  }
  if (typeof data.purgedPhotosCount === 'number') {
    parts.push(`Fotos liberadas: ${data.purgedPhotosCount}`);
  }
  if (typeof data.protectedOpenTicketsSkipped === 'number' && data.protectedOpenTicketsSkipped > 0) {
    parts.push(`Hallazgos abiertos protegidos: ${data.protectedOpenTicketsSkipped}`);
  }
  const ref = readString(data, 'archiveReference');
  if (ref) parts.push(`Respaldo: ${truncateText(ref, 70)}`);

  return parts.join(' | ') || 'Operación de archivo mensual';
}

function formatSqdcpSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];
  const assetName = readString(data, 'assetName');
  if (assetName) parts.push(`Máquina: ${assetName}`);
  const workDate = readString(data, 'workDate');
  const shift = readString(data, 'shift');
  if (workDate && shift) {
    parts.push(`${workDate} (${shift})`);
  } else if (workDate) {
    parts.push(`Fecha: ${workDate}`);
  }
  const emp = readString(data, 'employeeNumber');
  if (emp) parts.push(`Emp: ${emp}`);
  if (typeof data.safetyIncidents === 'number') {
    parts.push(`Incidentes S: ${data.safetyIncidents}`);
  }
  if (typeof data.pallet1Pieces === 'number') {
    const p2 = typeof data.pallet2Pieces === 'number' ? ` / P2: ${data.pallet2Pieces}` : '';
    parts.push(`Piezas P1: ${data.pallet1Pieces}${p2}`);
  }
  if (typeof data.pallet1Scrap === 'number') {
    const s2 = typeof data.pallet2Scrap === 'number' ? ` / P2: ${data.pallet2Scrap}` : '';
    parts.push(`Scrap P1: ${data.pallet1Scrap}${s2}`);
  }
  if (typeof data.fpyQualityPct === 'number') {
    parts.push(`FPY: ${data.fpyQualityPct}%`);
  }
  if (typeof data.pallet1DowntimeMinutes === 'number') {
    const dt2 =
      typeof data.pallet2DowntimeMinutes === 'number'
        ? ` / P2: ${data.pallet2DowntimeMinutes} min`
        : '';
    parts.push(`TM P1: ${data.pallet1DowntimeMinutes} min${dt2}`);
  }
  const notes = readString(data, 'notesActions');
  if (notes) parts.push(`Notas: ${truncateText(notes, 70)}`);
  return parts.join(' | ') || 'Registro SQDCP actualizado';
}

function formatGenericSafeSnapshot(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(data)) {
    if (IGNORED_TECHNICAL_KEYS.has(key)) continue;
    if (val === null || val === undefined) continue;
    const label = HUMAN_FIELD_LABELS[key];
    if (!label) continue; // Strictly allowlist human-readable fields — NEVER dump unknown technical keys
    if (typeof val === 'object') {
      if (Array.isArray(val)) {
        parts.push(`${label}: ${val.length} elemento(s)`);
      }
      continue;
    }
    const textVal =
      key === 'role'
        ? translateRole(val)
        : key === 'status'
          ? translateStatusValue(val)
          : key === 'severity'
            ? translateSeverityValue(val)
            : key === 'warmupRequirement'
              ? translateWarmupRequirement(val)
              : key === 'warmupStatus'
                ? translateWarmupStatus(val)
                : key === 'version' && typeof val === 'number'
                  ? formatTemplateRevision(val)
                  : cleanHumanText(String(val));
    if (textVal) {
      parts.push(`${label}: ${truncateText(textVal, 80)}`);
    }
  }
  return parts.join(' | ') || 'Actualización registrada';
}

/**
 * Formats an audit log snapshot (`oldValue` or `newValue`) into clear, human-readable Spanish.
 * Strictly prohibits raw JSON, braces `{}`, brackets `[]`, or internal technical field names.
 */
export function formatAuditSnapshot(
  entityType: AuditEntityType | string,
  value: Record<string, unknown> | null | undefined,
  options?: { isBefore?: boolean; actionType?: AuditActionType | string }
): string {
  if (!value || typeof value !== 'object' || Object.keys(value).length === 0) {
    if (options?.isBefore && options?.actionType === 'CREATE') {
      return 'Alta inicial (sin estado previo)';
    }
    return '—';
  }

  let formatted: string;
  switch (entityType) {
    case 'machine':
      formatted = formatMachineSnapshot(value);
      break;
    case 'tpm_template':
      formatted = formatTpmTemplateSnapshot(value);
      break;
    case 'user':
      formatted = formatUserSnapshot(value);
      break;
    case 'ticket':
      formatted = formatTicketSnapshot(value);
      break;
    case 'plant_incident':
      formatted = formatPlantIncidentSnapshot(value);
      break;
    case 'archive':
      formatted = formatArchiveSnapshot(value);
      break;
    case 'sqdcp_log':
      formatted = formatSqdcpSnapshot(value);
      break;
    default:
      formatted = formatGenericSafeSnapshot(value);
      break;
  }

  return cleanHumanText(formatted) || '—';
}

/**
 * Formats both `oldValue` and `newValue` of an AuditLogEntry into clean Spanish strings.
 */
export function formatAuditChangePair(
  log: Pick<AuditLogEntry, 'entityType' | 'actionType' | 'oldValue' | 'newValue'>
): { before: string; after: string; pdfSummary: string } {
  const before = formatAuditSnapshot(log.entityType, log.oldValue, {
    isBefore: true,
    actionType: log.actionType,
  });
  const after = formatAuditSnapshot(log.entityType, log.newValue, {
    isBefore: false,
    actionType: log.actionType,
  });

  const pdfSummary =
    log.actionType === 'CREATE' && !log.oldValue
      ? `Registro creado: ${after}`
      : `Antes: ${before}\nDespués: ${after}`;

  return { before, after, pdfSummary };
}

/**
 * Formats any plain report text cell so it never contains raw JSON braces or broken formatting.
 */
export function formatReportText(value: unknown, fallback = '—'): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') {
    if (Array.isArray(value)) {
      const items = value
        .map((it) => (typeof it === 'string' ? cleanHumanText(it) : ''))
        .filter(Boolean);
      return items.length > 0 ? items.join(', ') : fallback;
    }
    return formatGenericSafeSnapshot(value as Record<string, unknown>);
  }
  const cleaned = cleanHumanText(String(value));
  return cleaned || fallback;
}

/**
 * Excel-safe CSV cell serializer with Formula Injection protection (OWASP A03 / CWE-1236):
 * - Replaces internal line breaks (\r\n, \r, \n) with " | " so rows/columns NEVER break in Excel.
 * - Neutralizes CSV/Excel Formula Injection by prefixing `'` whenever a cell begins with
 *   `=`, `+`, `-`, `@`, tab (`\t`), or carriage return (`\r`).
 * - Escapes internal double quotes (" -> "").
 * - Wraps EVERY cell in double quotes.
 */
export function sanitizeCsvCell(value: string | number | boolean | undefined | null): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const singleLine = raw
    .replace(/\r\n|\r|\n/g, ' | ')
    .replace(/\s*\|\s*(\|\s*)+/g, ' | ')
    .trim();
  const formulaSafe = /^[=+\-@\t\r]/.test(singleLine) ? `'${singleLine}` : singleLine;
  const escaped = formulaSafe.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Builds a complete UTF-8 BOM CSV string ready for Microsoft Excel (preserves accents and ñ).
 */
export function buildUtf8CsvContent(
  headers: string[],
  rows: (string | number | boolean | undefined | null)[][]
): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');
}

export type Department =
  | 'Maquinado'
  | 'Calidad'
  | 'Producción'
  | 'Mantenimiento'
  | 'Toolstore';

export const DEPARTMENTS: Department[] = [
  'Maquinado',
  'Calidad',
  'Producción',
  'Mantenimiento',
  'Toolstore',
];

export const ACTIVE_OPERATIONAL_DEPARTMENTS: Department[] = ['Maquinado'];

export function isOperationalDepartment(department: Department): boolean {
  return ACTIVE_OPERATIONAL_DEPARTMENTS.includes(department);
}

export type SupervisionDepartmentFilter = 'Toda la Planta' | Department;

export type PlantArea = 'GROB 350' | 'Nakamura-Tome' | (string & {});

export const PLANT_AREAS: ('GROB 350' | 'Nakamura-Tome')[] = ['GROB 350', 'Nakamura-Tome'];

export type AssetStatus =
  | 'Operativa'
  | 'Advertencia'
  | 'Con Falla'
  | 'Detenida por Planta'
  | 'En Warm-Up';

export type WarmupRequirement = 'none' | 'supervisor_requested' | 'mandatory';

export type WarmupLogStatus =
  | 'not_required'
  | 'bypassed_by_supervisor'
  | 'pending'
  | 'completed';

export type PowerOutageWarmupChoice = 'operate' | 'warmup';

export type ChecklistCategory = 'TPM' | '5S' | 'LPA' | 'Seguridad';

export type AnswerStatus = 'CUMPLE' | 'NO_CUMPLE' | 'NA';

export type Severity = 'Leve' | 'Media' | 'Critica';

export type FindingStatus = 'Abierto' | 'En Proceso' | 'Resuelto';

export type UserRole = 'maquinista' | 'supervisor' | 'admin' | 'super_admin';

export type ShiftName = 'Turno Día' | 'Turno Noche';

export interface AuthUser {
  id: string;
  employeeNumber: string;
  name: string;
  role: UserRole;
  title: string;
  shift: ShiftName;
  shiftHours: string;
  department: Department;
  activeDepartment?: Department;
  area?: PlantArea;
  plant: string;
  /** Server-issued session token used for privileged profile RPCs */
  sessionToken?: string;
}

export interface SoftDeleteMetadata {
  /** Soft-delete flag: false means deactivated/archived (never physically deleted) */
  isActive?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deletionReason?: string;
}

export interface UserProfileRecord extends AuthUser, SoftDeleteMetadata {
  /** Zero Trust: Passwords and credential hashes are NEVER stored in client state or Dexie.js */
  active?: boolean;
}

export interface ProfileDbRow {
  id: string;
  employee_number: string;
  full_name: string;
  role: UserRole;
  title: string | null;
  shift: ShiftName;
  department: Department;
  area: PlantArea | null;
  password_hash: string;
  active: boolean;
  is_active?: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
  created_at?: string;
}

export interface Asset extends SoftDeleteMetadata {
  id: string;
  code: string;
  name: string;
  model: string;
  area: PlantArea;
  department?: Department;
  status: AssetStatus;
  lastAuditAt: string;
  lastCompliance: number;
  /** Assigned reusable TPM template ID (`template_id`) */
  templateId?: string;
  /** Kept in sync with `templateId` for full backward compatibility */
  defaultTemplateId: string;
  operator: string;
  /** Persisted description of the active fault stopping this machine (`active_fault_description`) */
  activeFaultDescription?: string;
  /** Exact server ISO timestamp when machine stoppage started (`downtime_started_at`) */
  downtimeStartedAt?: string;
  /** Warm-Up requirement state after a plant power outage (`warmup_requirement`) */
  warmupRequirement?: WarmupRequirement;
  /** Active plant incident ID linking this machine's power stoppage / warm-up (`active_plant_incident_id`) */
  activePlantIncidentId?: string;
  /** Exact server ISO timestamp when Warm-Up phase started (`warmup_started_at`) */
  warmupStartedAt?: string;
}

export function isAssetMechanicalFault(asset?: Pick<Asset, 'status'> | null): boolean {
  if (!asset) return false;
  return asset.status === 'Con Falla' || (asset.status as string) === 'Detenida / Con Falla';
}

export function isAssetPlantStopped(asset?: Pick<Asset, 'status'> | null): boolean {
  if (!asset) return false;
  return asset.status === 'Detenida por Planta';
}

export function isAssetInWarmup(asset?: Pick<Asset, 'status'> | null): boolean {
  if (!asset) return false;
  return asset.status === 'En Warm-Up';
}

/**
 * Returns true when a machine is stopped or warming up and therefore strictly EXEMPT from TPM:
 * - Mechanical fault (`Con Falla` / `Detenida / Con Falla`)
 * - Plant electrical stoppage (`Detenida por Planta`)
 * - Post-outage Warm-Up (`En Warm-Up`)
 */
export function isAssetStopped(asset?: Pick<Asset, 'status'> | null): boolean {
  if (!asset) return false;
  return (
    isAssetMechanicalFault(asset) ||
    isAssetPlantStopped(asset) ||
    isAssetInWarmup(asset)
  );
}

export function getAssetStatusDisplay(status: AssetStatus | string): string {
  if (status === 'Con Falla' || status === 'Detenida / Con Falla') {
    return 'Detenida / Con Falla';
  }
  if (status === 'Detenida por Planta') {
    return 'Detenida por Planta';
  }
  if (status === 'En Warm-Up') {
    return 'En Warm-Up';
  }
  return status;
}

export function getWarmupRequirementLabel(req?: WarmupRequirement | string): string {
  if (req === 'mandatory') return 'Warm-Up Obligatorio (>60 min de apagón)';
  if (req === 'supervisor_requested') return 'Warm-Up Solicitado por Supervisor (40–60 min)';
  return 'Sin Warm-Up';
}

export function getWarmupStatusLabel(status?: WarmupLogStatus | string): string {
  switch (status) {
    case 'not_required':
      return 'No requerido (<40 min)';
    case 'bypassed_by_supervisor':
      return 'Omitido por supervisor (Arranque directo)';
    case 'pending':
      return 'En Warm-Up (Pendiente de liberar)';
    case 'completed':
      return 'Warm-Up completado';
    default:
      return status ? String(status) : '—';
  }
}

export function getAssetActiveFaultText(
  asset?: Pick<Asset, 'activeFaultDescription' | 'status' | 'warmupRequirement'> | null,
  openFindingsForAsset?: Pick<
    Finding,
    'description' | 'itemTitle' | 'severity' | 'stoppedMachine' | 'status'
  >[]
): string {
  const direct = asset?.activeFaultDescription?.trim();
  if (direct) return direct;
  if (asset?.status === 'Detenida por Planta') {
    return 'Detenida por falla eléctrica / bajón de luz en planta';
  }
  if (asset?.status === 'En Warm-Up') {
    return asset.warmupRequirement === 'supervisor_requested'
      ? 'Warm-Up solicitado por supervisor tras falla eléctrica (40–60 min)'
      : 'Warm-Up obligatorio requerido tras falla eléctrica (>60 min)';
  }
  if (openFindingsForAsset && openFindingsForAsset.length > 0) {
    const stopping =
      openFindingsForAsset.find((f) => f.stoppedMachine) ??
      openFindingsForAsset.find((f) => f.severity === 'Critica') ??
      openFindingsForAsset[0];
    if (stopping) {
      return (
        stopping.description?.trim() ||
        stopping.itemTitle?.trim() ||
        'Falla activa reportada (en atención por Mantenimiento)'
      );
    }
  }
  return 'Falla crítica reportada (en atención por Mantenimiento)';
}

export interface ChecklistItem {
  id: string;
  order: number;
  /** 1-based index matching `order_index` in `tpm_template_items` */
  orderIndex?: number;
  title: string;
  /** Short instruction of what and where to inspect */
  description?: string;
  question: string;
  acceptanceCriteria: string;
  categoryTag: string;
  criticalSafety?: boolean;
  /** Reference photo URL or compressed data URL (`reference_image_url`) */
  referenceImageUrl?: string;
}

export interface AuditTemplateSnapshotItem {
  id: string;
  order: number;
  title: string;
  question: string;
  acceptanceCriteria: string;
  categoryTag: string;
  criticalSafety?: boolean;
}

export interface AuditTemplate extends SoftDeleteMetadata {
  id: string;
  name: string;
  description?: string;
  department?: Department;
  category: ChecklistCategory;
  estimatedMinutes: number;
  frequency: string;
  applicableAreas: PlantArea[];
  /** Controlled ISO document code (e.g. `FOR-TPM-01`) */
  documentCode?: string;
  /** Controlled revision number (1 -> Rev. 01, 2 -> Rev. 02) */
  version?: number;
  updatedReason?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
  items: ChecklistItem[];
}

export interface TpmTemplateItem {
  id: string;
  templateId: string;
  orderIndex: number;
  title: string;
  description: string;
  question?: string;
  categoryTag: string;
  criticalSafety?: boolean;
  referenceImageUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TpmTemplate extends SoftDeleteMetadata {
  id: string;
  name: string;
  description?: string;
  department: Department;
  category: ChecklistCategory;
  estimatedMinutes: number;
  frequency: string;
  applicableAreas: PlantArea[];
  /** Controlled ISO document code (e.g. `FOR-TPM-01`) */
  documentCode: string;
  /** Controlled revision integer starting at 1 (displayed as `Rev. 01`) */
  version: number;
  updatedReason?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
  items: TpmTemplateItem[];
}

export function formatTemplateRevision(version?: number): string {
  const safe = typeof version === 'number' && Number.isFinite(version) && version >= 1 ? Math.floor(version) : 1;
  return `Rev. ${String(safe).padStart(2, '0')}`;
}

export function resolveAssetTemplateId(
  asset: Pick<Asset, 'templateId' | 'defaultTemplateId'> | null | undefined
): string {
  if (!asset) return '';
  return (asset.templateId || asset.defaultTemplateId || '').trim();
}

export function tpmTemplateToAuditTemplate(tpl: TpmTemplate): AuditTemplate {
  const sortedItems = [...tpl.items].sort((a, b) => a.orderIndex - b.orderIndex);
  return {
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    department: tpl.department,
    category: tpl.category,
    estimatedMinutes: tpl.estimatedMinutes,
    frequency: tpl.frequency,
    applicableAreas: tpl.applicableAreas,
    documentCode: tpl.documentCode || 'FOR-TPM-01',
    version: tpl.version >= 1 ? tpl.version : 1,
    updatedReason: tpl.updatedReason,
    isActive: tpl.isActive !== false,
    deletedAt: tpl.deletedAt,
    deletedBy: tpl.deletedBy,
    deletionReason: tpl.deletionReason,
    createdBy: tpl.createdBy,
    createdAt: tpl.createdAt,
    updatedAt: tpl.updatedAt,
    items: sortedItems.map((it, idx) => ({
      id: it.id,
      order: idx + 1,
      orderIndex: idx + 1,
      title: it.title,
      description: it.description,
      question:
        it.question?.trim() ||
        `¿Se verificó "${it.title}" y cumple con el estándar establecido?`,
      acceptanceCriteria:
        it.description?.trim() ||
        'Verificar condición visual, nivel o funcionamiento dentro de especificación.',
      categoryTag: it.categoryTag || tpl.category || 'TPM',
      criticalSafety: Boolean(it.criticalSafety),
      referenceImageUrl: it.referenceImageUrl || undefined,
    })),
  };
}

export function auditTemplateToTpmTemplate(tpl: AuditTemplate): TpmTemplate {
  const sortedItems = [...tpl.items].sort(
    (a, b) => (a.orderIndex ?? a.order) - (b.orderIndex ?? b.order)
  );
  return {
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    department: tpl.department ?? 'Maquinado',
    category: tpl.category ?? 'TPM',
    estimatedMinutes: tpl.estimatedMinutes ?? Math.max(2, Math.ceil(sortedItems.length * 0.8)),
    frequency: tpl.frequency || 'Cada Turno',
    applicableAreas: tpl.applicableAreas ?? [],
    documentCode: tpl.documentCode?.trim() || 'FOR-TPM-01',
    version: typeof tpl.version === 'number' && tpl.version >= 1 ? Math.floor(tpl.version) : 1,
    updatedReason: tpl.updatedReason,
    isActive: tpl.isActive !== false,
    deletedAt: tpl.deletedAt,
    deletedBy: tpl.deletedBy,
    deletionReason: tpl.deletionReason,
    createdBy: tpl.createdBy,
    createdAt: tpl.createdAt,
    updatedAt: tpl.updatedAt,
    items: sortedItems.map((it, idx) => ({
      id: it.id,
      templateId: tpl.id,
      orderIndex: idx + 1,
      title: it.title,
      description: it.description?.trim() || it.acceptanceCriteria?.trim() || '',
      question: it.question,
      categoryTag: it.categoryTag || tpl.category || 'TPM',
      criticalSafety: Boolean(it.criticalSafety),
      referenceImageUrl: it.referenceImageUrl || undefined,
    })),
  };
}

export interface AuditAnswer {
  itemId: string;
  status: AnswerStatus;
  comment?: string;
  severity?: Severity;
  photoDataUrl?: string;
  answeredAt: string;
}

export interface EvidenceArchiveMetadata {
  /** True when binary media files were archived offline and purged from cloud storage */
  evidenceArchived?: boolean;
  /** Official storage location / filename entered by Management during archive purge */
  archiveReference?: string;
  archivedAt?: string;
  archivedBy?: string;
}

export interface AuditRun extends SoftDeleteMetadata, EvidenceArchiveMetadata {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  area: PlantArea;
  department?: Department;
  templateId: string;
  templateName: string;
  /** Frozen ISO document code & revision at audit execution time */
  documentCode?: string;
  templateVersion?: number;
  /** Frozen snapshot of evaluated questions so future template edits never alter historical reports */
  templateSnapshot?: AuditTemplateSnapshotItem[];
  category: ChecklistCategory;
  operatorName: string;
  operatorEmployeeNumber?: string;
  shift: string;
  startedAt: string;
  completedAt: string;
  createdAtIso?: string;
  durationSeconds: number;
  score: number;
  cumpleCount: number;
  noCumpleCount: number;
  naCount: number;
  answers: AuditAnswer[];
  synced: boolean;
}

export interface Finding extends SoftDeleteMetadata, EvidenceArchiveMetadata {
  id: string;
  auditRunId?: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  area: PlantArea;
  department?: Department;
  category: ChecklistCategory;
  itemTitle: string;
  description: string;
  severity: Severity;
  status: FindingStatus;
  photoDataUrl?: string;
  afterPhotoDataUrl?: string;
  rootCause?: string;
  resolvedAt?: string;
  resolvedAtIso?: string;
  resolvedBy?: string;
  reportedBy: string;
  createdAt: string;
  createdAtIso?: string;
  responseMinutes?: number;
  assignedTo?: string;
  /** True when this finding stopped the machine / put it out of service (`stopped_machine`) */
  stoppedMachine?: boolean;
  synced: boolean;
}

export interface WeeklyCompliancePoint {
  day: string;
  'GROB 350': number;
  'Nakamura-Tome': number;
}

// =============================================================================
// INCIDENCIAS GENERALES DE PLANTA (Schivo Manufacturing Mexico SA de CV)
// =============================================================================

export type PlantIncidentType =
  | 'falta_agua'
  | 'apagon_luz'
  | 'bajo_combustible'
  | 'falta_quimico';

export type PlantIncidentSeverity = 'Critica' | 'Alta' | 'Preventiva';

export type PlantIncidentStatus = 'Activo' | 'En Atención' | 'Resuelto';

export type ChemicalStockStatus = 'por_terminarse' | 'agotado';

export const PLANT_INCIDENT_ALLOWED_DEPARTMENTS: Department[] = ['Maquinado', 'Calidad'];

export interface PlantIncidentCategoryMeta {
  type: PlantIncidentType;
  label: string;
  shortLabel: string;
  operationalImpact: string;
  defaultSeverity: PlantIncidentSeverity;
  tracksLiveDuration: boolean;
}

export const PLANT_INCIDENT_CATEGORIES: Record<PlantIncidentType, PlantIncidentCategoryMeta> = {
  falta_agua: {
    type: 'falta_agua',
    label: 'Falta de Agua',
    shortLabel: 'Falta de Agua',
    operationalImpact:
      'Riesgo/paro de máquinas CNC por falta de coolant y alarmas de nivel.',
    defaultSeverity: 'Critica',
    tracksLiveDuration: false,
  },
  apagon_luz: {
    type: 'apagon_luz',
    label: 'Apagones / Bajones de Luz',
    shortLabel: 'Apagón / Luz',
    operationalImpact:
      'Apagado obligatorio de máquinas CNC hasta regularización. Requiere 1 a 2 horas de warm-up posterior (impacto directo en productividad).',
    defaultSeverity: 'Critica',
    tracksLiveDuration: true,
  },
  bajo_combustible: {
    type: 'bajo_combustible',
    label: 'Bajo Combustible de Montacargas',
    shortLabel: 'Combustible Montacargas',
    operationalImpact:
      'Restricción de movimiento de material (crítico en turno nocturno sin acceso a abastecimiento).',
    defaultSeverity: 'Alta',
    tracksLiveDuration: false,
  },
  falta_quimico: {
    type: 'falta_quimico',
    label: 'Falta de Químico / Pronto a Terminarse',
    shortLabel: 'Falta de Químico',
    operationalImpact:
      'Afectación potencial a operación CNC, limpieza o lubricación por escasez de insumo químico.',
    defaultSeverity: 'Critica',
    tracksLiveDuration: false,
  },
};

export const PLANT_INCIDENT_CATEGORY_LIST: PlantIncidentCategoryMeta[] = [
  PLANT_INCIDENT_CATEGORIES.falta_agua,
  PLANT_INCIDENT_CATEGORIES.apagon_luz,
  PLANT_INCIDENT_CATEGORIES.bajo_combustible,
  PLANT_INCIDENT_CATEGORIES.falta_quimico,
];

export function getChemicalIncidentImpact(stockStatus: ChemicalStockStatus): string {
  return stockStatus === 'agotado'
    ? 'Insumo químico agotado en piso (Crítico): riesgo inmediato de paro en procesos CNC o limpieza de piezas.'
    : 'Insumo químico por terminarse (Preventivo): requiere reabastecimiento oportuno para evitar paro de producción.';
}

export interface PlantIncident extends SoftDeleteMetadata, EvidenceArchiveMetadata {
  id: string;
  type: PlantIncidentType;
  title: string;
  operationalImpact: string;
  severity: PlantIncidentSeverity;
  status: PlantIncidentStatus;
  chemicalStatus?: ChemicalStockStatus;
  chemicalName?: string;
  department: Department;
  shift: ShiftName;
  reportedBy: string;
  reportedByEmployeeNumber?: string;
  notes?: string;
  photoDataUrl?: string;
  createdAt: string;
  createdAtIso: string;
  /** Server-authoritative start timestamp (`started_at`) for strict duration validation */
  startedAtIso?: string;
  attendedAt?: string;
  attendedAtIso?: string;
  attendedBy?: string;
  resolvedAt?: string;
  resolvedAtIso?: string;
  resolvedBy?: string;
  resolutionNotes?: string;
  durationSeconds?: number;
  durationMinutes?: number;
  synced: boolean;
}

export interface MachinePowerDowntimeLog {
  id: string;
  plantIncidentId: string;
  machineId: string;
  department: Department;
  outageStartedAt: string;
  outageResolvedAt?: string;
  warmupRequirement: WarmupRequirement;
  warmupDecisionById?: string;
  warmupDecisionByName?: string;
  warmupStatus: WarmupLogStatus;
  warmupStartedAt?: string;
  warmupCompletedAt?: string;
  completedById?: string;
  completedByName?: string;
  outageMinutes: number;
  warmupMinutes: number;
  totalDowntimeMinutes: number;
  createdAt?: string;
  updatedAt?: string;
  synced: boolean;
}

/**
 * STRICT PERMISSION: ONLY Leaders (`supervisor`) and Administrators (`admin`, `super_admin`)
 * can see and access the "Reportar Problema / Incidencia de Planta" button/form.
 * Strictly hidden from operators (`maquinista`).
 */
export function canUserReportPlantIncidents(user: Pick<AuthUser, 'role' | 'department'> | null): boolean {
  if (!user) return false;
  return (
    user.role === 'super_admin' ||
    user.role === 'admin' ||
    user.role === 'supervisor'
  );
}

/**
 * STRICT VISIBILITY: Leaders (`supervisor`) and Administrators (`admin`, `super_admin`)
 * can view, filter, and track/close plant incidents in `/supervision`.
 */
export function canUserViewPlantIncidents(user: Pick<AuthUser, 'role' | 'department'> | null): boolean {
  return canUserReportPlantIncidents(user);
}

// =============================================================================
// EXPEDIENTE TÉCNICO POR MÁQUINA (Notas de Mantenimiento y Permisos)
// =============================================================================

export type MaintenanceNoteType =
  | 'Preventivo'
  | 'Correctivo'
  | 'Calibración'
  | 'Refacción'
  | 'Observación';

export const MAINTENANCE_NOTE_TYPES: MaintenanceNoteType[] = [
  'Preventivo',
  'Correctivo',
  'Calibración',
  'Refacción',
  'Observación',
];

export interface MachineMaintenanceNote {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  department: Department;
  noteType: MaintenanceNoteType;
  title: string;
  content: string;
  downtimeMinutes?: number;
  authorName: string;
  authorEmployeeNumber?: string;
  createdAt: string;
  createdAtIso: string;
  synced: boolean;
}

/**
 * STRICT PERMISSION for Technical Machine Dossier ("Historial de Máquina"):
 * Visible for `super_admin`, `supervisor` / `admin` (within their department),
 * and users from the `Mantenimiento` department.
 * Hidden from standard production operators (`maquinista` outside `Mantenimiento`).
 */
export function canUserViewMachineHistory(
  user: Pick<AuthUser, 'role' | 'department'> | null
): boolean {
  if (!user) return false;
  if (user.role === 'super_admin' || user.role === 'supervisor' || user.role === 'admin') {
    return true;
  }
  return user.department === 'Mantenimiento';
}

// =============================================================================
// PISTA DE AUDITORÍA INMUTABLE — ISO 9001 / ISO 13485 (`audit_logs`)
// =============================================================================

export type AuditActionType =
  | 'CREATE'
  | 'UPDATE'
  | 'SOFT_DELETE'
  | 'STATUS_CHANGE'
  | 'ARCHIVE_PURGE_MEDIA';

export type AuditEntityType =
  | 'user'
  | 'machine'
  | 'tpm_template'
  | 'ticket'
  | 'plant_incident'
  | 'archive'
  | 'electronic_signature'
  | 'sqdcp_log';

export interface AuditLogEntry {
  id: string;
  serverTimestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | string;
  department: Department;
  actionType: AuditActionType;
  entityType: AuditEntityType;
  entityId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: string;
  synced: boolean;
}

// =============================================================================
// FIRMAS ELECTRÓNICAS — 21 CFR PART 11 (`electronic_signatures`)
// =============================================================================

export interface ElectronicSignatureEntry {
  id: string;
  signedAt: string;
  signerEmployeeNumber: string;
  signerName: string;
  signerRole: UserRole | string;
  department: Department;
  meaning: string;
  entityType: string;
  entityId: string;
  archiveReference?: string;
  verificationMethod: 'bcrypt_password' | 'offline_verifier';
  recordHash?: string;
  synced: boolean;
}

// =============================================================================
// TABLERO DE GESTIÓN DIARIA — SQDCP (`sqdcp_logs`)
// =============================================================================

export type SqdcpShift = 'Día' | 'Noche';

export type SqdcpPeriodMode = 'diario' | 'semanal' | 'mensual';

export const SQDCP_FPY_TARGET_PCT = 98;
export const SQDCP_SAFETY_TARGET = 0;

export const SQDCP_QUICK_NOTE_CHIPS: readonly string[] = [
  'Cambio de herramienta',
  'Cambio de barra',
  'Cambio de orden / Setup',
  'Atrazo en CMM / Mediciones',
  'Bajón de luz / Warm-up',
  'Falta de agua',
  'Alarma en máquina',
] as const;

export interface SqdcpLog {
  id: string;
  /** Deterministic unique slot key `${machineId}|${workDate}|${shift}` for offline deduplication */
  slotKey: string;
  machineId: string;
  department: Department;
  workDate: string; // YYYY-MM-DD
  shift: SqdcpShift;
  operatorId: string;
  employeeNumber: string; // e.g. '#3167'
  safetyIncidents: number;
  pallet1Pieces: number;
  pallet2Pieces: number | null;
  pallet1Scrap: number;
  pallet2Scrap: number | null;
  fpyQualityPct: number | null;
  pallet1DowntimeMinutes: number;
  pallet2DowntimeMinutes: number | null;
  attendance: boolean;
  notesActions: string | null;
  createdAt: string;
  updatedAt: string;
  synced: boolean;
}

export interface SqdcpLogInput {
  machineId: string;
  workDate: string; // YYYY-MM-DD
  shift: SqdcpShift;
  safetyIncidents: number;
  pallet1Pieces: number;
  pallet2Pieces: number | null;
  pallet1Scrap: number;
  pallet2Scrap: number | null;
  pallet1DowntimeMinutes: number;
  pallet2DowntimeMinutes: number | null;
  attendance: boolean;
  notesActions: string | null;
}

export function buildSqdcpSlotKey(
  machineId: string,
  workDate: string,
  shift: SqdcpShift
): string {
  return `${machineId}|${workDate}|${shift}`;
}

export function normalizeSqdcpEmployeeTag(employeeNumber: string): string {
  const clean = employeeNumber.trim().replace(/^#+/, '');
  return clean ? `#${clean}` : '#0';
}

export function isNakamuraMachine(
  asset?: Pick<Asset, 'name' | 'area' | 'code'> | null
): boolean {
  if (!asset) return false;
  const hay = `${asset.name ?? ''} ${asset.area ?? ''} ${asset.code ?? ''}`.toLowerCase();
  return hay.includes('nakamura');
}

/**
 * Official floor formula for Quality FPY (%):
 * total_piezas = pallet1_pieces + COALESCE(pallet2_pieces, 0)
 * total_scrap  = pallet1_scrap  + COALESCE(pallet2_scrap, 0)
 * If total_piezas > 0: ROUND(((total_piezas - total_scrap) / total_piezas) * 100, 1)
 * Else: null (rendered as '-')
 */
export function calculateSqdcpFpy(
  pallet1Pieces: number,
  pallet2Pieces: number | null | undefined,
  pallet1Scrap: number,
  pallet2Scrap: number | null | undefined
): number | null {
  const p1 = Math.max(0, Math.floor(Number(pallet1Pieces) || 0));
  const p2 =
    pallet2Pieces === null || pallet2Pieces === undefined
      ? 0
      : Math.max(0, Math.floor(Number(pallet2Pieces) || 0));
  const s1 = Math.max(0, Math.floor(Number(pallet1Scrap) || 0));
  const s2 =
    pallet2Scrap === null || pallet2Scrap === undefined
      ? 0
      : Math.max(0, Math.floor(Number(pallet2Scrap) || 0));

  const totalPieces = p1 + p2;
  if (totalPieces <= 0) return null;
  const totalScrap = Math.min(totalPieces, s1 + s2);
  const rawPct = ((totalPieces - totalScrap) / totalPieces) * 100;
  return Math.round(rawPct * 10) / 10;
}

export function formatSqdcpFpy(fpy: number | null | undefined): string {
  if (fpy === null || fpy === undefined || !Number.isFinite(fpy)) return '-';
  const rounded = Math.round(fpy * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export function formatSqdcpDowntime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '-';
  const safe = Math.max(0, Math.floor(minutes));
  if (safe === 0) return '0 min';
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs} hr`;
  return `${hrs} hr ${mins} min`;
}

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

export type AssetStatus = 'Operativa' | 'Advertencia' | 'Con Falla';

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

export interface UserProfileRecord extends AuthUser {
  /** Legacy / local-dev-only; never persisted in plaintext for Supabase-backed profiles */
  password?: string;
  /** Salted SHA-256 verifier used strictly for offline fallback on tablets without Wi-Fi */
  offlineVerifier?: string;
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
  created_at?: string;
}

export interface Asset {
  id: string;
  code: string;
  name: string;
  model: string;
  area: PlantArea;
  department?: Department;
  status: AssetStatus;
  lastAuditAt: string;
  lastCompliance: number;
  defaultTemplateId: string;
  operator: string;
}

export interface ChecklistItem {
  id: string;
  order: number;
  title: string;
  question: string;
  acceptanceCriteria: string;
  categoryTag: string;
  criticalSafety?: boolean;
}

export interface AuditTemplate {
  id: string;
  name: string;
  category: ChecklistCategory;
  estimatedMinutes: number;
  frequency: string;
  applicableAreas: PlantArea[];
  items: ChecklistItem[];
}

export interface AuditAnswer {
  itemId: string;
  status: AnswerStatus;
  comment?: string;
  severity?: Severity;
  photoDataUrl?: string;
  answeredAt: string;
}

export interface AuditRun {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  area: PlantArea;
  department?: Department;
  templateId: string;
  templateName: string;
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

export interface Finding {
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
  resolvedBy?: string;
  reportedBy: string;
  createdAt: string;
  createdAtIso?: string;
  responseMinutes?: number;
  assignedTo?: string;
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

export interface PlantIncident {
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

/**
 * STRICT PERMISSION: ONLY users with role `supervisor` (Líder) in `Maquinado` or `Calidad`
 * can see and access the "Reportar Problema de Planta" button/form.
 */
export function canUserReportPlantIncidents(user: Pick<AuthUser, 'role' | 'department'> | null): boolean {
  if (!user) return false;
  return (
    user.role === 'supervisor' &&
    PLANT_INCIDENT_ALLOWED_DEPARTMENTS.includes(user.department)
  );
}

/**
 * STRICT VISIBILITY: Leaders (`supervisor`) of `Maquinado` or `Calidad`, plus `super_admin`
 * can view, filter, and track/close plant incidents in `/supervision`.
 */
export function canUserViewPlantIncidents(user: Pick<AuthUser, 'role' | 'department'> | null): boolean {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  return canUserReportPlantIncidents(user);
}

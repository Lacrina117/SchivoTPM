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

export type PlantArea = 'GROB 350' | 'Nakamura-Tome';

export const PLANT_AREAS: PlantArea[] = ['GROB 350', 'Nakamura-Tome'];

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
}

export interface UserProfileRecord extends AuthUser {
  password: string;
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

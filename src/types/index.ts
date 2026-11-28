export type PlantArea = 'Tornos CNC' | 'Centros de Maquinado' | 'Ensamble';

export type AssetStatus = 'Operativa' | 'Advertencia' | 'Con Falla';

export type ChecklistCategory = 'TPM' | '5S' | 'LPA' | 'Seguridad';

export type AnswerStatus = 'CUMPLE' | 'NO_CUMPLE' | 'NA';

export type Severity = 'Leve' | 'Media' | 'Critica';

export type FindingStatus = 'Abierto' | 'En Proceso' | 'Resuelto';

export type UserRole = 'maquinista' | 'supervisor' | 'admin';

export type ShiftName = 'Turno Día' | 'Turno Noche';

export interface AuthUser {
  id: string;
  employeeNumber: string;
  name: string;
  role: UserRole;
  title: string;
  shift: ShiftName;
  shiftHours: string;
  area?: PlantArea;
  plant: string;
}

export interface Asset {
  id: string;
  code: string;
  name: string;
  model: string;
  area: PlantArea;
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
  'Tornos CNC': number;
  'Centros de Maquinado': number;
  Ensamble: number;
}

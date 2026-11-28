import type {
  Asset,
  AuditTemplate,
  Finding,
  WeeklyCompliancePoint,
  AuditRun,
} from '../types';

export const CURRENT_OPERATOR = {
  name: 'Supervisor Principal',
  badge: '9001',
  role: 'Supervisor / Líder',
  shift: 'Turno Día (7:00 AM - 7:00 PM)',
  plant: 'Schivo Manufacturing Mexico SA de CV',
};

// Base limpia de producción: sin máquinas, plantillas, auditorías ni hallazgos de prueba precargados.
// Los supervisores / líderes dan de alta las máquinas reales, sus puntos TPM/5S y a los maquinistas desde Admin.
export const INITIAL_ASSETS: Asset[] = [];

export const AUDIT_TEMPLATES: AuditTemplate[] = [];

export const INITIAL_FINDINGS: Finding[] = [];

export const INITIAL_AUDIT_RUNS: AuditRun[] = [];

export const WEEKLY_COMPLIANCE_DATA: WeeklyCompliancePoint[] = [];

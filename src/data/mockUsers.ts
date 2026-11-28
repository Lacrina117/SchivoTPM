import type { UserProfileRecord } from '../types/database';

export type { UserProfileRecord };

export const PLANT_OFFICIAL_NAME = 'Schivo Manufacturing Mexico SA de CV';

/**
 * Perfiles iniciales (Mock / arranque local y pruebas inmediatas):
 * - Admin Principal (`super_admin`): #0001 / schivo2026 (y #3100 / 0117) — acceso libre a todos los departamentos
 * - Supervisores de Maquinado: #9001 / admin123, #9002 / lider123
 * - Operadores de Maquinado: #1001 / 1234, #1002 / 1234, #1003 / 1234
 */
export const INITIAL_USER_PROFILES: UserProfileRecord[] = [
  {
    id: 'usr-0001',
    employeeNumber: '0001',
    name: 'Admin Principal',
    role: 'super_admin',
    title: 'Administrador Principal de Planta',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
    department: 'Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: 'schivo2026',
    active: true,
  },
  {
    id: 'usr-3100',
    employeeNumber: '3100',
    name: 'Admin',
    role: 'super_admin',
    title: 'Admin',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
    department: 'Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: '0117',
    active: true,
  },
  {
    id: 'usr-9001',
    employeeNumber: '9001',
    name: 'Supervisor Maquinado Día',
    role: 'supervisor',
    title: 'Supervisor CNC',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
    department: 'Maquinado',
    area: 'Centros de Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: 'admin123',
    active: true,
  },
  {
    id: 'usr-9002',
    employeeNumber: '9002',
    name: 'Jefe de Turno Noche',
    role: 'supervisor',
    title: 'Líder de Producción Nocturno',
    shift: 'Turno Noche',
    shiftHours: 'Turno Noche (7:00 PM - 7:00 AM)',
    department: 'Maquinado',
    area: 'Centros de Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: 'lider123',
    active: true,
  },
  {
    id: 'usr-1001',
    employeeNumber: '1001',
    name: 'Carlos Mendoza',
    role: 'maquinista',
    title: 'Operador de Maquinado',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
    department: 'Maquinado',
    area: 'Centros de Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: '1234',
    active: true,
  },
  {
    id: 'usr-1002',
    employeeNumber: '1002',
    name: 'Luis Hernández',
    role: 'maquinista',
    title: 'Operador de Maquinado',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
    department: 'Maquinado',
    area: 'Tornos CNC',
    plant: PLANT_OFFICIAL_NAME,
    password: '1234',
    active: true,
  },
  {
    id: 'usr-1003',
    employeeNumber: '1003',
    name: 'Miguel Ángel Torres',
    role: 'maquinista',
    title: 'Operador de Maquinado',
    shift: 'Turno Noche',
    shiftHours: 'Turno Noche (7:00 PM - 7:00 AM)',
    department: 'Maquinado',
    area: 'Centros de Maquinado',
    plant: PLANT_OFFICIAL_NAME,
    password: '1234',
    active: true,
  },
];

export const INITIAL_SUPERVISOR_PROFILES: UserProfileRecord[] = INITIAL_USER_PROFILES;

export const INITIAL_SUPERVISOR_PROFILE = INITIAL_USER_PROFILES[0];

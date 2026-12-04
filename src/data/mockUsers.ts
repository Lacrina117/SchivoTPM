import type { UserProfileRecord } from '../types/database';

export type { UserProfileRecord };

export const PLANT_OFFICIAL_NAME = 'Schivo Manufacturing Mexico SA de CV';

/**
 * Directorio de referencia para entorno local sin Supabase.
 * SEGURIDAD ZERO TRUST: Nunca almacenar contraseñas en texto plano ni hashes en el código fuente.
 * La autenticación de producción se valida exclusivamente en servidor vía Supabase (`pgcrypto` bcrypt).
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
    active: true,
    isActive: true,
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
    area: 'GROB 350',
    plant: PLANT_OFFICIAL_NAME,
    active: true,
    isActive: true,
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
    area: 'GROB 350',
    plant: PLANT_OFFICIAL_NAME,
    active: true,
    isActive: true,
  },
];

export const INITIAL_SUPERVISOR_PROFILES: UserProfileRecord[] = INITIAL_USER_PROFILES;

export const INITIAL_SUPERVISOR_PROFILE = INITIAL_USER_PROFILES[0];

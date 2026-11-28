import type { AuthUser } from '../types';

export interface UserProfileRecord extends AuthUser {
  password?: string;
  active?: boolean;
}

export const PLANT_OFFICIAL_NAME = 'Schivo Manufacturing Mexico SA de CV';

/**
 * Cuentas iniciales de Supervisores / Líderes (#9001 y #9002) para el arranque
 * y validación inmediata de la Alarma de Entrega de Turno.
 * Los maquinistas se dan de alta exclusivamente desde Admin por un Supervisor / Líder.
 */
export const INITIAL_SUPERVISOR_PROFILES: UserProfileRecord[] = [
  {
    id: 'usr-9001',
    employeeNumber: '9001',
    name: 'Ing. Roberto Garza',
    role: 'supervisor',
    title: 'Supervisor CNC',
    shift: 'Turno Día',
    shiftHours: 'Turno Día (7:00 AM - 7:00 PM)',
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
    plant: PLANT_OFFICIAL_NAME,
    password: 'lider123',
    active: true,
  },
];

export const INITIAL_SUPERVISOR_PROFILE = INITIAL_SUPERVISOR_PROFILES[0];

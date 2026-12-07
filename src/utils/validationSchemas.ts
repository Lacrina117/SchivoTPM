import { z } from 'zod';
import { DEPARTMENTS, MAINTENANCE_NOTE_TYPES } from '../types/database';

/**
 * Strict Zero Trust Input Validation Schemas (OWASP A03 / CWE-20).
 * Applied on all critical client entry points and mirrored by PostgreSQL CHECK constraints.
 */

const departmentTuple = DEPARTMENTS as [
  'Maquinado',
  'Calidad',
  'Producción',
  'Mantenimiento',
  'Toolstore',
];

const noteTypeTuple = MAINTENANCE_NOTE_TYPES as [
  'Preventivo',
  'Correctivo',
  'Calibración',
  'Refacción',
  'Observación',
];

/** Strips dangerous ASCII control chars (except newlines/tabs) without mangling Spanish accents */
export function sanitizeControlChars(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export const employeeNumberSchema = z
  .string()
  .transform((v) => sanitizeControlChars(v).replace(/^#/, ''))
  .pipe(
    z
      .string()
      .min(1, 'Ingresa un número de empleado válido.')
      .max(32, 'El número de empleado no puede superar 32 caracteres.')
      .regex(/^[A-Za-z0-9_-]+$/, 'El número de empleado solo permite letras, números, guion y guion bajo.')
  );

export const passwordSchema = z
  .string()
  .transform((v) => v.trim())
  .pipe(
    z
      .string()
      .min(4, 'La contraseña debe tener al menos 4 caracteres.')
      .max(128, 'La contraseña no puede superar 128 caracteres.')
  );

export const loginCredentialsSchema = z.object({
  employeeNumber: employeeNumberSchema,
  password: passwordSchema,
  department: z.enum(departmentTuple),
});

export const createEmployeeSchema = z.object({
  employeeNumber: employeeNumberSchema,
  name: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(
      z
        .string()
        .min(2, 'El nombre completo debe tener al menos 2 caracteres.')
        .max(120, 'El nombre completo no puede superar 120 caracteres.')
    ),
  role: z.enum(['maquinista', 'supervisor', 'admin', 'super_admin']),
  title: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().max(120, 'El puesto no puede superar 120 caracteres.'))
    .optional(),
  shift: z.enum(['Turno Día', 'Turno Noche']),
  department: z.enum(departmentTuple),
  area: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().max(80, 'El área no puede superar 80 caracteres.'))
    .optional(),
  password: passwordSchema,
});

export const updateEmployeeSchema = createEmployeeSchema.omit({ password: true });

export const resetPasswordSchema = z.object({
  employeeNumber: employeeNumberSchema,
  newPassword: passwordSchema,
});

export const machineCodeSchema = z
  .string()
  .transform((v) => sanitizeControlChars(v).toUpperCase())
  .pipe(
    z
      .string()
      .min(2, 'El código de máquina debe tener al menos 2 caracteres.')
      .max(64, 'El código de máquina no puede superar 64 caracteres.')
      .regex(
        /^[A-Z0-9._\-\s]+$/,
        'El código de máquina solo permite letras, números, espacios, punto, guion y guion bajo.'
      )
  );

export const assetInputSchema = z.object({
  code: machineCodeSchema,
  name: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(
      z
        .string()
        .min(2, 'El nombre de la máquina debe tener al menos 2 caracteres.')
        .max(150, 'El nombre de la máquina no puede superar 150 caracteres.')
    ),
  model: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().min(1, 'Especifica el modelo del equipo.').max(120)),
  area: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().min(1, 'Especifica el área.').max(80)),
  department: z.enum(departmentTuple).optional(),
  operator: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().max(120)),
});

export const auditReasonSchema = z
  .string()
  .transform(sanitizeControlChars)
  .pipe(
    z
      .string()
      .min(5, 'El motivo de auditoría debe tener al menos 5 caracteres.')
      .max(500, 'El motivo de auditoría no puede superar 500 caracteres.')
  );

export const ticketInputSchema = z.object({
  assetId: z.string().min(1).max(120),
  category: z.enum(['TPM', '5S', 'LPA', 'Seguridad']),
  itemTitle: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().min(2, 'El título del hallazgo es obligatorio.').max(250)),
  description: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(
      z
        .string()
        .min(3, 'Describe la falla con al menos 3 caracteres.')
        .max(2000, 'La descripción no puede superar 2000 caracteres.')
    ),
  severity: z.enum(['Leve', 'Media', 'Critica']),
  stopMachine: z.boolean().optional(),
});

export const resolveTicketSchema = z.object({
  rootCause: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(
      z
        .string()
        .min(5, 'Documenta la causa raíz y acción correctiva (mín. 5 caracteres).')
        .max(2000, 'La causa raíz no puede superar 2000 caracteres.')
    ),
  signaturePassword: passwordSchema.optional(),
});

export const machineNoteSchema = z.object({
  assetId: z.string().min(1).max(120),
  noteType: z.enum(noteTypeTuple),
  title: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().min(2, 'El título de la nota es obligatorio.').max(200)),
  content: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(z.string().min(3, 'El contenido técnico es obligatorio.').max(3000)),
  downtimeMinutes: z.number().int().min(0).max(525600).optional(),
});

export const archivePurgeSchema = z.object({
  year: z.number().int().min(2020, 'Año de respaldo inválido.').max(2100, 'Año de respaldo inválido.'),
  month: z.number().int().min(1, 'Mes de respaldo inválido.').max(12, 'Mes de respaldo inválido.'),
  archiveReference: z
    .string()
    .transform(sanitizeControlChars)
    .pipe(
      z
        .string()
        .min(8, 'Especifica la ubicación oficial del respaldo (mín. 8 caracteres).')
        .max(300, 'La referencia de archivo no puede superar 300 caracteres.')
    ),
  password: passwordSchema,
});

export const qrPayloadSchema = z
  .string()
  .transform(sanitizeControlChars)
  .pipe(z.string().min(1).max(200));

export const sqdcpLogInputSchema = z
  .object({
    machineId: z
      .string()
      .transform(sanitizeControlChars)
      .pipe(z.string().min(1, 'Selecciona una máquina válida.').max(120)),
    workDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha operativa debe tener formato YYYY-MM-DD.'),
    shift: z.enum(['Día', 'Noche'], {
      error: 'El turno debe ser Día o Noche.',
    }),
    safetyIncidents: z
      .number()
      .int('Los incidentes de seguridad deben ser un número entero.')
      .min(0, 'Los incidentes de seguridad no pueden ser negativos.')
      .max(999, 'Valor de incidentes de seguridad fuera de rango.'),
    pallet1Pieces: z
      .number()
      .int('Las piezas de Pallet 1 deben ser un número entero.')
      .min(0, 'Las piezas de Pallet 1 no pueden ser negativas.')
      .max(100000, 'Las piezas de Pallet 1 exceden el límite permitido.'),
    pallet2Pieces: z
      .number()
      .int('Las piezas de Pallet 2 deben ser un número entero.')
      .min(0, 'Las piezas de Pallet 2 no pueden ser negativas.')
      .max(100000, 'Las piezas de Pallet 2 exceden el límite permitido.')
      .nullable(),
    pallet1Scrap: z
      .number()
      .int('El SCRAP de Pallet 1 debe ser un número entero.')
      .min(0, 'El SCRAP de Pallet 1 no puede ser negativo.')
      .max(100000, 'El SCRAP de Pallet 1 excede el límite permitido.'),
    pallet2Scrap: z
      .number()
      .int('El SCRAP de Pallet 2 debe ser un número entero.')
      .min(0, 'El SCRAP de Pallet 2 no puede ser negativo.')
      .max(100000, 'El SCRAP de Pallet 2 excede el límite permitido.')
      .nullable(),
    pallet1DowntimeMinutes: z
      .number()
      .int('El Tiempo Muerto de Pallet 1 debe ser un número entero en minutos.')
      .min(0, 'El Tiempo Muerto de Pallet 1 no puede ser negativo.')
      .max(1440, 'El Tiempo Muerto de Pallet 1 no puede superar 24 horas (1,440 min).'),
    pallet2DowntimeMinutes: z
      .number()
      .int('El Tiempo Muerto de Pallet 2 debe ser un número entero en minutos.')
      .min(0, 'El Tiempo Muerto de Pallet 2 no puede ser negativo.')
      .max(1440, 'El Tiempo Muerto de Pallet 2 no puede superar 24 horas (1,440 min).')
      .nullable(),
    attendance: z.boolean(),
    notesActions: z
      .string()
      .transform(sanitizeControlChars)
      .pipe(z.string().max(2000, 'Las notas/acciones no pueden superar 2,000 caracteres.'))
      .transform((v) => (v.length > 0 ? v : null))
      .nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.pallet1Scrap > data.pallet1Pieces) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pallet1Scrap'],
        message: 'El SCRAP de Pallet 1 no puede exceder las piezas maquinadas en Pallet 1.',
      });
    }
    if (data.pallet2Pieces === null) {
      if (data.pallet2Scrap !== null && data.pallet2Scrap > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pallet2Scrap'],
          message: 'No puedes registrar SCRAP de Pallet 2 sin activar Pallet 2.',
        });
      }
    } else if (data.pallet2Scrap !== null && data.pallet2Scrap > data.pallet2Pieces) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pallet2Scrap'],
        message: 'El SCRAP de Pallet 2 no puede exceder las piezas maquinadas en Pallet 2.',
      });
    }
  });

export function formatZodError(error: z.ZodError): string {
  return error.issues[0]?.message || 'Los datos ingresados no cumplen el formato requerido.';
}

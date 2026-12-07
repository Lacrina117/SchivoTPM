import {
  buildSqdcpSlotKey,
  calculateSqdcpFpy,
  type Asset,
  type SqdcpLog,
  type SqdcpShift,
} from '../types/database';
import { getCurrentShiftBounds } from './shiftHandoverCheck';

export interface SqdcpDayColumn {
  date: string; // YYYY-MM-DD
  dayIndexMon0: number; // 0 = Lunes .. 6 = Domingo
  shortLetter: string; // L, M, M, J, V, S, D
  dayName: string; // Lunes .. Domingo
  shortDate: string; // DD/MM
  inSelectedMonth: boolean;
}

export interface SqdcpWeekBlock {
  weekIndex: number; // 1-based within month
  mondayYmd: string;
  sundayYmd: string;
  label: string;
  days: SqdcpDayColumn[];
}

export interface SqdcpPeriodSummary {
  shiftsCaptured: number;
  totalSafetyIncidents: number;
  totalPallet1Pieces: number;
  totalPallet2Pieces: number;
  hasPallet2Data: boolean;
  totalPieces: number;
  totalPallet1Scrap: number;
  totalPallet2Scrap: number;
  totalScrap: number;
  weightedFpyPct: number | null;
  averageShiftFpyPct: number | null;
  totalPallet1DowntimeMinutes: number;
  totalPallet2DowntimeMinutes: number;
  totalDowntimeMinutes: number;
  attendanceCount: number;
}

const DAY_NAMES_MON_TO_SUN = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
] as const;

const DAY_LETTERS_MON_TO_SUN = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;

export const SPANISH_MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

export function formatLocalDateYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDateYmd(ymd: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd ?? '').trim());
  if (!match) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0);
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const d = parseLocalDateYmd(ymd);
  d.setDate(d.getDate() + deltaDays);
  return formatLocalDateYmd(d);
}

export function formatShortDateDm(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${parts[2]}/${parts[1]}`;
}

export function formatLongDateEs(ymd: string): string {
  const d = parseLocalDateYmd(ymd);
  const mon0 = (d.getDay() + 6) % 7;
  return `${DAY_NAMES_MON_TO_SUN[mon0]} ${d.getDate()} de ${SPANISH_MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

export function getCurrentOperationalShiftInfo(now: Date = new Date()): {
  workDate: string;
  shift: SqdcpShift;
  shiftLabel: 'Turno Día' | 'Turno Noche';
} {
  const { start, shift } = getCurrentShiftBounds(now);
  const workDate = formatLocalDateYmd(start);
  const sqdcpShift: SqdcpShift = shift === 'Turno Noche' ? 'Noche' : 'Día';
  return {
    workDate,
    shift: sqdcpShift,
    shiftLabel: shift,
  };
}

export function getMondayOfWeekYmd(ymd: string): string {
  const d = parseLocalDateYmd(ymd);
  const mon0 = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - mon0);
  return formatLocalDateYmd(d);
}

export function buildSingleDayColumn(ymd: string): SqdcpDayColumn {
  const d = parseLocalDateYmd(ymd);
  const mon0 = (d.getDay() + 6) % 7;
  return {
    date: ymd,
    dayIndexMon0: mon0,
    shortLetter: DAY_LETTERS_MON_TO_SUN[mon0],
    dayName: DAY_NAMES_MON_TO_SUN[mon0],
    shortDate: formatShortDateDm(ymd),
    inSelectedMonth: true,
  };
}

export function getWeekDaysFromMonday(
  mondayYmd: string,
  targetMonth0To11?: number,
  targetYear?: number
): SqdcpDayColumn[] {
  const start = parseLocalDateYmd(getMondayOfWeekYmd(mondayYmd));
  const days: SqdcpDayColumn[] = [];
  for (let i = 0; i < 7; i += 1) {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12, 0, 0, 0);
    const ymd = formatLocalDateYmd(cur);
    const inSelectedMonth =
      targetMonth0To11 === undefined || targetYear === undefined
        ? true
        : cur.getMonth() === targetMonth0To11 && cur.getFullYear() === targetYear;
    days.push({
      date: ymd,
      dayIndexMon0: i,
      shortLetter: DAY_LETTERS_MON_TO_SUN[i],
      dayName: DAY_NAMES_MON_TO_SUN[i],
      shortDate: formatShortDateDm(ymd),
      inSelectedMonth,
    });
  }
  return days;
}

export function getMonthWeekBlocks(year: number, month1To12: number): SqdcpWeekBlock[] {
  const monthIdx = Math.max(0, Math.min(11, month1To12 - 1));
  const firstOfMonth = new Date(year, monthIdx, 1, 12, 0, 0, 0);
  const lastOfMonth = new Date(year, monthIdx + 1, 0, 12, 0, 0, 0);
  const lastYmd = formatLocalDateYmd(lastOfMonth);

  const blocks: SqdcpWeekBlock[] = [];
  let cursorMonday = getMondayOfWeekYmd(formatLocalDateYmd(firstOfMonth));
  let weekIndex = 1;

  while (cursorMonday <= lastYmd && weekIndex <= 6) {
    const days = getWeekDaysFromMonday(cursorMonday, monthIdx, year);
    const sundayYmd = days[6].date;
    blocks.push({
      weekIndex,
      mondayYmd: cursorMonday,
      sundayYmd,
      label: `Semana ${weekIndex} (${formatShortDateDm(cursorMonday)} – ${formatShortDateDm(sundayYmd)})`,
      days,
    });
    cursorMonday = addDaysYmd(cursorMonday, 7);
    weekIndex += 1;
  }

  return blocks;
}

export function buildSqdcpLogLookup(logs: SqdcpLog[]): Map<string, SqdcpLog> {
  const map = new Map<string, SqdcpLog>();
  for (const log of logs) {
    map.set(buildSqdcpSlotKey(log.machineId, log.workDate, log.shift), log);
  }
  return map;
}

export function computeSqdcpPeriodSummary(logs: SqdcpLog[]): SqdcpPeriodSummary {
  let totalSafetyIncidents = 0;
  let totalPallet1Pieces = 0;
  let totalPallet2Pieces = 0;
  let hasPallet2Data = false;
  let totalPallet1Scrap = 0;
  let totalPallet2Scrap = 0;
  let totalPallet1DowntimeMinutes = 0;
  let totalPallet2DowntimeMinutes = 0;
  let attendanceCount = 0;
  let fpySum = 0;
  let fpyCount = 0;

  for (const log of logs) {
    totalSafetyIncidents += log.safetyIncidents;
    totalPallet1Pieces += log.pallet1Pieces;
    if (log.pallet2Pieces !== null) {
      hasPallet2Data = true;
      totalPallet2Pieces += log.pallet2Pieces;
    }
    totalPallet1Scrap += log.pallet1Scrap;
    if (log.pallet2Scrap !== null) {
      hasPallet2Data = true;
      totalPallet2Scrap += log.pallet2Scrap;
    }
    totalPallet1DowntimeMinutes += log.pallet1DowntimeMinutes;
    if (log.pallet2DowntimeMinutes !== null) {
      hasPallet2Data = true;
      totalPallet2DowntimeMinutes += log.pallet2DowntimeMinutes;
    }
    if (log.attendance) attendanceCount += 1;
    if (log.fpyQualityPct !== null && Number.isFinite(log.fpyQualityPct)) {
      fpySum += log.fpyQualityPct;
      fpyCount += 1;
    }
  }

  const totalPieces = totalPallet1Pieces + totalPallet2Pieces;
  const totalScrap = totalPallet1Scrap + totalPallet2Scrap;
  const weightedFpyPct = calculateSqdcpFpy(
    totalPallet1Pieces,
    hasPallet2Data ? totalPallet2Pieces : null,
    totalPallet1Scrap,
    hasPallet2Data ? totalPallet2Scrap : null
  );
  const averageShiftFpyPct = fpyCount > 0 ? Math.round((fpySum / fpyCount) * 10) / 10 : null;
  const totalDowntimeMinutes = totalPallet1DowntimeMinutes + totalPallet2DowntimeMinutes;

  return {
    shiftsCaptured: logs.length,
    totalSafetyIncidents,
    totalPallet1Pieces,
    totalPallet2Pieces,
    hasPallet2Data,
    totalPieces,
    totalPallet1Scrap,
    totalPallet2Scrap,
    totalScrap,
    weightedFpyPct,
    averageShiftFpyPct,
    totalPallet1DowntimeMinutes,
    totalPallet2DowntimeMinutes,
    totalDowntimeMinutes,
    attendanceCount,
  };
}

/**
 * Sorts active Maquinado machines in clear shop-floor order:
 * GROB 1, GROB 2, GROB 3, GROB 4, Nakamura 1, then any other active machines alphabetically.
 */
export function sortSqdcpMachines(assets: Asset[]): Asset[] {
  return [...assets].sort((a, b) => {
    const aIsGrob = a.name.toLowerCase().includes('grob') ? 0 : a.name.toLowerCase().includes('nakamura') ? 1 : 2;
    const bIsGrob = b.name.toLowerCase().includes('grob') ? 0 : b.name.toLowerCase().includes('nakamura') ? 1 : 2;
    if (aIsGrob !== bIsGrob) return aIsGrob - bIsGrob;
    return a.name.localeCompare(b.name, 'es', { numeric: true });
  });
}

/**
 * Neutralizes Excel / CSV Formula Injection (OWASP A03 / CWE-1236) on free-text spreadsheet cells:
 * Prefixes `'` whenever a trimmed non-empty string begins with `=`, `+`, `-`, `@`, `\t`, or `\r`.
 */
export function sanitizeSpreadsheetText(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = String(raw).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!cleaned) return '';
  if (/^[=+\-@\t\r]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function sanitizeFilenameSegment(raw: string): string {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '');
  return clean || 'Maquina';
}

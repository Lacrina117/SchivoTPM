import type { Asset, AuditRun, AuthUser, PlantArea, ShiftName } from '../types';

export const SHIFT_HOURS_LABELS: Record<ShiftName, string> = {
  'Turno Día': 'Turno Día (7:00 AM - 7:00 PM)',
  'Turno Noche': 'Turno Noche (7:00 PM - 7:00 AM)',
};

export function getShiftHoursLabel(shift: ShiftName): string {
  return SHIFT_HOURS_LABELS[shift] ?? SHIFT_HOURS_LABELS['Turno Día'];
}

export function getCurrentShiftBounds(now: Date = new Date()): {
  start: Date;
  end: Date;
  shift: ShiftName;
} {
  const hour = now.getHours();
  if (hour >= 7 && hour < 19) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 19, 0, 0, 0);
    return { start, end, shift: 'Turno Día' };
  }
  if (hour >= 19) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 19, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 7, 0, 0, 0);
    return { start, end, shift: 'Turno Noche' };
  }
  // 00:00 - 06:59 belongs to the Night shift that started yesterday at 7:00 PM
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 19, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 0, 0, 0);
  return { start, end, shift: 'Turno Noche' };
}

export function isRunInCurrentShift(run: AuditRun, now: Date = new Date()): boolean {
  const ts = getRunTimestampMs(run);
  const { start, end, shift: currentShift } = getCurrentShiftBounds(now);
  const shiftLower = (run.shift ?? '').toLowerCase();

  if (ts !== null) {
    if (ts < start.getTime() || ts >= end.getTime()) return false;
    // Allow outgoing shift workers finishing a late TPM within 2 hours past shift change
    // to be attributed to the outgoing (previous) shift instead of the incoming shift.
    const msSinceShiftStart = ts - start.getTime();
    const isGraceWindow = msSinceShiftStart >= 0 && msSinceShiftStart <= 2 * 60 * 60 * 1000;
    if (isGraceWindow) {
      if (currentShift === 'Turno Noche' && (shiftLower.includes('día') || shiftLower.includes('dia'))) {
        return false;
      }
      if (currentShift === 'Turno Día' && shiftLower.includes('noche')) {
        return false;
      }
    }
    return true;
  }
  return (run.completedAt ?? '').toLowerCase().startsWith('hoy');
}

export interface ShiftWindowInfo {
  currentShift: ShiftName;
  previousShift: ShiftName;
  previousShiftLabel: string;
  dateKey: string;
}

export interface HandoverOmission {
  assetId: string;
  assetCode: string;
  assetName: string;
  area: PlantArea;
  missingTpm: boolean;
  missing5s: boolean;
  responsibleName: string;
  employeeNumber: string | null;
}

export interface ShiftHandoverReport {
  windowInfo: ShiftWindowInfo;
  totalAssetsEvaluated: number;
  compliantCount: number;
  omissions: HandoverOmission[];
  isFullyCompliant: boolean;
  signature: string;
}

const HANDOVER_ACK_STORAGE_KEY = 'schivo_shift_handover_ack_v1';
const NEXT_SHIFT_ENTERED_KEY = 'schivo_next_shift_entered_v1';

interface StoredHandoverAck {
  key: string;
  signature: string;
  acknowledgedAt: string;
}

interface StoredNextShiftEntry {
  shiftKey: string;
  enteredBy: string;
  enteredAt: string;
}

function buildShiftKey(windowInfo: ShiftWindowInfo): string {
  return `${windowInfo.dateKey}|${windowInfo.currentShift}`;
}

/**
 * Records that someone belonging to the incoming/next shift has logged into the app.
 */
export function markNextShiftEntered(
  windowInfo: ShiftWindowInfo,
  user: Pick<AuthUser, 'employeeNumber' | 'name' | 'shift'>
): void {
  if (user.shift !== windowInfo.currentShift) return;
  const payload: StoredNextShiftEntry = {
    shiftKey: buildShiftKey(windowInfo),
    enteredBy: `${user.name} (#${user.employeeNumber})`,
    enteredAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(NEXT_SHIFT_ENTERED_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Returns true ONLY once at least one user from the incoming/next shift has logged into the app
 * (either the currently logged-in user belongs to the incoming shift, someone from that shift
 * already checked in on this device, or an audit run from the incoming shift already exists).
 */
export function hasNextShiftEntered(
  windowInfo: ShiftWindowInfo,
  auditRuns: AuditRun[],
  activeUser: Pick<AuthUser, 'shift'> | null,
  now: Date = new Date()
): boolean {
  if (activeUser && activeUser.shift === windowInfo.currentShift) {
    return true;
  }

  try {
    const raw = localStorage.getItem(NEXT_SHIFT_ENTERED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredNextShiftEntry;
      if (parsed.shiftKey === buildShiftKey(windowInfo)) {
        return true;
      }
    }
  } catch {
    // Ignore storage errors
  }

  // Cross-device signal: if any TPM run was already performed by the incoming shift
  return auditRuns.some((r) => isRunInCurrentShift(r, now));
}

/**
 * Determines current shift and the immediately preceding shift to audit:
 * - 07:00 – 18:59 -> Current: Turno Día  | Audits: Turno Noche anterior
 * - 19:00 – 06:59 -> Current: Turno Noche | Audits: Turno Día anterior
 * Uses the shift start date as dateKey so Turno Noche (19:00-06:59) keeps one consistent key past midnight.
 */
export function getShiftWindowInfo(now: Date = new Date()): ShiftWindowInfo {
  const { start, shift } = getCurrentShiftBounds(now);
  const year = start.getFullYear();
  const month = String(start.getMonth() + 1).padStart(2, '0');
  const day = String(start.getDate()).padStart(2, '0');
  const dateKey = `${year}-${month}-${day}`;

  if (shift === 'Turno Día') {
    return {
      currentShift: 'Turno Día',
      previousShift: 'Turno Noche',
      previousShiftLabel: 'Turno Noche anterior (7:00 PM - 7:00 AM)',
      dateKey,
    };
  }

  return {
    currentShift: 'Turno Noche',
    previousShift: 'Turno Día',
    previousShiftLabel: 'Turno Día anterior (7:00 AM - 7:00 PM)',
    dateKey,
  };
}

function parseOperatorInfo(operatorField: string | undefined): {
  responsibleName: string;
  employeeNumber: string | null;
} {
  const raw = (operatorField ?? '').trim();
  if (!raw || raw === 'Por asignar' || raw === 'Sin asignar') {
    return { responsibleName: 'Sin registro de operador', employeeNumber: null };
  }

  const hashMatch = raw.match(/^(.*?)\s*\(#?(\d+)\)$/);
  if (hashMatch) {
    return {
      responsibleName: hashMatch[1].trim() || 'Operador asignado',
      employeeNumber: hashMatch[2],
    };
  }

  return { responsibleName: raw, employeeNumber: null };
}

export function getRunTimestampMs(run: AuditRun): number | null {
  const isoCandidate = run.createdAtIso ?? run.answers?.[0]?.answeredAt;
  if (isoCandidate) {
    const parsed = Date.parse(isoCandidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

export function isRunToday(run: AuditRun, now: Date = new Date()): boolean {
  const ts = getRunTimestampMs(run);
  if (ts !== null) {
    const d = new Date(ts);
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }
  return (run.completedAt ?? '').toLowerCase().startsWith('hoy');
}

export function isRunWithinDays(run: AuditRun, days: number, now: Date = new Date()): boolean {
  const ts = getRunTimestampMs(run);
  if (ts !== null) {
    const diffMs = now.getTime() - ts;
    return diffMs >= -60_000 && diffMs <= days * 24 * 60 * 60 * 1000;
  }
  return true;
}

function runBelongsToPreviousShift(run: AuditRun, prevShift: ShiftName, now: Date = new Date()): boolean {
  const shiftLower = (run.shift ?? '').toLowerCase();
  const completedLower = (run.completedAt ?? '').toLowerCase();
  const ts = getRunTimestampMs(run);

  if (ts !== null) {
    // Previous shift window is roughly within the last 24 hours and before current shift start
    const ageHours = (now.getTime() - ts) / (1000 * 60 * 60);
    if (ageHours < 0 || ageHours > 26) {
      return false;
    }
    const runDate = new Date(ts);
    const runHour = runDate.getHours();
    if (prevShift === 'Turno Noche') {
      // Previous night shift: 19:00 yesterday through 06:59 today (+ up to 2h late exit grace for Turno Noche)
      const isYesterdayNight =
        runDate.getDate() !== now.getDate() && runHour >= 19;
      const isEarlyMorningToday =
        runDate.getDate() === now.getDate() && runHour < 7;
      const isLateNightHandover =
        runDate.getDate() === now.getDate() && runHour >= 7 && runHour < 9 && shiftLower.includes('noche');
      if (isYesterdayNight || isEarlyMorningToday || isLateNightHandover) return true;
      return shiftLower.includes('noche');
    } else {
      // Previous day shift: 07:00 - 18:59 (+ up to 2h late exit grace 19:00-20:59 if run.shift is Turno Día)
      const dayTarget = new Date(now);
      if (now.getHours() < 7) {
        dayTarget.setDate(dayTarget.getDate() - 1);
      }
      const sameTargetDay =
        runDate.getFullYear() === dayTarget.getFullYear() &&
        runDate.getMonth() === dayTarget.getMonth() &&
        runDate.getDate() === dayTarget.getDate();
      if (sameTargetDay && runHour >= 7 && runHour < 19) return true;
      return sameTargetDay && (shiftLower.includes('día') || shiftLower.includes('dia'));
    }
  }

  if (shiftLower.includes('anterior')) return true;
  if (prevShift === 'Turno Noche') {
    if (shiftLower.includes('noche') || completedLower.startsWith('ayer')) return true;
  } else {
    if (shiftLower.includes('día') || shiftLower.includes('dia') || completedLower.startsWith('hoy')) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates every active machine for TPM and 5S compliance in the immediately preceding shift.
 */
export function evaluatePreviousShiftHandover(
  assets: Asset[],
  auditRuns: AuditRun[],
  now: Date = new Date()
): ShiftHandoverReport {
  const windowInfo = getShiftWindowInfo(now);
  const omissions: HandoverOmission[] = [];

  assets.forEach((asset) => {
    const assetRuns = auditRuns.filter(
      (r) => r.assetId === asset.id && runBelongsToPreviousShift(r, windowInfo.previousShift, now)
    );

    const hasTpm = assetRuns.some((r) => r.category === 'TPM');
    const has5s = assetRuns.some(
      (r) => r.category === '5S' || r.templateName.toUpperCase().includes('5S')
    );

    // Note: If a machine completed a combined TPM/5S run today during a previous shift, count both
    const completedBothInSingleTpm5s = assetRuns.some(
      (r) => r.category === 'TPM' && r.templateName.toUpperCase().includes('5S')
    );

    const missingTpm = !hasTpm;
    const missing5s = !(has5s || completedBothInSingleTpm5s);

    if (missingTpm || missing5s) {
      const latestAnyRun = assetRuns[0] ?? auditRuns.find((r) => r.assetId === asset.id);
      const parsedOp = latestAnyRun
        ? {
            responsibleName: latestAnyRun.operatorName,
            employeeNumber: latestAnyRun.operatorEmployeeNumber ?? null,
          }
        : parseOperatorInfo(asset.operator);

      omissions.push({
        assetId: asset.id,
        assetCode: asset.code,
        assetName: asset.name,
        area: asset.area,
        missingTpm,
        missing5s,
        responsibleName: parsedOp.responsibleName,
        employeeNumber: parsedOp.employeeNumber,
      });
    }
  });

  const signature = omissions
    .map((o) => `${o.assetId}:${o.missingTpm ? 'T' : ''}${o.missing5s ? '5' : ''}`)
    .sort()
    .join('|');

  return {
    windowInfo,
    totalAssetsEvaluated: assets.length,
    compliantCount: Math.max(0, assets.length - omissions.length),
    omissions,
    isFullyCompliant: assets.length > 0 && omissions.length === 0,
    signature,
  };
}

function buildAckKey(windowInfo: ShiftWindowInfo, supervisorEmp: string): string {
  return `${windowInfo.dateKey}|${windowInfo.currentShift}|${supervisorEmp}`;
}

export function shouldShowHandoverAlert(
  report: ShiftHandoverReport,
  supervisorEmp: string
): boolean {
  if (report.totalAssetsEvaluated === 0) return false;

  const expectedKey = buildAckKey(report.windowInfo, supervisorEmp);
  try {
    const raw = localStorage.getItem(HANDOVER_ACK_STORAGE_KEY);
    if (!raw) return true;
    const stored = JSON.parse(raw) as StoredHandoverAck;

    // Different shift, different day, or different supervisor -> show!
    if (stored.key !== expectedKey) return true;

    // Same shift already reviewed: only re-show if new omissions appeared
    if (report.omissions.length > 0 && stored.signature !== report.signature) {
      return true;
    }

    return false;
  } catch {
    return true;
  }
}

export function acknowledgeShiftHandover(
  report: ShiftHandoverReport,
  supervisorEmp: string
): void {
  const payload: StoredHandoverAck = {
    key: buildAckKey(report.windowInfo, supervisorEmp),
    signature: report.signature,
    acknowledgedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(HANDOVER_ACK_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

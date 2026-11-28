import type { Asset, AuditRun, AuthUser, Department, PlantArea, ShiftName } from '../types';

export interface HandoverScope {
  department?: Department;
  area?: string;
}

export function normalizeAreaKey(area?: string | null): string {
  const clean = (area ?? '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'tornos cnc') return 'nakamura-tome';
  return clean;
}

/**
 * Returns the handover alert scope for the authenticated user:
 * - `super_admin` sees the whole plant (or selected department in Supervision).
 * - Operators and supervisors/leaders are scoped to their own `department`
 *   AND strictly to their own `area` whenever `user.area` is assigned
 *   (e.g. Nakamura-Tome only sees Nakamura-Tome, GROB 350 only sees GROB 350,
 *   and future departments isolate by department + area automatically).
 */
export function getUserHandoverScope(
  user: Pick<AuthUser, 'role' | 'department' | 'area'> | null
): HandoverScope {
  if (!user) return {};
  if (user.role === 'super_admin') return {};
  const trimmedArea = user.area?.trim();
  return {
    department: user.department ?? 'Maquinado',
    area: trimmedArea && trimmedArea.length > 0 ? trimmedArea : undefined,
  };
}

export function filterAssetsAndRunsByHandoverScope(
  assets: Asset[],
  auditRuns: AuditRun[],
  scope: HandoverScope
): { scopedAssets: Asset[]; scopedRuns: AuditRun[] } {
  const targetAreaKey = normalizeAreaKey(scope.area);
  const scopedAssets = assets.filter((a) => {
    const okDept = !scope.department || (a.department ?? 'Maquinado') === scope.department;
    const okArea = !targetAreaKey || normalizeAreaKey(a.area) === targetAreaKey;
    return okDept && okArea;
  });
  const scopedRuns = auditRuns.filter((r) => {
    const okDept = !scope.department || (r.department ?? 'Maquinado') === scope.department;
    const okArea = !targetAreaKey || normalizeAreaKey(r.area) === targetAreaKey;
    return okDept && okArea;
  });
  return { scopedAssets, scopedRuns };
}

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

const HANDOVER_ACK_STORAGE_KEY = 'schivo_shift_handover_ack_v2';
const NEXT_SHIFT_ENTERED_KEY = 'schivo_next_shift_entered_v2';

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

function buildScopeSuffix(scope?: HandoverScope): string {
  const dept = scope?.department ?? 'ALL_DEPTS';
  const areaKey = normalizeAreaKey(scope?.area) || 'ALL_AREAS';
  return `${dept}|${areaKey}`;
}

function buildShiftKey(windowInfo: ShiftWindowInfo, scope?: HandoverScope): string {
  return `${windowInfo.dateKey}|${windowInfo.currentShift}|${buildScopeSuffix(scope)}`;
}

function loadNextShiftEntries(): Record<string, StoredNextShiftEntry> {
  try {
    const raw = localStorage.getItem(NEXT_SHIFT_ENTERED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, StoredNextShiftEntry>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

/**
 * Records that someone belonging to the incoming/next shift in the given (department, area)
 * has logged into the app, without prematurely triggering alerts for other areas or departments.
 */
export function markNextShiftEntered(
  windowInfo: ShiftWindowInfo,
  user: Pick<AuthUser, 'employeeNumber' | 'name' | 'shift' | 'department' | 'area' | 'role'>,
  explicitScope?: HandoverScope
): void {
  if (user.shift !== windowInfo.currentShift) return;
  const scope = explicitScope ?? getUserHandoverScope(user);
  const shiftKey = buildShiftKey(windowInfo, scope);
  const payload: StoredNextShiftEntry = {
    shiftKey,
    enteredBy: `${user.name} (#${user.employeeNumber})`,
    enteredAt: new Date().toISOString(),
  };
  try {
    const existing = loadNextShiftEntries();
    // Prune entries from older dateKeys to keep storage tidy
    const pruned: Record<string, StoredNextShiftEntry> = {};
    Object.entries(existing).forEach(([k, v]) => {
      if (k.startsWith(`${windowInfo.dateKey}|`)) {
        pruned[k] = v;
      }
    });
    pruned[shiftKey] = payload;
    // Also mark department-wide scope so a supervisor watching all areas sees the check-in
    if (scope.department && scope.area) {
      const deptWideKey = buildShiftKey(windowInfo, { department: scope.department });
      pruned[deptWideKey] = payload;
    }
    localStorage.setItem(NEXT_SHIFT_ENTERED_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Returns true ONLY once at least one user from the incoming/next shift in the matching
 * (department, area) scope has logged into the app or recorded a TPM in the current shift.
 */
export function hasNextShiftEntered(
  windowInfo: ShiftWindowInfo,
  auditRuns: AuditRun[],
  activeUser: Pick<AuthUser, 'shift' | 'department' | 'area' | 'role'> | null,
  scope?: HandoverScope,
  now: Date = new Date()
): boolean {
  const effectiveScope = scope ?? getUserHandoverScope(activeUser);
  const targetAreaKey = normalizeAreaKey(effectiveScope.area);

  if (activeUser && activeUser.shift === windowInfo.currentShift) {
    const userIsSuperAdmin = activeUser.role === 'super_admin';
    const matchesDept =
      userIsSuperAdmin ||
      !effectiveScope.department ||
      (activeUser.department ?? 'Maquinado') === effectiveScope.department;
    const matchesArea =
      userIsSuperAdmin ||
      !targetAreaKey ||
      !activeUser.area?.trim() ||
      normalizeAreaKey(activeUser.area) === targetAreaKey;

    if (matchesDept && matchesArea) {
      return true;
    }
  }

  try {
    const entries = loadNextShiftEntries();
    const expectedKey = buildShiftKey(windowInfo, effectiveScope);
    if (entries[expectedKey]) {
      return true;
    }
    // If watching all areas of a department (or whole plant), any area check-in in that department activates it
    if (!targetAreaKey) {
      const prefix = effectiveScope.department
        ? `${windowInfo.dateKey}|${windowInfo.currentShift}|${effectiveScope.department}|`
        : `${windowInfo.dateKey}|${windowInfo.currentShift}|`;
      if (Object.keys(entries).some((k) => k.startsWith(prefix))) {
        return true;
      }
    }
  } catch {
    // Ignore storage errors
  }

  // Cross-device signal: if any TPM run was already performed by the incoming shift in this scope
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

function buildAckKey(
  windowInfo: ShiftWindowInfo,
  supervisorEmp: string,
  scope?: HandoverScope
): string {
  return `${windowInfo.dateKey}|${windowInfo.currentShift}|${supervisorEmp}|${buildScopeSuffix(scope)}`;
}

export function shouldShowHandoverAlert(
  report: ShiftHandoverReport,
  supervisorEmp: string,
  scope?: HandoverScope
): boolean {
  if (report.totalAssetsEvaluated === 0) return false;

  const expectedKey = buildAckKey(report.windowInfo, supervisorEmp, scope);
  try {
    const raw = localStorage.getItem(HANDOVER_ACK_STORAGE_KEY);
    if (!raw) return true;
    const stored = JSON.parse(raw) as StoredHandoverAck;

    // Different shift, different day, different area/department, or different user -> show!
    if (stored.key !== expectedKey) return true;

    // Same shift & scope already reviewed: only re-show if new omissions appeared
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
  supervisorEmp: string,
  scope?: HandoverScope
): void {
  const payload: StoredHandoverAck = {
    key: buildAckKey(report.windowInfo, supervisorEmp, scope),
    signature: report.signature,
    acknowledgedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(HANDOVER_ACK_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

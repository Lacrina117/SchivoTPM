import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  BarChart3,
  BellRing,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Crown,
  Edit3,
  Eye,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  Filter,
  HardHat,
  History,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Trash2,
  Tv,
  UserCheck,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ArchiveBackupPanel } from '../components/ArchiveBackupPanel';
import { AuditLogsPanel } from '../components/AuditLogsPanel';
import { ChangeReasonModal } from '../components/ChangeReasonModal';
import { PlantIncidentAlertBanner } from '../components/PlantIncidentAlertBanner';
import { PlantIncidentsPanel } from '../components/PlantIncidentsPanel';
import { TpmTemplatesManager } from '../components/TpmTemplatesManager';
import { departmentToQuerySlug } from './LiveBoard';
import {
  exportSupervisionReportToCsv,
  exportSupervisionReportToPdf,
  type SupervisionExportRow,
} from '../utils/reportExporter';
import {
  evaluatePreviousShiftHandover,
  filterAssetsAndRunsByHandoverScope,
  getUserHandoverScope,
  hasNextShiftEntered,
  isRunInCurrentShift,
  isRunWithinDays,
  markNextShiftEntered,
  normalizeAreaKey,
} from '../utils/shiftHandoverCheck';
import {
  DEPARTMENTS,
  getAssetActiveFaultText,
  isAssetInWarmup,
  isAssetPlantStopped,
  isAssetStopped,
  isOperationalDepartment,
  type Asset,
  type Department,
  type PlantArea,
  type ShiftName,
  type SupervisionDepartmentFilter,
  type UserProfileRecord,
  type UserRole,
} from '../types/database';

type PeriodView = 'Hoy' | 'Semanal' | 'Mensual';
type SupervisionTab =
  | 'cumplimiento'
  | 'tickets'
  | 'incidencias'
  | 'plantillas'
  | 'personal'
  | 'auditoria'
  | 'respaldo';

interface FollowUpLog {
  assetId: string;
  action: string;
  recordedBy: string;
  recordedAt: string;
}

const AREAS: ('Todas' | PlantArea)[] = ['Todas', 'GROB 350', 'Nakamura-Tome'];

const PLANT_AREAS: PlantArea[] = ['GROB 350', 'Nakamura-Tome'];

const SHIFTS: ('Todos' | ShiftName)[] = ['Todos', 'Turno Día', 'Turno Noche'];

const FOLLOWUP_STORAGE_KEY = 'schivo_supervision_followups_v1';

function loadFollowUps(): Record<string, FollowUpLog> {
  try {
    const raw = localStorage.getItem(FOLLOWUP_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, FollowUpLog>;
  } catch {
    // Ignore storage errors
  }
  return {};
}

function getRoleBadgeLabel(role: UserRole): string {
  if (role === 'super_admin') return 'Admin Principal';
  if (role === 'maquinista') return 'Operador / Maquinista';
  return 'Supervisor / Líder';
}

export const Supervision: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isDark } = useTheme();
  const {
    user,
    isSuperAdmin,
    canReportPlantIncidents,
    canViewPlantIncidents,
    activeDepartment,
    setActiveDepartment,
  } = useAuth();
  const {
    profiles,
    assets,
    templates,
    tpmTemplates,
    auditRuns,
    findings,
    plantIncidents,
    auditLogs,
    createQuickTicket,
    refreshFromCloud,
    createEmployeeProfile,
    updateEmployeeProfile,
    resetEmployeePassword,
    deleteEmployeeProfile,
  } = useGemba();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<SupervisionTab>(
    initialTabParam === 'incidencias' && canViewPlantIncidents
      ? 'incidencias'
      : initialTabParam === 'plantillas'
        ? 'plantillas'
        : initialTabParam === 'auditoria' && isSuperAdmin
          ? 'auditoria'
          : initialTabParam === 'respaldo' && isSuperAdmin
            ? 'respaldo'
            : 'cumplimiento'
  );

  // ISO 9001 / 13485 mandatory ChangeReasonModal states
  const [confirmEditProfileReasonOpen, setConfirmEditProfileReasonOpen] = useState(false);
  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<UserProfileRecord | null>(null);
  const [isDeletingProfile, setIsDeletingProfile] = useState(false);

  useEffect(() => {
    if ((activeTab === 'auditoria' || activeTab === 'respaldo') && !isSuperAdmin) {
      setActiveTab('cumplimiento');
    }
  }, [activeTab, isSuperAdmin]);

  // Department selector: visible & interactive only for super_admin; regular leaders are locked to their own department
  const [selectedDepartment, setSelectedDepartment] = useState<SupervisionDepartmentFilter>(
    isSuperAdmin ? activeDepartment : user?.department ?? 'Maquinado'
  );

  useEffect(() => {
    if (!isSuperAdmin && user?.department) {
      setSelectedDepartment(user.department);
    }
  }, [isSuperAdmin, user?.department]);

  const handleSelectDepartment = (dept: SupervisionDepartmentFilter) => {
    if (!isSuperAdmin) return;
    setSelectedDepartment(dept);
    setAreaFilter('Todas');
    setAssetFilter('Todas');
    if (dept !== 'Toda la Planta') {
      setActiveDepartment(dept);
      setEmpDepartment(dept);
    }
  };

  const initialShiftParam = searchParams.get('shift');
  const initialOnlyMissed = searchParams.get('onlyMissed') === '1';

  const [period, setPeriod] = useState<PeriodView>('Hoy');
  const [areaFilter, setAreaFilter] = useState<'Todas' | PlantArea>('Todas');
  const [shiftFilter, setShiftFilter] = useState<'Todos' | ShiftName>(
    initialShiftParam === 'Turno Día' || initialShiftParam === 'Turno Noche'
      ? initialShiftParam
      : 'Todos'
  );
  const [onlyMissedFilter, setOnlyMissedFilter] = useState<boolean>(initialOnlyMissed);
  const [assetFilter, setAssetFilter] = useState<string>('Todas');

  // --- PERSONNEL MANAGEMENT STATE ("Personal del Área") ---
  const lockedDept: Department = user?.department ?? 'Maquinado';
  const [empRole, setEmpRole] = useState<UserRole>('maquinista');
  const [empDepartment, setEmpDepartment] = useState<Department>(
    isSuperAdmin
      ? selectedDepartment === 'Toda la Planta'
        ? activeDepartment
        : selectedDepartment
      : lockedDept
  );
  const [empNumber, setEmpNumber] = useState('');
  const [empName, setEmpName] = useState('');
  const [empShift, setEmpShift] = useState<ShiftName>('Turno Día');
  const [empArea, setEmpArea] = useState<PlantArea>('GROB 350');
  const [empPassword, setEmpPassword] = useState('');
  const [showEmpPassword, setShowEmpPassword] = useState(false);
  const [empError, setEmpError] = useState<string | null>(null);
  const [isSavingEmp, setIsSavingEmp] = useState(false);
  const [personnelSearch, setPersonnelSearch] = useState('');
  const [personnelShiftFilter, setPersonnelShiftFilter] = useState<'Todos' | ShiftName>('Todos');

  // --- RESET PASSWORD MODAL STATE ---
  const [resetTarget, setResetTarget] = useState<UserProfileRecord | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resetPwdError, setResetPwdError] = useState<string | null>(null);
  const [isResettingPwd, setIsResettingPwd] = useState(false);

  // --- EDIT USER MODAL STATE (super_admin) ---
  const [editingProfile, setEditingProfile] = useState<UserProfileRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('maquinista');
  const [editDept, setEditDept] = useState<Department>('Maquinado');
  const [editArea, setEditArea] = useState<string>('');
  const [editShift, setEditShift] = useState<ShiftName>('Turno Día');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  useEffect(() => {
    const paramShift = searchParams.get('shift');
    const paramMissed = searchParams.get('onlyMissed') === '1';
    const paramTab = searchParams.get('tab');
    const paramArea = searchParams.get('area');
    if (paramShift === 'Turno Día' || paramShift === 'Turno Noche') {
      setShiftFilter(paramShift);
    }
    if (paramMissed) {
      setOnlyMissedFilter(true);
    }
    if (paramArea && paramArea.trim()) {
      setAreaFilter(paramArea.trim());
    }
    if (paramTab === 'incidencias' && canViewPlantIncidents) {
      setActiveTab('incidencias');
    } else if (paramTab === 'plantillas') {
      setActiveTab('plantillas');
    }
  }, [searchParams, canViewPlantIncidents]);

  // Safety guard: never allow unauthorized departments to stay on the incidencias tab
  useEffect(() => {
    if (activeTab === 'incidencias' && !canViewPlantIncidents) {
      setActiveTab('cumplimiento');
    }
  }, [activeTab, canViewPlantIncidents]);

  // Keep form department aligned with selectedDepartment for super_admin
  useEffect(() => {
    if (!isSuperAdmin) {
      setEmpDepartment(lockedDept);
      setEmpRole('maquinista');
    } else if (selectedDepartment !== 'Toda la Planta') {
      setEmpDepartment(selectedDepartment);
    }
  }, [isSuperAdmin, selectedDepartment, lockedDept]);

  // Reset default area cleanly when switching between Maquinado and future departments
  useEffect(() => {
    const dept = isSuperAdmin ? empDepartment : lockedDept;
    if (dept === 'Maquinado') {
      setEmpArea((prev) =>
        prev === 'GROB 350' || prev === 'Nakamura-Tome' || prev === '' ? prev || 'GROB 350' : 'GROB 350'
      );
    } else {
      setEmpArea((prev) => (prev === 'GROB 350' || prev === 'Nakamura-Tome' ? '' : prev));
    }
  }, [isSuperAdmin, empDepartment, lockedDept]);

  // --- DEPARTMENT-SCOPED DATASETS ---
  const deptAssets = useMemo(() => {
    if (selectedDepartment === 'Toda la Planta') return assets;
    return assets.filter((a) => (a.department ?? 'Maquinado') === selectedDepartment);
  }, [assets, selectedDepartment]);

  const deptAuditRuns = useMemo(() => {
    if (selectedDepartment === 'Toda la Planta') return auditRuns;
    return auditRuns.filter((r) => (r.department ?? 'Maquinado') === selectedDepartment);
  }, [auditRuns, selectedDepartment]);

  const deptFindings = useMemo(() => {
    if (selectedDepartment === 'Toda la Planta') return findings;
    return findings.filter((f) => (f.department ?? 'Maquinado') === selectedDepartment);
  }, [findings, selectedDepartment]);

  const deptProfiles = useMemo(() => {
    if (selectedDepartment === 'Toda la Planta') return profiles;
    return profiles.filter((p) => (p.department ?? 'Maquinado') === selectedDepartment);
  }, [profiles, selectedDepartment]);

  const deptReusableTemplatesCount = useMemo(() => {
    return tpmTemplates.filter((tpl) => {
      if (tpl.id.startsWith('machine-tpl-')) return false;
      if (selectedDepartment === 'Toda la Planta') return true;
      return (tpl.department ?? 'Maquinado') === selectedDepartment;
    }).length;
  }, [tpmTemplates, selectedDepartment]);

  const filteredDeptProfiles = useMemo(() => {
    const q = personnelSearch.trim().toLowerCase();
    return deptProfiles.filter((emp) => {
      const okShift = personnelShiftFilter === 'Todos' || emp.shift === personnelShiftFilter;
      const okQuery =
        !q ||
        emp.name.toLowerCase().includes(q) ||
        emp.employeeNumber.toLowerCase().includes(q) ||
        (emp.area ?? '').toLowerCase().includes(q) ||
        (emp.department ?? '').toLowerCase().includes(q);
      return okShift && okQuery;
    });
  }, [deptProfiles, personnelSearch, personnelShiftFilter]);

  const scopedPlantIncidents = useMemo(() => {
    if (!canViewPlantIncidents) return [];
    if (isSuperAdmin && selectedDepartment !== 'Toda la Planta') {
      return plantIncidents.filter((inc) => inc.department === selectedDepartment);
    }
    return plantIncidents;
  }, [canViewPlantIncidents, isSuperAdmin, selectedDepartment, plantIncidents]);

  const activePlantIncidentsCount = useMemo(
    () => scopedPlantIncidents.filter((inc) => inc.status !== 'Resuelto').length,
    [scopedPlantIncidents]
  );

  const isSelectedDeptConfiguring =
    selectedDepartment !== 'Toda la Planta' && !isOperationalDepartment(selectedDepartment);

  // Scope handover omission alerts strictly to the user's own (department, area)
  // Super Admin sees all areas of the selected department/plant.
  const handoverScope = useMemo(() => {
    if (isSuperAdmin) {
      return {
        department: selectedDepartment === 'Toda la Planta' ? undefined : selectedDepartment,
      };
    }
    return getUserHandoverScope(user);
  }, [isSuperAdmin, selectedDepartment, user]);

  const { scopedAssets: handoverAssets, scopedRuns: handoverRuns } = useMemo(
    () => filterAssetsAndRunsByHandoverScope(deptAssets, deptAuditRuns, handoverScope),
    [deptAssets, deptAuditRuns, handoverScope]
  );

  const handoverReport = useMemo(
    () => evaluatePreviousShiftHandover(handoverAssets, handoverRuns, new Date(), templates),
    [handoverAssets, handoverRuns, templates]
  );

  const followUpKeyFor = (assetId: string) =>
    `${handoverReport.windowInfo.dateKey}|${handoverReport.windowInfo.previousShift}|${assetId}`;

  // Alerts only activate once someone from the incoming/next shift in the SAME area has entered the app
  const nextShiftActive = useMemo(
    () => hasNextShiftEntered(handoverReport.windowInfo, handoverRuns, user, handoverScope),
    [handoverReport.windowInfo, handoverRuns, user, handoverScope]
  );

  useEffect(() => {
    if (user && user.shift === handoverReport.windowInfo.currentShift) {
      markNextShiftEntered(handoverReport.windowInfo, user, handoverScope);
    }
  }, [handoverReport.windowInfo, user, handoverScope]);

  const [followUps, setFollowUps] = useState<Record<string, FollowUpLog>>(loadFollowUps);
  const [activeAlertAsset, setActiveAlertAsset] = useState<{
    asset: Asset;
    shift: ShiftName;
    overdueLabel: string;
  } | null>(null);
  const [followUpNote, setFollowUpNote] = useState('');
  const [createEscalationTicket, setCreateEscalationTicket] = useState(true);
  const [isSavingFollowUp, setIsSavingFollowUp] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Build master supervision compliance dataset strictly from department-scoped live data
  const masterRows = useMemo(() => {
    const inspectingPreviousShift =
      shiftFilter === handoverReport.windowInfo.previousShift || onlyMissedFilter;

    return deptAssets.map((asset) => {
      const stopped = isAssetStopped(asset);
      const handoverOmission = stopped
        ? undefined
        : handoverReport.omissions.find((o) => o.assetId === asset.id);
      const latestRunCurrentShift = deptAuditRuns.find(
        (r) => r.assetId === asset.id && isRunInCurrentShift(r)
      );
      const hasCompletedCurrentShift = Boolean(latestRunCurrentShift);

      const openAssetFindings = deptFindings.filter(
        (f) => f.assetId === asset.id && f.status !== 'Resuelto'
      );
      const activeFaultDesc = stopped
        ? getAssetActiveFaultText(asset, openAssetFindings)
        : undefined;

      let tpmState: SupervisionExportRow['tpmState'] = 'Completado';
      if (stopped) {
        // Stopped machine = strictly EXEMPT from TPM (never Pending or Omitted)
        tpmState = 'Detenida por falla';
      } else if (
        nextShiftActive &&
        Boolean(handoverOmission) &&
        (!hasCompletedCurrentShift || inspectingPreviousShift)
      ) {
        // Omission alert ONLY triggers once someone from the next shift has entered and previous shift missed TPM
        tpmState = 'NO REALIZADO';
      } else if (!hasCompletedCurrentShift) {
        // Current shift is still in progress or next shift hasn't entered yet -> calm Pending state
        tpmState = 'Pendiente';
      } else if (
        asset.status !== 'Operativa' ||
        openAssetFindings.length > 0 ||
        (latestRunCurrentShift && latestRunCurrentShift.noCumpleCount > 0)
      ) {
        tpmState = 'Con Hallazgos';
      }

      const detectedShift: ShiftName =
        tpmState === 'NO REALIZADO'
          ? handoverReport.windowInfo.previousShift
          : latestRunCurrentShift?.shift?.includes('Noche')
            ? 'Turno Noche'
            : handoverReport.windowInfo.currentShift;

      const responsibleName = latestRunCurrentShift?.operatorName ?? '—';
      const employeeNumber = latestRunCurrentShift?.operatorEmployeeNumber ?? '—';
      const deliveryTime = stopped
        ? isAssetInWarmup(asset)
          ? 'Exenta de TPM (En Warm-Up)'
          : isAssetPlantStopped(asset)
            ? 'Exenta de TPM (Paro Eléctrico)'
            : 'Exenta de TPM (En Paro)'
        : latestRunCurrentShift
          ? latestRunCurrentShift.completedAt
          : 'Sin registro en turno';

      const baseCompliance = stopped
        ? 100
        : hasCompletedCurrentShift
          ? latestRunCurrentShift?.score ?? asset.lastCompliance
          : 0;
      const matchesShift = (r: { shift?: string }) => {
        if (shiftFilter === 'Todos') return true;
        const isNight = (r.shift ?? '').toLowerCase().includes('noche');
        return shiftFilter === 'Turno Noche' ? isNight : !isNight;
      };
      const runsWeekly = deptAuditRuns.filter(
        (r) => r.assetId === asset.id && isRunWithinDays(r, 7) && matchesShift(r)
      );
      const runsMonthly = deptAuditRuns.filter(
        (r) => r.assetId === asset.id && isRunWithinDays(r, 30) && matchesShift(r)
      );
      const stopPrefix = isAssetInWarmup(asset)
        ? 'En Warm-Up'
        : isAssetPlantStopped(asset)
          ? 'Paro por falla eléctrica'
          : 'Detenida por falla';
      let compliancePercent = baseCompliance;
      let periodDetail = stopped
        ? `${stopPrefix}: ${activeFaultDesc}`
        : hasCompletedCurrentShift
          ? `Entregado (${openAssetFindings.length} hallazgo(s))`
          : nextShiftActive && handoverOmission
            ? `Omitido en ${handoverReport.windowInfo.previousShift}`
            : `En curso (${handoverReport.windowInfo.currentShift})`;

      if (period === 'Semanal') {
        compliancePercent =
          runsWeekly.length > 0
            ? Math.round(
                runsWeekly.reduce((acc, r) => acc + r.score, 0) / runsWeekly.length
              )
            : 0;
        periodDetail = stopped
          ? `${stopPrefix}: ${activeFaultDesc} · ${runsWeekly.length} TPM (7d)`
          : `${runsWeekly.length} registro(s) TPM en últimos 7 días`;
      } else if (period === 'Mensual') {
        compliancePercent =
          runsMonthly.length > 0
            ? Math.round(
                runsMonthly.reduce((acc, r) => acc + r.score, 0) / runsMonthly.length
              )
            : 0;
        periodDetail = stopped
          ? `${stopPrefix}: ${activeFaultDesc} · ${runsMonthly.length} TPM (30d)`
          : `${runsMonthly.length} registro(s) TPM en últimos 30 días`;
      }

      const missingTags: string[] = [];
      if (handoverOmission?.missingTpm) missingTags.push('Falta TPM');
      if (handoverOmission?.missing5s) missingTags.push('Falta 5S');

      const overdueLabel =
        stopped
          ? `${stopPrefix}: ${activeFaultDesc}`
          : tpmState === 'NO REALIZADO'
            ? missingTags.length > 0
              ? `${missingTags.join(' · ')} (${handoverReport.windowInfo.previousShiftLabel})`
              : `Sin TPM registrado en ${handoverReport.windowInfo.previousShift}`
            : tpmState === 'Pendiente'
              ? nextShiftActive
                ? `Turno actual en curso (${handoverReport.windowInfo.currentShift})`
                : `En espera de ingreso de ${handoverReport.windowInfo.currentShift}`
              : undefined;

      return {
        asset,
        assetCode: asset.code,
        assetName: asset.name,
        area: asset.area,
        shift: detectedShift,
        tpmState,
        activeFaultDesc,
        missingTpm: Boolean(handoverOmission?.missingTpm),
        missing5s: Boolean(handoverOmission?.missing5s),
        responsibleName,
        employeeNumber,
        deliveryTime,
        compliancePercent,
        periodDetail,
        overdueLabel,
      };
    });
  }, [
    deptAssets,
    deptAuditRuns,
    deptFindings,
    period,
    handoverReport,
    nextShiftActive,
    shiftFilter,
    onlyMissedFilter,
  ]);

  const missedTpmAlerts = useMemo(() => {
    const areaKey = !isSuperAdmin ? normalizeAreaKey(handoverScope.area) : '';
    return masterRows.filter((row) => {
      if (row.tpmState !== 'NO REALIZADO') return false;
      if (areaKey && normalizeAreaKey(row.area) !== areaKey) return false;
      return true;
    });
  }, [masterRows, isSuperAdmin, handoverScope.area]);

  const filteredRows = useMemo(() => {
    return masterRows.filter((row) => {
      const okArea = areaFilter === 'Todas' || row.area === areaFilter;
      // In Semanal / Mensual views, runs are already filtered by shiftFilter inside masterRows
      const okShift = period !== 'Hoy' || shiftFilter === 'Todos' || row.shift === shiftFilter;
      const okAsset = assetFilter === 'Todas' || row.asset.id === assetFilter;
      const okMissed = !onlyMissedFilter || row.tpmState === 'NO REALIZADO';
      return okArea && okShift && okAsset && okMissed;
    });
  }, [masterRows, areaFilter, shiftFilter, assetFilter, onlyMissedFilter, period]);

  const completedCount = filteredRows.filter((r) => r.tpmState === 'Completado').length;
  const findingsCount = filteredRows.filter((r) => r.tpmState === 'Con Hallazgos').length;
  const missedCount = filteredRows.filter((r) => r.tpmState === 'NO REALIZADO').length;
  const stoppedExemptCount = filteredRows.filter((r) => r.tpmState === 'Detenida por falla').length;
  const evaluableFilteredRows = filteredRows.filter((r) => r.tpmState !== 'Detenida por falla');
  const overallRate =
    evaluableFilteredRows.length > 0
      ? Math.round(
          evaluableFilteredRows.reduce((acc, r) => acc + r.compliancePercent, 0) /
            evaluableFilteredRows.length
        )
      : 0;

  // --- PARETO DE FALLAS (DEPARTMENT-SCOPED) ---
  const paretoData = useMemo(() => {
    if (deptFindings.length === 0) return [];
    const counts = new Map<string, number>();
    deptFindings.forEach((f) => {
      const rawLabel = f.itemTitle.replace(/^Reporte Rápido iGo&Tell:\s*/i, '').trim() || f.category;
      const label = rawLabel.length > 26 ? `${rawLabel.slice(0, 24)}…` : rawLabel;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    });

    const sorted = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    const total = sorted.reduce((acc, [, c]) => acc + c, 0);
    let cumulative = 0;

    return sorted.map(([name, count]) => {
      cumulative += count;
      return {
        name,
        fallas: count,
        acumulado: total > 0 ? Math.round((cumulative / total) * 100) : 0,
      };
    });
  }, [deptFindings]);

  const openDeptFindings = deptFindings.filter((f) => f.status !== 'Resuelto');
  const criticalDeptFindings = openDeptFindings.filter((f) => f.severity === 'Critica');
  const resolvedDeptFindings = deptFindings.filter((f) => f.status === 'Resuelto');

  const deptLeadersCount = deptProfiles.filter((p) => p.role !== 'maquinista').length;
  const deptOperatorsCount = deptProfiles.filter((p) => p.role === 'maquinista').length;

  const periodLabel =
    period === 'Hoy' ? 'Hoy (Por Turno)' : period === 'Semanal' ? 'Semanal' : 'Mensual';

  const filterSummary = `Depto: ${selectedDepartment} · Área: ${areaFilter} · Turno: ${shiftFilter} · Máquina: ${
    assetFilter === 'Todas'
      ? 'Todas'
      : deptAssets.find((a) => a.id === assetFilter)?.code ?? assetFilter
  }`;

  // --- HANDLERS ---
  const handleSaveFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAlertAsset || !followUpNote.trim() || isSavingFollowUp) return;

    setIsSavingFollowUp(true);
    try {
      const now = new Date();
      const stamp = `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const entry: FollowUpLog = {
        assetId: activeAlertAsset.asset.id,
        action: followUpNote.trim(),
        recordedBy: user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor',
        recordedAt: stamp,
      };

      const followKey = followUpKeyFor(activeAlertAsset.asset.id);
      const next = { ...followUps, [followKey]: entry };
      setFollowUps(next);
      try {
        localStorage.setItem(FOLLOWUP_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }

      if (createEscalationTicket) {
        await createQuickTicket({
          assetId: activeAlertAsset.asset.id,
          category: 'TPM',
          itemTitle: `Omisión de TPM en Entrega de Turno (${activeAlertAsset.shift})`,
          description: `Seguimiento Supervisor: ${followUpNote.trim()}`,
          severity: 'Media',
        });
      }

      setToastMsg(
        `Seguimiento registrado para ${activeAlertAsset.asset.code} (${activeAlertAsset.asset.name}).`
      );
      setFollowUpNote('');
      setActiveAlertAsset(null);
    } finally {
      setIsSavingFollowUp(false);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError(null);

    const targetDept: Department = isSuperAdmin ? empDepartment : lockedDept;
    const targetRole: UserRole = isSuperAdmin ? empRole : 'maquinista';

    if (!empPassword.trim() || empPassword.trim().length < 4) {
      setEmpError('La contraseña es obligatoria (mínimo 4 caracteres).');
      return;
    }

    setIsSavingEmp(true);
    try {
      const res = await createEmployeeProfile({
        employeeNumber: empNumber,
        name: empName,
        role: targetRole,
        shift: empShift,
        department: targetDept,
        area: empArea.trim() || undefined,
        password: empPassword.trim(),
      });

      if (!res.ok) {
        setEmpError(res.error ?? 'No se pudo registrar al personal.');
        return;
      }

      setToastMsg(
        `${getRoleBadgeLabel(targetRole)} #${res.profile?.employeeNumber} (${res.profile?.name}) registrado en ${targetDept}.`
      );
      setEmpNumber('');
      setEmpName('');
      setEmpPassword('');
      setShowEmpPassword(false);
    } finally {
      setIsSavingEmp(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetPwdError(null);

    // Extra safeguard: regular leaders can only reset passwords for operators in their own department
    if (
      !isSuperAdmin &&
      (resetTarget.role !== 'maquinista' || (resetTarget.department ?? 'Maquinado') !== lockedDept)
    ) {
      setResetPwdError('Solo puedes restablecer contraseñas de operadores de tu propio departamento.');
      return;
    }

    setIsResettingPwd(true);
    try {
      const res = await resetEmployeePassword(resetTarget.employeeNumber, resetPwdValue);
      if (!res.ok) {
        setResetPwdError(res.error ?? 'No se pudo restablecer la contraseña.');
        return;
      }
      setToastMsg(
        `Contraseña restablecida correctamente para #${resetTarget.employeeNumber} (${resetTarget.name}).`
      );
      setResetTarget(null);
      setResetPwdValue('');
      setShowResetPwd(false);
    } finally {
      setIsResettingPwd(false);
    }
  };

  const handleOpenEditProfile = (profile: UserProfileRecord) => {
    setEditingProfile(profile);
    setEditName(profile.name);
    setEditRole(profile.role);
    setEditDept(profile.department ?? 'Maquinado');
    setEditArea(profile.area ?? '');
    setEditShift(profile.shift);
    setEditError(null);
  };

  const handleSaveEditProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfile || !isSuperAdmin) return;
    setEditError(null);
    if (!editName.trim()) {
      setEditError('El nombre completo es obligatorio.');
      return;
    }
    setConfirmEditProfileReasonOpen(true);
  };

  const executeSaveEditProfile = async (reason: string) => {
    if (!editingProfile || !isSuperAdmin) return;
    setEditError(null);
    setIsSavingEdit(true);
    try {
      const res = await updateEmployeeProfile(
        {
          employeeNumber: editingProfile.employeeNumber,
          name: editName,
          role: editRole,
          department: editDept,
          area: editArea.trim() || '',
          shift: editShift,
        },
        reason
      );
      if (!res.ok) {
        setEditError(res.error ?? 'No se pudo actualizar el perfil.');
        setConfirmEditProfileReasonOpen(false);
        return;
      }
      setToastMsg(
        `Usuario #${editingProfile.employeeNumber} actualizado y registrado en Bitácora de Auditoría.`
      );
      setConfirmEditProfileReasonOpen(false);
      setEditingProfile(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const executeSoftDeleteProfile = async (reason: string) => {
    if (!pendingDeleteProfile || isDeletingProfile) return;
    setIsDeletingProfile(true);
    try {
      const res = await deleteEmployeeProfile(pendingDeleteProfile.employeeNumber, reason);
      if (!res.ok) {
        setToastMsg(
          res.error ?? `No se pudo desactivar a #${pendingDeleteProfile.employeeNumber}.`
        );
      } else {
        setToastMsg(
          `Usuario #${pendingDeleteProfile.employeeNumber} desactivado (Soft Delete) y registrado en Bitácora.`
        );
      }
      setPendingDeleteProfile(null);
    } finally {
      setIsDeletingProfile(false);
    }
  };

  const canManageProfile = (emp: UserProfileRecord): boolean => {
    if (emp.employeeNumber === user?.employeeNumber) return false;
    if (isSuperAdmin) return true;
    return emp.role === 'maquinista' && (emp.department ?? 'Maquinado') === lockedDept;
  };

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-[#0E2A47] dark:text-sky-400 font-semibold">
              {isSuperAdmin ? <Crown className="w-3.5 h-3.5 text-[#84B819]" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              {isSuperAdmin ? 'Admin Principal' : `Líder · ${lockedDept}`}
            </span>
            {!isSuperAdmin && (
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Lock className="w-3 h-3" />
                {lockedDept}
              </span>
            )}
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>
              {user?.name}{' '}
              <span className="font-mono">(#{user?.employeeNumber})</span>
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-[-0.025em]">
            {selectedDepartment === 'Toda la Planta'
              ? 'Supervisión Global de Planta'
              : `Supervisión — ${selectedDepartment}`}
          </h1>
        </div>

        {/* Clean Unified Toolbar Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/tablero-en-vivo?area=${departmentToQuerySlug(selectedDepartment)}`}
            className="h-9 px-3.5 rounded-lg bg-[#091626] hover:bg-[#0E2A47] dark:bg-[#92C020] dark:hover:bg-[#7FA81A] text-white dark:text-[#091626] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Tv className="w-3.5 h-3.5 text-[#92C020] dark:text-[#091626]" />
            <span>Abrir Tablero en Vivo</span>
          </Link>

          {canReportPlantIncidents && (
            <button
              type="button"
              onClick={() => navigate('/incidencias-planta')}
              className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Siren className="w-3.5 h-3.5" />
              <span>Reportar Problema</span>
            </button>
          )}

          <button
            type="button"
            disabled={isRefreshing}
            onClick={async () => {
              setIsRefreshing(true);
              try {
                await refreshFromCloud();
                setToastMsg('Datos actualizados en vivo desde Supabase.');
              } catch {
                setToastMsg('No se pudo conectar con Supabase. Mostrando datos locales.');
              } finally {
                setIsRefreshing(false);
              }
            }}
            className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar En Vivo</span>
          </button>

          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={() =>
              exportSupervisionReportToPdf(
                filteredRows,
                periodLabel,
                filterSummary,
                user ? `${user.name} (#${user.employeeNumber})` : 'Supervisor'
              )
            }
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>PDF ({period})</span>
          </button>

          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={() => exportSupervisionReportToCsv(filteredRows, periodLabel)}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Excel (CSV)</span>
          </button>
        </div>
      </section>

      {/* SUPER_ADMIN COMPACT INLINE DEPARTMENT SWITCHER */}
      {isSuperAdmin && (
        <section className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5 mr-1 shrink-0">
            <Building2 className="w-3.5 h-3.5" />
            Departamento:
          </span>
          {(['Toda la Planta', ...DEPARTMENTS] as SupervisionDepartmentFilter[]).map((dept) => {
            const isSelected = selectedDepartment === dept;
            const isConfig = dept !== 'Toda la Planta' && !isOperationalDepartment(dept);
            const count =
              dept === 'Toda la Planta'
                ? profiles.length
                : profiles.filter((p) => (p.department ?? 'Maquinado') === dept).length;
            return (
              <button
                key={dept}
                type="button"
                onClick={() => handleSelectDepartment(dept)}
                className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  isSelected
                    ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                    : isConfig
                      ? 'bg-transparent border-slate-200/80 dark:border-slate-800 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:bg-white dark:hover:bg-slate-900'
                      : 'bg-white dark:bg-[#0F1928] border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <span>{dept}</span>
                <span
                  className={`font-mono text-[11px] ${
                    isSelected ? 'text-white/75' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </section>
      )}

      {/* ACTIVE CRITICAL PLANT INCIDENTS ALERT BANNER */}
      {canViewPlantIncidents && (
        <PlantIncidentAlertBanner
          incidents={scopedPlantIncidents}
          onViewIncidents={() => setActiveTab('incidencias')}
        />
      )}

      {toastMsg && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {toastMsg}
          </span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* CLEAN HORIZONTAL UNDERLINE TABS */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <button
          type="button"
          onClick={() => setActiveTab('cumplimiento')}
          className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'cumplimiento'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardCheck className="w-4 h-4 shrink-0" />
          <span>TPM / 5S</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {deptAssets.length}
          </span>
          {activeTab === 'cumplimiento' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tickets')}
          className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'tickets'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <BarChart3 className="w-4 h-4 shrink-0" />
          <span>Tickets &amp; Pareto</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {deptFindings.length}
          </span>
          {activeTab === 'tickets' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        {canViewPlantIncidents && (
          <button
            type="button"
            onClick={() => setActiveTab('incidencias')}
            className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'incidencias'
                ? 'text-[#0E2A47] dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <ShieldAlert
              className={`w-4 h-4 shrink-0 ${
                activePlantIncidentsCount > 0 ? 'text-rose-500' : ''
              }`}
            />
            <span>Incidencias</span>
            {activePlantIncidentsCount > 0 && (
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold">
                {activePlantIncidentsCount}
              </span>
            )}
            {activeTab === 'incidencias' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('plantillas')}
          className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'plantillas'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span>Plantillas TPM</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {deptReusableTemplatesCount}
          </span>
          {activeTab === 'plantillas' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('personal')}
          className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'personal'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>Personal</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {deptProfiles.length}
          </span>
          {activeTab === 'personal' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('auditoria')}
            className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'auditoria'
                ? 'text-[#0E2A47] dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0 text-[#84B819]" />
            <span>Bitácora de Auditoría</span>
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
              {auditLogs.length}
            </span>
            {activeTab === 'auditoria' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
            )}
          </button>
        )}

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('respaldo')}
            className={`relative h-11 px-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'respaldo'
                ? 'text-[#0E2A47] dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Archive className="w-4 h-4 shrink-0 text-[#2E75B6] dark:text-sky-400" />
            <span>Respaldo y Archivo</span>
            {activeTab === 'respaldo' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
            )}
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB: RESPALDO Y ARCHIVADO MENSUAL (SOLO super_admin · 21 CFR PART 11) */}
      {/* ===================================================================== */}
      {activeTab === 'respaldo' && isSuperAdmin && (
        <ArchiveBackupPanel onNotify={setToastMsg} />
      )}

      {/* ===================================================================== */}
      {/* TAB: BITÁCORA DE AUDITORÍA INMUTABLE (SOLO super_admin · ISO 9001/13485) */}
      {/* ===================================================================== */}
      {activeTab === 'auditoria' && isSuperAdmin && (
        <AuditLogsPanel
          initialDepartment={selectedDepartment === 'Toda la Planta' ? 'ALL' : selectedDepartment}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB: PLANTILLAS TPM REUTILIZABLES (super_admin & supervisor)          */}
      {/* ===================================================================== */}
      {activeTab === 'plantillas' && (
        <TpmTemplatesManager
          departmentFilter={selectedDepartment}
          onNotice={setToastMsg}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB: INCIDENCIAS GENERALES DE PLANTA (Maquinado, Calidad & super_admin) */}
      {/* ===================================================================== */}
      {activeTab === 'incidencias' && canViewPlantIncidents && (
        <PlantIncidentsPanel
          selectedDepartment={selectedDepartment}
          onNotify={setToastMsg}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 1: CUMPLIMIENTO TPM/5S & ALERTAS DE ENTREGA DE TURNO              */}
      {/* ===================================================================== */}
      {activeTab === 'cumplimiento' && (
        <div className="space-y-6">
          {isSelectedDeptConfiguring ? (
            <section className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#2E75B6]/35 shadow-sm overflow-hidden">
              <div className="h-2 bg-[#F59E0B]" />
              <div className="p-6 sm:p-8 text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F59E0B]/15 text-[#d97706] dark:text-amber-300 flex items-center justify-center">
                  <Wrench className="w-7 h-7" />
                </div>
                <div className="space-y-1.5 max-w-xl mx-auto">
                  <span className="inline-block px-3 py-1 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300 text-xs font-black uppercase tracking-wider">
                    Módulo operativo en configuración
                  </span>
                  <h2 className="text-lg sm:text-xl font-black text-[#0E2A47] dark:text-white">
                    Departamento de {selectedDepartment} — Equipos y Checklists Próximamente
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                    La sección operativa de máquinas y rutinas TPM/5S para{' '}
                    <strong>{selectedDepartment}</strong> se encuentra en preparación. Mientras tanto,
                    puedes dar de alta a sus líderes, operadores y estructura base en la pestaña{' '}
                    <strong>Personal del Área</strong>.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <div className="px-4 py-2 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                    {deptLeadersCount} líder(es) · {deptOperatorsCount} operador(es) registrados en{' '}
                    {selectedDepartment}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('personal')}
                    className="min-h-12 px-5 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Gestionar Personal de {selectedDepartment}</span>
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <>
              {/* 1. SMART SHIFT-HANDOFF ALERTS CENTER (Calm when 0 omissions, critical ONLY when omissions exist) */}
              <section
                className={`rounded-xl bg-white dark:bg-[#0F1928] border shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
                  nextShiftActive && missedTpmAlerts.length > 0
                    ? 'border-rose-300 dark:border-rose-500/40'
                    : 'border-slate-200/90 dark:border-slate-800/90'
                }`}
              >
                <div
                  className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
                    nextShiftActive && missedTpmAlerts.length > 0
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-50/70 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {nextShiftActive && missedTpmAlerts.length > 0 ? (
                      <BellRing className="w-4 h-4 animate-pulse shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    )}
                    <div>
                      <h2
                        className={`text-sm font-bold tracking-tight ${
                          nextShiftActive && missedTpmAlerts.length > 0
                            ? 'text-white'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        Entrega de Turno — {selectedDepartment}
                        {!isSuperAdmin && handoverScope.area ? ` · ${handoverScope.area}` : ''}
                      </h2>
                      <p
                        className={`text-xs ${
                          nextShiftActive && missedTpmAlerts.length > 0
                            ? 'text-white/90'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {!isSuperAdmin && handoverScope.area
                          ? `Control de entregas TPM del área ${handoverScope.area}`
                          : 'Control de máquinas activas al cierre y cambio de turno'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                      nextShiftActive && missedTpmAlerts.length > 0
                        ? 'bg-white text-rose-700 border-white'
                        : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        nextShiftActive && missedTpmAlerts.length > 0
                          ? 'bg-rose-600'
                          : 'bg-emerald-500'
                      }`}
                    />
                    {missedTpmAlerts.length} omisión(es)
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  {!nextShiftActive ? (
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                        <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          En espera de ingreso de {handoverReport.windowInfo.currentShift}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                          Las alertas de omisión del {handoverReport.windowInfo.previousShift} se
                          activarán automáticamente cuando ingrese cualquier usuario del siguiente
                          turno (permite entregas tardías al cierre).
                        </p>
                      </div>
                    </div>
                  ) : handoverAssets.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                          <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            Sin máquinas registradas en {selectedDepartment}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Da de alta tus estaciones en Administración para comenzar el monitoreo automático de entregas de turno.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/admin')}
                        className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Ir a Administración
                      </button>
                    </div>
                  ) : missedTpmAlerts.length === 0 ? (
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 flex items-center justify-center shrink-0 mt-0.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          Entregas de turno cubiertas al 100%
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Todas las máquinas activas en {selectedDepartment} cuentan con su registro TPM del turno actual.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                      {missedTpmAlerts.map((alert) => {
                        const loggedFollowUp = followUps[followUpKeyFor(alert.asset.id)];
                        return (
                          <div
                            key={alert.asset.id}
                            className="rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-500/30 p-4 flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono text-xs font-semibold text-rose-700 dark:text-rose-300">
                                      {alert.assetCode}
                                    </span>
                                    <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                                      {alert.shift} omitido
                                    </span>
                                  </div>
                                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                                    {alert.assetName}
                                  </h3>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Área: {alert.area}
                                  </p>
                                </div>

                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-semibold shrink-0">
                                  Sin TPM
                                </span>
                              </div>

                              <div className="rounded-md bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-xs space-y-1">
                                <p className="text-rose-700 dark:text-rose-300 font-medium flex items-center gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  {alert.overdueLabel}
                                </p>
                              </div>

                              {loggedFollowUp && (
                                <div className="rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                                  <strong>Seguimiento ({loggedFollowUp.recordedAt}):</strong>{' '}
                                  {loggedFollowUp.action}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveAlertAsset({
                                    asset: alert.asset,
                                    shift: alert.shift,
                                    overdueLabel: alert.overdueLabel ?? 'Vencido',
                                  });
                                  setFollowUpNote(loggedFollowUp?.action ?? '');
                                  setCreateEscalationTicket(true);
                                }}
                                className="h-9 flex-1 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-rose-600 dark:hover:bg-rose-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                <span>Registrar Seguimiento</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  navigate(
                                    alert.asset.defaultTemplateId
                                      ? `/audit/${alert.asset.id}/${alert.asset.defaultTemplateId}`
                                      : `/audit/${alert.asset.id}`
                                  )
                                }
                                className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                <span>Ejecutar TPM</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              {/* 2. TOTAL VIEW FILTERS (Hoy | Semanal | Mensual + Area, Machine, Shift) */}
              <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-1 self-start">
                    {(
                      [
                        { value: 'Hoy', label: 'Hoy (Turno)' },
                        { value: 'Semanal', label: 'Semanal' },
                        { value: 'Mensual', label: 'Mensual' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPeriod(opt.value)}
                        className={`h-8 px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                          period === opt.value
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-400">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !onlyMissedFilter;
                        setOnlyMissedFilter(next);
                        if (!next && searchParams.has('onlyMissed')) {
                          const nextParams = new URLSearchParams(searchParams);
                          nextParams.delete('onlyMissed');
                          setSearchParams(nextParams, { replace: true });
                        }
                      }}
                      className={`h-8 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        onlyMissedFilter
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {onlyMissedFilter ? '✓ Solo incumplimientos' : 'Filtrar incumplimientos'}
                    </button>

                    <span className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:inline-block" />

                    <span>
                      Promedio:{' '}
                      <strong className="font-mono font-semibold text-slate-900 dark:text-white">
                        {overallRate}%
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      <strong className="font-mono text-slate-900 dark:text-white">{completedCount}</strong> OK
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      <strong className="font-mono text-slate-900 dark:text-white">{findingsCount}</strong> Hallazgos
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                      <strong className="font-mono text-slate-900 dark:text-white">{missedCount}</strong> Omitidos
                    </span>
                    {stoppedExemptCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-700" />
                        <strong className="font-mono">{stoppedExemptCount}</strong> Detenidas (Exentas)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3.5 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Filter className="w-3 h-3" />
                      Área de Planta
                    </label>
                    <select
                      value={areaFilter}
                      onChange={(e) => setAreaFilter(e.target.value as 'Todas' | PlantArea)}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      {AREAS.map((area) => (
                        <option key={area} value={area}>
                          {area}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                      Máquina Específica
                    </label>
                    <select
                      value={assetFilter}
                      onChange={(e) => setAssetFilter(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      <option value="Todas">Todas las máquinas ({deptAssets.length})</option>
                      {deptAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                      Turno (Día / Noche)
                    </label>
                    <select
                      value={shiftFilter}
                      onChange={(e) => setShiftFilter(e.target.value as 'Todos' | ShiftName)}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      {SHIFTS.map((sh) => (
                        <option key={sh} value={sh}>
                          {sh === 'Turno Día'
                            ? 'Turno Día (7:00 AM - 7:00 PM)'
                            : sh === 'Turno Noche'
                              ? 'Turno Noche (7:00 PM - 7:00 AM)'
                              : sh}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              {/* 3. MASTER COMPLIANCE & ACCOUNTABILITY TABLE */}
              <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                      Tabla Maestra de Cumplimiento — {periodLabel}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Las filas resaltadas en rojo indican omisión de TPM en la entrega de turno
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {filteredRows.length} / {masterRows.length} equipos
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/80 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 text-[11px] font-semibold uppercase tracking-wider border-b border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                        <th className="py-3 px-3.5">Máquina y Área</th>
                        <th className="py-3 px-3.5">Turno</th>
                        <th className="py-3 px-3.5">Estado del TPM</th>
                        <th className="py-3 px-3.5">Entrega / Detalle</th>
                        <th className="py-3 px-3.5 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 px-4 text-center space-y-2">
                            <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
                              {masterRows.length === 0
                                ? `Aún no hay máquinas registradas en ${selectedDepartment}.`
                                : 'Ningún equipo coincide con los filtros activos.'}
                            </p>
                            {masterRows.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAreaFilter('Todas');
                                  setAssetFilter('Todas');
                                  setShiftFilter('Todos');
                                  setOnlyMissedFilter(false);
                                  if (searchParams.size > 0) {
                                    setSearchParams({}, { replace: true });
                                  }
                                }}
                                className="min-h-10 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white text-xs font-extrabold cursor-pointer"
                              >
                                Limpiar Filtros
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row) => {
                          const isMissed = row.tpmState === 'NO REALIZADO';
                          const isStoppedRow = row.tpmState === 'Detenida por falla';
                          const badgeCls =
                            row.tpmState === 'Completado'
                              ? 'bg-[#74B85B] text-white'
                              : row.tpmState === 'Con Hallazgos'
                                ? 'bg-[#F59E0B] text-[#0E2A47]'
                                : row.tpmState === 'Pendiente'
                                  ? 'bg-[#4F7CAC] text-white'
                                  : isStoppedRow
                                    ? 'bg-rose-700 text-white'
                                    : 'bg-[#E05252] text-white';

                          return (
                            <tr
                              key={row.asset.id}
                              className={`transition-colors ${
                                isMissed || isStoppedRow
                                  ? 'bg-[#E05252]/10 dark:bg-[#E05252]/15 border-l-4 border-l-[#E05252]'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="py-3.5 px-4">
                                <button
                                  type="button"
                                  onClick={() => navigate(`/maquina/${row.asset.id}/historial`)}
                                  title="Abrir Expediente Técnico / Historial de Máquina"
                                  className="text-left group cursor-pointer"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400 group-hover:underline">
                                      {row.assetCode}
                                    </span>
                                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                      {row.area}
                                    </span>
                                  </div>
                                  <p className="font-extrabold text-[#0E2A47] dark:text-white group-hover:text-[#2E75B6] dark:group-hover:text-sky-300 transition-colors">
                                    {row.assetName}
                                  </p>
                                </button>
                              </td>

                              <td className="py-3.5 px-4">
                                <span className="px-2.5 py-1 rounded-lg bg-[#ECEFF1] dark:bg-slate-800 text-xs font-bold text-[#0E2A47] dark:text-slate-200 whitespace-nowrap">
                                  {row.shift}
                                </span>
                              </td>

                              <td className="py-3.5 px-4">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black whitespace-nowrap ${badgeCls}`}
                                >
                                  {(row.tpmState === 'NO REALIZADO' || isStoppedRow) && (
                                    <AlertOctagon className="w-3.5 h-3.5" />
                                  )}
                                  {isStoppedRow ? 'Detenida por falla' : row.tpmState}
                                </span>
                                {isStoppedRow && row.activeFaultDesc && (
                                  <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 mt-1 max-w-xs line-clamp-2">
                                    Detenida por falla: {row.activeFaultDesc}
                                  </p>
                                )}
                              </td>

                              <td className="py-3.5 px-4">
                                <p className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                                  {row.deliveryTime}
                                </p>
                                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                  {period === 'Hoy'
                                    ? row.overdueLabel ?? `Calificación: ${row.compliancePercent}%`
                                    : `${row.periodDetail} (${row.compliancePercent}%)`}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/maquina/${row.asset.id}/historial`)}
                                    className="min-h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[#0E2A47] dark:text-sky-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    <History className="w-3.5 h-3.5" />
                                    <span>Historial de Máquina</span>
                                  </button>

                                  {isStoppedRow ? (
                                    <button
                                      type="button"
                                      onClick={() => navigate('/tickets')}
                                      className="min-h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                                    >
                                      Ver Hallazgo
                                    </button>
                                  ) : isMissed ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveAlertAsset({
                                          asset: row.asset,
                                          shift: row.shift,
                                          overdueLabel: row.overdueLabel ?? 'Vencido',
                                        });
                                        setFollowUpNote(followUps[row.asset.id]?.action ?? '');
                                      }}
                                      className="min-h-9 px-3 rounded-lg bg-[#E05252] hover:bg-[#c43d3d] text-white text-xs font-extrabold cursor-pointer"
                                    >
                                      Seguimiento
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        navigate(
                                          row.asset.defaultTemplateId
                                            ? `/audit/${row.asset.id}/${row.asset.defaultTemplateId}`
                                            : `/audit/${row.asset.id}`
                                        )
                                      }
                                      className="min-h-9 px-3 rounded-lg bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-extrabold cursor-pointer"
                                    >
                                      Auditar
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: TICKETS / HALLAZGOS & PARETO DE FALLAS POR DEPARTAMENTO        */}
      {/* ===================================================================== */}
      {activeTab === 'tickets' && (
        <div className="space-y-6">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-slate-500 dark:text-slate-400">
                Total Hallazgos ({selectedDepartment})
              </p>
              <p className="text-2xl font-black text-[#0E2A47] dark:text-white mt-1">
                {deptFindings.length}
              </p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#F59E0B]/40 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-[#92400e] dark:text-amber-300">
                Abiertos / En Proceso
              </p>
              <p className="text-2xl font-black text-[#d97706] dark:text-amber-400 mt-1">
                {openDeptFindings.length}
              </p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#E05252]/40 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-[#b52b2b] dark:text-red-300">
                Críticos Activos
              </p>
              <p className="text-2xl font-black text-[#E05252] mt-1">
                {criticalDeptFindings.length}
              </p>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#74B85B]/40 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-[#2b6318] dark:text-[#98db7f]">
                Resueltos
              </p>
              <p className="text-2xl font-black text-[#74B85B] mt-1">
                {resolvedDeptFindings.length}
              </p>
            </div>
          </div>

          {/* Pareto de Fallas Chart */}
          <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
                    Pareto de Fallas y Hallazgos — {selectedDepartment}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Frecuencia de incidencias por concepto y porcentaje acumulado (80/20)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/tickets')}
                  className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Ir a Tarjetas Rojas →
                </button>
              </div>

              {paretoData.length === 0 ? (
                <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-1.5">
                  <BarChart3 className="w-9 h-9 text-[#2E75B6] mx-auto" />
                  <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
                    {isSelectedDeptConfiguring
                      ? `Módulo operativo en configuración para ${selectedDepartment}`
                      : `Sin hallazgos registrados en ${selectedDepartment}`}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    El diagrama de Pareto se actualizará automáticamente conforme se reporten fallas o tarjetas rojas.
                  </p>
                </div>
              ) : (
                <div className="h-72 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <ComposedChart
                      data={paretoData}
                      margin={{ top: 10, right: 16, left: -12, bottom: 20 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? '#1e293b' : '#e2e8f0'}
                      />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: isDark ? '#cbd5e1' : '#0E2A47' }}
                        interval={0}
                        angle={-15}
                        textAnchor="end"
                        height={52}
                      />
                      <YAxis
                        yAxisId="left"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: isDark ? '#cbd5e1' : '#0E2A47' }}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        domain={[0, 100]}
                        unit="%"
                        tick={{ fontSize: 11, fill: '#E05252' }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#0f172a' : '#ffffff',
                          borderColor: isDark ? '#334155' : '#cbd5e1',
                          borderRadius: '12px',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar
                        yAxisId="left"
                        dataKey="fallas"
                        name="Fallas (#)"
                        fill="#2E75B6"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="acumulado"
                        name="% Acumulado"
                        stroke="#E05252"
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
          </section>

          {/* Filtered Tickets List */}
          <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Tickets y Hallazgos Recientes ({deptFindings.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {deptFindings.length === 0 ? (
                <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No hay tickets registrados para {selectedDepartment}.
                </p>
              ) : (
                deptFindings.slice(0, 15).map((ticket) => (
                  <div
                    key={ticket.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-[#2E75B6] dark:text-cyan-400">
                          {ticket.assetCode}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black text-white ${
                            ticket.severity === 'Critica'
                              ? 'bg-[#E05252]'
                              : ticket.severity === 'Media'
                                ? 'bg-[#F59E0B] text-[#0E2A47]'
                                : 'bg-[#4F7CAC]'
                          }`}
                        >
                          {ticket.severity}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                            ticket.status === 'Resuelto'
                              ? 'bg-[#74B85B]/20 text-[#2b6318] dark:text-[#98db7f]'
                              : 'bg-slate-200 dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200'
                          }`}
                        >
                          {ticket.status}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {ticket.createdAt}
                        </span>
                      </div>
                      <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white truncate">
                        {ticket.itemTitle}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                        {ticket.description} · Reportó: {ticket.reportedBy}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: PERSONAL DEL ÁREA (ALTA CON CONTRASEÑA + RESTABLECER CLAVE)    */}
      {/* ===================================================================== */}
      {activeTab === 'personal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Create Employee Form */}
          <form
            onSubmit={handleCreateEmployee}
            className="lg:col-span-5 rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800/80">
              <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                <UserPlus className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                  Alta de Personal
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Contraseña obligatoria para todo operador y líder
                </p>
              </div>
            </div>

              {/* Department Lock vs Super Admin Selector */}
              {isSuperAdmin ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                      Departamento *
                    </label>
                    <select
                      value={empDepartment}
                      onChange={(e) => setEmpDepartment(e.target.value as Department)}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEmpRole('maquinista')}
                      className={`min-h-11 rounded-xl border-2 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        empRole === 'maquinista'
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                          : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400'
                      }`}
                    >
                      <HardHat className="w-4 h-4" />
                      <span>Operador</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmpRole('supervisor')}
                      className={`min-h-11 rounded-xl border-2 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        empRole === 'supervisor'
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                          : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400'
                      }`}
                    >
                      <UserCheck className="w-4 h-4" />
                      <span>Líder / Supervisor</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#C2D6E2]/45 dark:bg-slate-800/80 border border-[#2E75B6]/30 px-3.5 py-2.5 flex items-center gap-2 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                  <Lock className="w-4 h-4 text-[#2E75B6] shrink-0" />
                  <span>
                    Candado de departamento: solo alta de operadores para{' '}
                    <strong>{lockedDept}</strong>
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Número de Empleado *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={empNumber}
                    onChange={(e) => setEmpNumber(e.target.value)}
                    placeholder="Ej. 1045"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-mono font-semibold text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Nombre Completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    placeholder="Ej. Juan Carlos Pérez"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                      Turno *
                    </label>
                    <select
                      value={empShift}
                      onChange={(e) => setEmpShift(e.target.value as ShiftName)}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                    >
                      <option value="Turno Día">Turno Día</option>
                      <option value="Turno Noche">Turno Noche</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                      {(isSuperAdmin ? empDepartment : lockedDept) === 'Maquinado'
                        ? 'Área CNC'
                        : 'Área / Celda (Opcional)'}
                    </label>
                    {(isSuperAdmin ? empDepartment : lockedDept) === 'Maquinado' ? (
                      <select
                        value={empArea}
                        onChange={(e) => setEmpArea(e.target.value as PlantArea)}
                        className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                      >
                        {(isSuperAdmin ? empRole : 'maquinista') !== 'maquinista' && (
                          <option value="">Todas las áreas</option>
                        )}
                        {PLANT_AREAS.map((area) => (
                          <option key={area} value={area}>
                            {area}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={empArea}
                        onChange={(e) => setEmpArea(e.target.value)}
                        placeholder="Ej. CMM, Inspección Final, Línea 1..."
                        className="w-full min-h-12 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
                      />
                    )}
                  </div>
                </div>

                {/* Mandatory Password Field for ALL Operators & Leaders */}
                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Contraseña de Acceso *
                  </label>
                  <div className="relative">
                    <input
                      type={showEmpPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={empPassword}
                      onChange={(e) => setEmpPassword(e.target.value)}
                      placeholder="Mínimo 4 caracteres (ej. 1234)"
                      className="w-full min-h-12 pl-3.5 pr-12 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmpPassword((prev) => !prev)}
                      aria-label={showEmpPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
                    >
                      {showEmpPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {empError && (
                <p className="text-xs font-bold text-[#b52b2b] dark:text-red-300 bg-[#E05252]/15 border border-[#E05252]/40 rounded-lg px-3 py-2">
                  {empError}
                </p>
              )}

              <button
                type="submit"
                disabled={isSavingEmp}
                className="w-full h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {isSavingEmp
                    ? 'Guardando...'
                    : `Registrar en ${isSuperAdmin ? empDepartment : lockedDept}`}
                </span>
              </button>
          </form>

          {/* Right: Personnel Directory for the Selected Department */}
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                    Personal de {selectedDepartment}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {deptLeadersCount} líder(es) / admin · {deptOperatorsCount} operador(es)
                  </p>
                </div>
              </div>

              {deptProfiles.length === 0 ? (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-1.5">
                  <Users className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Sin personal dado de alta en {selectedDepartment}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Usa el formulario izquierdo para registrar líderes u operadores en este departamento.
                  </p>
                </div>
              ) : (
                <>
                  {/* Fast Search & Shift Filter */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={personnelSearch}
                        onChange={(e) => setPersonnelSearch(e.target.value)}
                        placeholder="Buscar por nombre, # empleado o área..."
                        className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-colors"
                      />
                    </div>
                    <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-0.5 self-start sm:self-auto">
                      {(['Todos', 'Turno Día', 'Turno Noche'] as const).map((sh) => (
                        <button
                          key={sh}
                          type="button"
                          onClick={() => setPersonnelShiftFilter(sh)}
                          className={`h-8 px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                            personnelShiftFilter === sh
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {sh === 'Todos' ? 'Todos' : sh === 'Turno Día' ? 'Día' : 'Noche'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredDeptProfiles.length === 0 ? (
                    <p className="text-xs sm:text-sm text-slate-500 py-8 text-center">
                      Ningún usuario coincide con el filtro actual.
                    </p>
                  ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[520px] overflow-y-auto -mx-5 px-5">
                  {filteredDeptProfiles.map((emp) => {
                    const isSelf = emp.employeeNumber === user?.employeeNumber;
                    const manageable = canManageProfile(emp);
                    return (
                      <div
                        key={emp.employeeNumber}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                              #{emp.employeeNumber}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {emp.name}
                            </span>
                            {isSelf && (
                              <span className="text-[11px] font-medium text-slate-400">(Tú)</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap mt-1">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                emp.role === 'super_admin'
                                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                                  : emp.role === 'maquinista'
                                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700'
                              }`}
                            >
                              {getRoleBadgeLabel(emp.role)}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {emp.department ?? 'Maquinado'}
                              {emp.area ? ` · ${emp.area}` : ''} · {emp.shift}
                            </span>
                          </div>
                        </div>

                        {manageable && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(emp);
                                setResetPwdValue('');
                                setShowResetPwd(false);
                                setResetPwdError(null);
                              }}
                              title="Restablecer Contraseña"
                              className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Clave</span>
                            </button>

                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditProfile(emp)}
                                title="Editar usuario"
                                className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setPendingDeleteProfile(emp)}
                              title="Desactivar usuario (Soft Delete)"
                              className="w-8 h-8 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                  )}
                </>
              )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: FOLLOW-UP ACTION FOR MISSED TPM                                */}
      {/* ===================================================================== */}
      {activeAlertAsset && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveAlertAsset(null)}
        >
          <div
            className="max-w-lg w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
                  Acción de Supervisión · {activeAlertAsset.asset.code}
                </p>
                <h3 className="text-base font-bold tracking-tight mt-0.5">
                  Seguimiento TPM Omitido — {activeAlertAsset.asset.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveAlertAsset(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveFollowUp} className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 text-xs space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Turno omitido: <span className="text-rose-600 dark:text-rose-400">{activeAlertAsset.shift}</span>
                </p>
                <p className="text-rose-700 dark:text-rose-300 font-medium">
                  {activeAlertAsset.overdueLabel}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Nota de Seguimiento / Acción Inmediata *
                </label>
                <textarea
                  rows={3}
                  required
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  placeholder="Ej. Se notificó al líder de turno entrante para ejecutar TPM inmediato antes de liberar producción..."
                  className="w-full rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none resize-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createEscalationTicket}
                  onChange={(e) => setCreateEscalationTicket(e.target.checked)}
                  className="w-4 h-4 accent-[#0E2A47] dark:accent-[#2E75B6]"
                />
                Generar también Ticket de Hallazgo en Tarjetas Rojas para trazabilidad
              </label>

              <button
                type="submit"
                disabled={isSavingFollowUp}
                className="w-full h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
              >
                {isSavingFollowUp
                  ? 'Guardando Seguimiento...'
                  : 'Guardar Seguimiento de Supervisión'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: RESTABLECER CONTRASEÑA                                         */}
      {/* ===================================================================== */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setResetTarget(null)}
        >
          <div
            className="max-w-md w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] text-[#92C020]">
                  Seguridad de Acceso · #{resetTarget.employeeNumber}
                </p>
                <h3 className="text-base font-bold tracking-tight mt-0.5">Restablecer Contraseña</h3>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit} className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 text-xs space-y-0.5">
                <p className="font-semibold text-slate-900 dark:text-white text-sm">
                  {resetTarget.name}
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  #{resetTarget.employeeNumber} · {getRoleBadgeLabel(resetTarget.role)} ·{' '}
                  {resetTarget.department ?? 'Maquinado'}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Nueva Contraseña *
                </label>
                <div className="relative">
                  <input
                    type={showResetPwd ? 'text' : 'password'}
                    required
                    minLength={4}
                    autoFocus
                    value={resetPwdValue}
                    onChange={(e) => {
                      setResetPwdError(null);
                      setResetPwdValue(e.target.value);
                    }}
                    placeholder="Mín. 4 caracteres"
                    className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPwd((prev) => !prev)}
                    aria-label={showResetPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 flex items-center justify-center cursor-pointer"
                  >
                    {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {resetPwdError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
                  {resetPwdError}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isResettingPwd}
                  className="flex-1 h-10 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{isResettingPwd ? 'Guardando...' : 'Guardar Nueva Contraseña'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: EDITAR PERSONAL (ADMIN PRINCIPAL)                              */}
      {/* ===================================================================== */}
      {editingProfile && isSuperAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingProfile(null)}
        >
          <div
            className="max-w-md w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] text-[#92C020]">
                  Admin Principal · #{editingProfile.employeeNumber}
                </p>
                <h3 className="text-base font-bold tracking-tight mt-0.5">Editar Perfil de Personal</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingProfile(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditProfile} className="p-5 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Nombre Completo *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Departamento
                  </label>
                  <select
                    value={editDept}
                    onChange={(e) => {
                      const nextDept = e.target.value as Department;
                      setEditDept(nextDept);
                      if (nextDept !== 'Maquinado' && (editArea === 'GROB 350' || editArea === 'Nakamura-Tome')) {
                        setEditArea('');
                      }
                    }}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Rol
                  </label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                  >
                    <option value="maquinista">Operador / Maquinista</option>
                    <option value="supervisor">Supervisor / Líder</option>
                    <option value="super_admin">Admin Principal</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Turno
                  </label>
                  <select
                    value={editShift}
                    onChange={(e) => setEditShift(e.target.value as ShiftName)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                  >
                    <option value="Turno Día">Turno Día (7AM–7PM)</option>
                    <option value="Turno Noche">Turno Noche (7PM–7AM)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {editDept === 'Maquinado' ? 'Área CNC (Alertas)' : 'Área / Celda (Alertas)'}
                  </label>
                  {editDept === 'Maquinado' ? (
                    <select
                      value={editArea}
                      onChange={(e) => setEditArea(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                    >
                      <option value="">Todas las áreas</option>
                      {PLANT_AREAS.map((area) => (
                        <option key={area} value={area}>
                          {area}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={editArea}
                      onChange={(e) => setEditArea(e.target.value)}
                      placeholder="Ej. CMM, Línea 1, Almacén..."
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    />
                  )}
                </div>
              </div>

              {editError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
                  {editError}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingProfile(null)}
                  className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="flex-1 h-10 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
                >
                  {isSavingEdit ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ISO 9001 / 13485 Mandatory Change Reason Modal: Edit User / Role */}
      <ChangeReasonModal
        isOpen={confirmEditProfileReasonOpen && Boolean(editingProfile)}
        title="Confirmar Cambio de Perfil / Rol de Usuario"
        subtitle={
          editingProfile
            ? `Se actualizará el perfil de #${editingProfile.employeeNumber} (${editingProfile.name}).`
            : undefined
        }
        badge={
          editingProfile && editingProfile.role !== editRole
            ? `Rol: ${getRoleBadgeLabel(editingProfile.role)} → ${getRoleBadgeLabel(editRole)}`
            : editingProfile
              ? `Usuario #${editingProfile.employeeNumber}`
              : undefined
        }
        confirmLabel="Guardar Cambio"
        suggestedReasons={[
          'Promoción o cambio de puesto / rol autorizado',
          'Reasignación de departamento o turno operativo',
          'Corrección de datos de perfil de empleado',
        ]}
        isSubmitting={isSavingEdit}
        onCancel={() => setConfirmEditProfileReasonOpen(false)}
        onConfirm={(reason) => executeSaveEditProfile(reason)}
      />

      {/* ISO 9001 / 13485 Mandatory Change Reason Modal: Soft Delete User */}
      <ChangeReasonModal
        isOpen={Boolean(pendingDeleteProfile)}
        title="Desactivar Usuario (Soft Delete)"
        subtitle={
          pendingDeleteProfile
            ? `Se revocará el acceso operativo de #${pendingDeleteProfile.employeeNumber} (${pendingDeleteProfile.name}) preservando todo su historial de auditorías.`
            : undefined
        }
        badge={
          pendingDeleteProfile
            ? `#${pendingDeleteProfile.employeeNumber} · ${getRoleBadgeLabel(pendingDeleteProfile.role)}`
            : undefined
        }
        confirmLabel="Desactivar Usuario"
        variant="danger"
        suggestedReasons={[
          'Baja de personal / término de relación laboral',
          'Transferencia definitiva a otra planta o área',
          'Cuenta duplicada o inactiva',
        ]}
        isSubmitting={isDeletingProfile}
        onCancel={() => setPendingDeleteProfile(null)}
        onConfirm={(reason) => executeSoftDeleteProfile(reason)}
      />
    </div>
  );
};

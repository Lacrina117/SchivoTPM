import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  ClipboardList,
  Cpu,
  Edit3,
  Eye,
  EyeOff,
  HardHat,
  KeyRound,
  ListChecks,
  Lock,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { QrLabelModal } from '../components/QrLabelModal';
import {
  DEPARTMENTS,
  type Asset,
  type AssetStatus,
  type AuditTemplate,
  type ChecklistCategory,
  type ChecklistItem,
  type Department,
  type PlantArea,
  type ShiftName,
  type UserProfileRecord,
  type UserRole,
} from '../types';

type AdminTab = 'personnel' | 'assets' | 'templates';

const PLANT_AREAS: PlantArea[] = ['GROB 350', 'Nakamura-Tome'];
const CATEGORIES: ChecklistCategory[] = ['TPM', '5S', 'LPA', 'Seguridad'];
const ADMIN_QR_READER_ID = 'schivo-admin-qr-reader';

export const Admin: React.FC = () => {
  const navigate = useNavigate();
  const { user: currentUser, isSuperAdmin, activeDepartment } = useAuth();
  const {
    profiles,
    assets: allAssets,
    templates: allTemplates,
    refreshFromCloud,
    updateAssetStatus,
    addAsset,
    deleteAsset,
    saveMachineChecklist,
    saveTemplate,
    deleteTemplate,
    createEmployeeProfile,
    resetEmployeePassword,
    deleteEmployeeProfile,
  } = useGemba();

  const [activeTab, setActiveTab] = useState<AdminTab>('personnel');
  const [qrModalAsset, setQrModalAsset] = useState<Asset | null>(null);
  const [qrBatchAssets, setQrBatchAssets] = useState<Asset[] | null>(null);
  const [globalNotice, setGlobalNotice] = useState<string | null>(null);
  const [personnelSearch, setPersonnelSearch] = useState('');
  const [personnelShiftFilter, setPersonnelShiftFilter] = useState<'Todos' | ShiftName>('Todos');

  // --- PERSONNEL / MACHINIST CREATION STATE ---
  const lockedDept: Department = currentUser?.department ?? 'Maquinado';

  // Scope machines & dedicated machine templates to the supervisor's own department (Admin Principal sees all)
  const assets = useMemo(
    () =>
      isSuperAdmin
        ? allAssets
        : allAssets.filter((a) => (a.department ?? 'Maquinado') === lockedDept),
    [allAssets, isSuperAdmin, lockedDept]
  );

  const templates = useMemo(() => {
    if (isSuperAdmin) return allTemplates;
    const deptAssetIds = new Set(assets.map((a) => `machine-tpl-${a.id}`));
    return allTemplates.filter(
      (t) => !t.id.startsWith('machine-tpl-') || deptAssetIds.has(t.id)
    );
  }, [allTemplates, isSuperAdmin, assets]);

  const closeQrModal = useCallback(() => {
    setQrModalAsset(null);
    setQrBatchAssets(null);
  }, []);
  const [empRole, setEmpRole] = useState<UserRole>('maquinista');
  const [empDepartment, setEmpDepartment] = useState<Department>(
    isSuperAdmin ? activeDepartment : lockedDept
  );
  const [empNumber, setEmpNumber] = useState('');
  const [empName, setEmpName] = useState('');
  const [empShift, setEmpShift] = useState<ShiftName>('Turno Día');
  const [empArea, setEmpArea] = useState<PlantArea>('GROB 350');
  const [empPassword, setEmpPassword] = useState('');
  const [showEmpPassword, setShowEmpPassword] = useState(false);
  const [empError, setEmpError] = useState<string | null>(null);
  const [isSavingEmp, setIsSavingEmp] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserProfileRecord | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resetPwdError, setResetPwdError] = useState<string | null>(null);
  const [isResettingPwd, setIsResettingPwd] = useState(false);

  // --- NEW ASSET FORM STATE ---
  const [showNewAssetForm, setShowNewAssetForm] = useState(false);
  const [assetCode, setAssetCode] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetModel, setAssetModel] = useState('');
  const [assetArea, setAssetArea] = useState<PlantArea>('GROB 350');
  const [assetDepartment, setAssetDepartment] = useState<Department>(
    isSuperAdmin ? activeDepartment : lockedDept
  );
  const [assetFormError, setAssetFormError] = useState<string | null>(null);
  const [isSavingAsset, setIsSavingAsset] = useState(false);
  const [isRefreshingProfiles, setIsRefreshingProfiles] = useState(false);

  // --- PER-MACHINE TPM / 5S STEP BUILDER STATE ---
  const [configuringAsset, setConfiguringAsset] = useState<Asset | null>(null);
  const [machineItemsDraft, setMachineItemsDraft] = useState<ChecklistItem[]>([]);
  const [quickStepTitle, setQuickStepTitle] = useState('');
  const [quickStepCategory, setQuickStepCategory] = useState<ChecklistCategory>('TPM');
  const [quickStepCriteria, setQuickStepCriteria] = useState('');
  const [isSavingMachineSteps, setIsSavingMachineSteps] = useState(false);

  // --- ADMIN QR SCANNER MODAL STATE (for scanning machine QR to configure TPM) ---
  const [showAdminQrModal, setShowAdminQrModal] = useState(false);
  const [adminQrError, setAdminQrError] = useState<string | null>(null);
  const adminScannerRef = useRef<Html5Qrcode | null>(null);

  // --- GENERAL TEMPLATE EDITOR STATE ---
  const [editingTemplate, setEditingTemplate] = useState<AuditTemplate | null>(null);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);

  const openMachineStepEditor = useCallback(
    (asset: Asset) => {
      const existingTpl =
        templates.find((t) => t.id === `machine-tpl-${asset.id}`) ??
        templates.find((t) => t.id === asset.defaultTemplateId);

      setConfiguringAsset(asset);
      setMachineItemsDraft(
        existingTpl && existingTpl.items.length > 0
          ? JSON.parse(JSON.stringify(existingTpl.items))
          : []
      );
      setQuickStepTitle('');
      setQuickStepCriteria('');
      setQuickStepCategory('TPM');
      setGlobalNotice(null);
    },
    [templates]
  );

  const stopAdminQrScanner = useCallback(async () => {
    const inst = adminScannerRef.current;
    if (!inst) return;
    try {
      if (inst.isScanning) await inst.stop();
      inst.clear();
    } catch {
      // Ignore cleanup errors
    } finally {
      adminScannerRef.current = null;
    }
  }, []);

  const assetsRef = useRef(assets);
  const openEditorRef = useRef(openMachineStepEditor);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    openEditorRef.current = openMachineStepEditor;
  }, [openMachineStepEditor]);

  useEffect(() => {
    if (!showAdminQrModal) {
      void stopAdminQrScanner();
      return;
    }

    let cancelled = false;
    let handled = false;
    const startScan = async () => {
      setAdminQrError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setAdminQrError('Cámara no disponible en este dispositivo. Agrega o elige la máquina manualmente.');
        return;
      }
      let scanner: Html5Qrcode | null = null;
      try {
        scanner = new Html5Qrcode(ADMIN_QR_READER_ID, { verbose: false });
        adminScannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            if (cancelled || handled) return;
            handled = true;
            const clean = decoded
              .trim()
              .replace(/^gf:\/\//i, '')
              .split('/')
              .filter(Boolean)
              .pop()
              ?.toUpperCase() ?? decoded.trim().toUpperCase();

            void stopAdminQrScanner();
            setShowAdminQrModal(false);

            const matched = assetsRef.current.find(
              (a) => a.code.toUpperCase() === clean || a.id.toUpperCase() === clean
            );
            if (matched) {
              setActiveTab('assets');
              openEditorRef.current(matched);
              setGlobalNotice(`QR leído: ${matched.code} (${matched.name}). Configura sus puntos TPM / 5S.`);
            } else {
              setActiveTab('assets');
              setAssetCode(clean);
              setShowNewAssetForm(true);
              setGlobalNotice(`QR nuevo detectado (${clean}). Completa el nombre para registrar la máquina.`);
            }
          },
          () => {}
        );
        if (cancelled) {
          try {
            if (scanner.isScanning) await scanner.stop();
            scanner.clear();
          } catch {
            // Ignore race cleanup
          }
          if (adminScannerRef.current === scanner) {
            adminScannerRef.current = null;
          }
        }
      } catch (err) {
        if (adminScannerRef.current === scanner) {
          adminScannerRef.current = null;
        }
        if (!cancelled) {
          setAdminQrError(
            err instanceof Error ? err.message : 'No se pudo iniciar la cámara trasera.'
          );
        }
      }
    };

    const timer = window.setTimeout(() => void startScan(), 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void stopAdminQrScanner();
    };
  }, [showAdminQrModal, stopAdminQrScanner]);

  // --- HANDLERS: PERSONNEL ---
  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError(null);
    const targetDept: Department = isSuperAdmin ? empDepartment : lockedDept;
    const targetRole: UserRole = isSuperAdmin ? empRole : 'maquinista';
    if (!empPassword.trim() || empPassword.trim().length < 4) {
      setEmpError('La contraseña es obligatoria para todo el personal (mínimo 4 caracteres).');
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
        setEmpError(res.error ?? 'No se pudo registrar el usuario.');
        return;
      }
      setGlobalNotice(
        `${targetRole === 'maquinista' ? 'Operador / Maquinista' : 'Supervisor / Líder'} #${res.profile?.employeeNumber} (${res.profile?.name}) registrado correctamente en ${targetDept}.`
      );
      setEmpNumber('');
      setEmpName('');
      setEmpPassword('');
      setShowEmpPassword(false);
    } finally {
      setIsSavingEmp(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetPwdError(null);
    setIsResettingPwd(true);
    try {
      const res = await resetEmployeePassword(resetTarget.employeeNumber, resetPwdValue);
      if (!res.ok) {
        setResetPwdError(res.error ?? 'No se pudo restablecer la contraseña.');
        return;
      }
      setGlobalNotice(
        `Contraseña restablecida para #${resetTarget.employeeNumber} (${resetTarget.name}).`
      );
      setResetTarget(null);
      setResetPwdValue('');
      setShowResetPwd(false);
    } finally {
      setIsResettingPwd(false);
    }
  };

  // --- HANDLERS: NEW MACHINE ---
  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingAsset) return;
    const cleanCode = assetCode.trim().toUpperCase();
    if (!cleanCode || !assetName.trim()) {
      setAssetFormError('El código (ej. GROB-01) y nombre de la máquina son obligatorios.');
      return;
    }

    setAssetFormError(null);
    setIsSavingAsset(true);
    try {
      const res = await addAsset({
        code: cleanCode,
        name: assetName,
        model: assetModel || 'Equipo CNC',
        area: assetArea,
        department: isSuperAdmin ? assetDepartment : lockedDept,
        operator: 'Por asignar',
        defaultTemplateId: '',
      });

      if (!res.ok || !res.asset) {
        setAssetFormError(res.error ?? 'No se pudo registrar la máquina.');
        return;
      }

      const created = res.asset;
      setAssetCode('');
      setAssetName('');
      setAssetModel('');
      setShowNewAssetForm(false);
      // Open its per-machine TPM/5S step configurator immediately!
      openMachineStepEditor(created);
      setGlobalNotice(
        `Máquina ${created.code} (${created.name}) creada. Ahora agrega los puntos de TPM / 5S a revisar.`
      );
    } finally {
      setIsSavingAsset(false);
    }
  };

  // --- HANDLERS: PER-MACHINE STEPS ---
  const handleAddQuickMachineStep = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickStepTitle.trim();
    if (!title) return;

    const newItem: ChecklistItem = {
      id: `step-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      order: machineItemsDraft.length + 1,
      title,
      question: `¿Se revisó "${title}" y cumple con el estándar establecido?`,
      acceptanceCriteria:
        quickStepCriteria.trim() ||
        'Verificar condición visual, limpieza, nivel o funcionamiento dentro de especificación.',
      categoryTag: quickStepCategory,
      criticalSafety: quickStepCategory === 'Seguridad',
    };

    setMachineItemsDraft((prev) => [...prev, newItem]);
    setQuickStepTitle('');
    setQuickStepCriteria('');
  };

  const updateMachineDraftItem = (itemId: string, patch: Partial<ChecklistItem>) => {
    setMachineItemsDraft((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it))
    );
  };

  const moveMachineDraftItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= machineItemsDraft.length) return;
    const next = [...machineItemsDraft];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setMachineItemsDraft(next.map((it, i) => ({ ...it, order: i + 1 })));
  };

  const removeMachineDraftItem = (itemId: string) => {
    setMachineItemsDraft((prev) =>
      prev.filter((it) => it.id !== itemId).map((it, i) => ({ ...it, order: i + 1 }))
    );
  };

  const handleSaveMachineSteps = async () => {
    if (!configuringAsset || machineItemsDraft.length === 0) return;
    if (machineItemsDraft.some((it) => !it.title.trim())) {
      setGlobalNotice('Todos los puntos TPM / 5S deben tener un título antes de guardar.');
      return;
    }
    setIsSavingMachineSteps(true);
    try {
      const cleanedItems = machineItemsDraft.map((it) => ({
        ...it,
        title: it.title.trim(),
        question: it.question.trim() || `¿Se revisó "${it.title.trim()}" y cumple con el estándar establecido?`,
      }));
      const saved = await saveMachineChecklist(configuringAsset.id, cleanedItems);
      if (!saved) {
        setGlobalNotice('No se pudieron guardar los puntos en Supabase. Verifica tu conexión.');
        return;
      }
      setGlobalNotice(
        `Se guardaron ${cleanedItems.length} punto(s) de TPM / 5S para ${configuringAsset.name} (${configuringAsset.code}). Ya están activos para los maquinistas.`
      );
      setConfiguringAsset(null);
    } finally {
      setIsSavingMachineSteps(false);
    }
  };

  // --- HANDLERS: GENERAL TEMPLATES ---
  const startNewTemplate = () => {
    setGlobalNotice(null);
    setEditingTemplate({
      id: `tpl-${Date.now()}`,
      name: 'Nuevo Checklist General',
      category: 'TPM',
      estimatedMinutes: 5,
      frequency: 'Diario',
      applicableAreas: ['GROB 350', 'Nakamura-Tome'],
      items: [
        {
          id: `item-${Date.now()}-1`,
          order: 1,
          title: 'Verificación Inicial de Seguridad',
          question: '¿El equipo y sus guardas están libres de obstrucciones y en condición segura?',
          acceptanceCriteria: 'Guardas cerradas, paro de emergencia operativo y área despejada.',
          categoryTag: 'Seguridad',
          criticalSafety: true,
        },
      ],
    });
  };

  const visibleProfiles = isSuperAdmin
    ? profiles
    : profiles.filter((p) => (p.department ?? 'Maquinado') === lockedDept);
  const filteredProfiles = visibleProfiles.filter((emp) => {
    const q = personnelSearch.trim().toLowerCase();
    const okShift = personnelShiftFilter === 'Todos' || emp.shift === personnelShiftFilter;
    const okQuery =
      !q ||
      emp.name.toLowerCase().includes(q) ||
      emp.employeeNumber.toLowerCase().includes(q) ||
      (emp.area ?? '').toLowerCase().includes(q) ||
      (emp.department ?? '').toLowerCase().includes(q);
    return okShift && okQuery;
  });
  const machinistsCount = visibleProfiles.filter((p) => p.role === 'maquinista').length;
  const supervisorsCount = visibleProfiles.filter((p) => p.role !== 'maquinista').length;

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-[-0.025em]">
          Administración de Planta
        </h1>
        <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-1">
          Alta de personal, configuración de TPM por máquina (ej. GROB 1) y generación de etiquetas QR.
        </p>
      </section>

      {globalNotice && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {globalNotice}
          </span>
          <button
            type="button"
            onClick={() => setGlobalNotice(null)}
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clean Horizontal Underline Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 grid grid-cols-3 sm:flex sm:items-center gap-0.5 sm:gap-1 max-w-full">
        <button
          type="button"
          onClick={() => setActiveTab('personnel')}
          className={`relative h-11 px-1.5 sm:px-4 text-[11.5px] sm:text-[13.5px] font-semibold inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'personnel'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden min-[380px]:inline-block" />
          <span>Personal</span>
          <span className="font-mono text-[10.5px] sm:text-[11px] px-1 sm:px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {visibleProfiles.length}
          </span>
          {activeTab === 'personnel' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('assets')}
          className={`relative h-11 px-1.5 sm:px-4 text-[11.5px] sm:text-[13.5px] font-semibold inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'assets'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Cpu className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden min-[380px]:inline-block" />
          <span className="sm:hidden">Máquinas</span>
          <span className="hidden sm:inline">Máquinas &amp; TPM</span>
          <span className="font-mono text-[10.5px] sm:text-[11px] px-1 sm:px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {assets.length}
          </span>
          {activeTab === 'assets' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('templates')}
          className={`relative h-11 px-1.5 sm:px-4 text-[11.5px] sm:text-[13.5px] font-semibold inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-2 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'templates'
              ? 'text-[#0E2A47] dark:text-white'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 hidden min-[380px]:inline-block" />
          <span>Plantillas</span>
          <span className="font-mono text-[10.5px] sm:text-[11px] px-1 sm:px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            {templates.length}
          </span>
          {activeTab === 'templates' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0E2A47] dark:bg-[#92C020] rounded-full" />
          )}
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PERSONNEL / MACHINIST MANAGEMENT (SUPERVISOR-ONLY)             */}
      {/* ===================================================================== */}
      {activeTab === 'personnel' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Create Machinist / Supervisor Form */}
          <form
            onSubmit={handleCreateEmployee}
            className="lg:col-span-5 rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
              <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                <UserPlus className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                  Dar de Alta Personal
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Contraseña obligatoria para todo el personal
                </p>
              </div>
            </div>

              {/* Role & Department (super_admin vs locked department leader) */}
              {isSuperAdmin ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Departamento *
                    </label>
                    <select
                      value={empDepartment}
                      onChange={(e) => {
                        const nextDept = e.target.value as Department;
                        setEmpDepartment(nextDept);
                        if (nextDept === 'Maquinado') {
                          setEmpArea('GROB 350');
                        } else if (empArea === 'GROB 350' || empArea === 'Nakamura-Tome') {
                          setEmpArea('');
                        }
                      }}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setEmpRole('maquinista')}
                      className={`h-9 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        empRole === 'maquinista'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <HardHat className="w-3.5 h-3.5" />
                      <span>Operador</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmpRole('supervisor')}
                      className={`h-9 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        empRole === 'supervisor'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Supervisor / Líder</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    Candado de área: solo personal operativo para <strong>{lockedDept}</strong>
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Turno
                    </label>
                    <select
                      value={empShift}
                      onChange={(e) => setEmpShift(e.target.value as ShiftName)}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      <option value="Turno Día">Turno Día (7AM–7PM)</option>
                      <option value="Turno Noche">Turno Noche (7PM–7AM)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {(isSuperAdmin ? empDepartment : lockedDept) === 'Maquinado'
                        ? 'Área CNC'
                        : 'Área / Celda (Opcional)'}
                    </label>
                    {(isSuperAdmin ? empDepartment : lockedDept) === 'Maquinado' ? (
                      <select
                        value={empArea}
                        onChange={(e) => setEmpArea(e.target.value as PlantArea)}
                        className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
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
                        placeholder="Ej. CMM, Inspección Final..."
                        className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                      />
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Contraseña de Acceso *
                  </label>
                  <div className="relative">
                    <input
                      type={showEmpPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={empPassword}
                      onChange={(e) => setEmpPassword(e.target.value)}
                      placeholder="Mínimo 4 caracteres"
                      className="w-full h-10 pl-3 pr-10 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmpPassword((prev) => !prev)}
                      aria-label={showEmpPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 flex items-center justify-center cursor-pointer"
                    >
                      {showEmpPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {empError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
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
                    ? 'Guardando en Supabase...'
                    : empRole === 'maquinista'
                      ? 'Crear Maquinista'
                      : 'Crear Supervisor / Líder'}
                </span>
              </button>
          </form>

          {/* Registered Personnel Directory */}
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
                <div>
                  <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                    Personal Registrado en Planta
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {machinistsCount} maquinista(s) · {supervisorsCount} supervisor(es) / líder(es)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRefreshingProfiles}
                  onClick={async () => {
                    setIsRefreshingProfiles(true);
                    try {
                      await refreshFromCloud();
                      setGlobalNotice('Directorio de personal actualizado desde Supabase.');
                    } finally {
                      setIsRefreshingProfiles(false);
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingProfiles ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingProfiles ? 'Actualizando...' : 'Actualizar'}</span>
                </button>
              </div>

              {visibleProfiles.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  Aún no hay personal registrado. Da de alta a tus operadores en el formulario.
                </p>
              ) : (
                <>
                  {/* Fast Search & Shift Filter Bar */}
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

                  {filteredProfiles.length === 0 ? (
                    <p className="text-xs sm:text-sm text-slate-500 py-8 text-center">
                      Ningún usuario coincide con el filtro actual.
                    </p>
                  ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[480px] overflow-y-auto -mx-5 px-5">
                  {filteredProfiles.map((emp) => {
                    const isSelf = emp.employeeNumber === currentUser?.employeeNumber;
                    const canManage =
                      !isSelf &&
                      (isSuperAdmin ||
                        (emp.role === 'maquinista' &&
                          (emp.department ?? 'Maquinado') === lockedDept));
                    return (
                      <div
                        key={emp.employeeNumber}
                        className="py-3.5 flex items-center justify-between gap-3"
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
                              <span className="text-[11px] font-medium text-slate-400">
                                (Tú)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap mt-1">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                emp.role === 'super_admin'
                                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                                  : emp.role === 'maquinista'
                                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700'
                              }`}
                            >
                              {emp.role === 'super_admin'
                                ? 'Admin Principal'
                                : emp.role === 'maquinista'
                                  ? 'Operador'
                                  : 'Supervisor / Líder'}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {emp.department ?? 'Maquinado'}
                              {emp.area ? ` · ${emp.area}` : ''} · {emp.shift}
                            </span>
                          </div>
                        </div>

                        {canManage && (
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
                              className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-[#0E2A47] dark:text-slate-400 dark:hover:text-sky-400 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (
                                  window.confirm(
                                    `¿Eliminar al usuario #${emp.employeeNumber} (${emp.name})?`
                                  )
                                ) {
                                  const res = await deleteEmployeeProfile(emp.employeeNumber);
                                  if (!res.ok) {
                                    setGlobalNotice(
                                      res.error ?? `No se pudo eliminar a #${emp.employeeNumber}.`
                                    );
                                  } else {
                                    setGlobalNotice(`Usuario #${emp.employeeNumber} eliminado.`);
                                  }
                                }
                              }}
                              title="Eliminar usuario"
                              className="w-8 h-8 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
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
                          #{resetTarget.employeeNumber} · {resetTarget.name}
                        </p>
                        <h3 className="text-base font-bold tracking-tight">Restablecer Contraseña</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResetTarget(null)}
                        className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <form onSubmit={handleResetPassword} className="p-5 space-y-4">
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
                          placeholder="Nueva contraseña (mín. 4 caracteres)"
                          className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPwd((prev) => !prev)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 flex items-center justify-center cursor-pointer"
                        >
                          {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {resetPwdError && (
                        <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
                          {resetPwdError}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={isResettingPwd}
                        className="w-full h-10 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
                      >
                        {isResettingPwd ? 'Guardando...' : 'Guardar Nueva Contraseña'}
                      </button>
                    </form>
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MACHINES & PER-MACHINE TPM / 5S CONFIGURATOR (GROB 1, etc.)    */}
      {/* ===================================================================== */}
      {activeTab === 'assets' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Registra tus equipos o escanea su QR para definir sus puntos exactos de TPM / 5S e imprimir etiquetas.
            </p>
            <div className="flex flex-wrap gap-2">
              {assets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQrBatchAssets(assets)}
                  className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir QR por Lote ({assets.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAdminQrModal(true)}
                className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>Escanear QR Máquina</span>
              </button>

              <button
                type="button"
                onClick={() => setShowNewAssetForm((prev) => !prev)}
                className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {showNewAssetForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{showNewAssetForm ? 'Cancelar' : 'Agregar Máquina'}</span>
              </button>
            </div>
          </div>

          {/* New Machine Form */}
          {showNewAssetForm && (
            <form
              onSubmit={handleCreateAsset}
              className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4"
            >
              <h2 className="text-[15px] font-bold text-slate-900 dark:text-white flex items-center gap-2 tracking-tight">
                <QrCode className="w-4 h-4 text-[#0E2A47] dark:text-sky-400" />
                Dar de Alta Máquina (ej. GROB 1)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Código QR Único * (ej. GROB-01)
                  </label>
                  <input
                    type="text"
                    required
                    value={assetCode}
                    onChange={(e) => setAssetCode(e.target.value)}
                    placeholder="GROB-01"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-mono uppercase text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nombre de Máquina *
                  </label>
                  <input
                    type="text"
                    required
                    value={assetName}
                    onChange={(e) => setAssetName(e.target.value)}
                    placeholder="GROB 1"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Modelo / Descripción
                  </label>
                  <input
                    type="text"
                    value={assetModel}
                    onChange={(e) => setAssetModel(e.target.value)}
                    placeholder="Centro Maquinado 5 Ejes"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Área de Planta
                  </label>
                  <select
                    value={assetArea}
                    onChange={(e) => setAssetArea(e.target.value as PlantArea)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                  >
                    {PLANT_AREAS.map((area) => (
                      <option key={area} value={area}>
                        {area}
                      </option>
                    ))}
                  </select>
                </div>

                {isSuperAdmin && (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Departamento
                    </label>
                    <select
                      value={assetDepartment}
                      onChange={(e) => setAssetDepartment(e.target.value as Department)}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    >
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {assetFormError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
                  {assetFormError}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingAsset}
                  className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {isSavingAsset
                      ? 'Guardando máquina...'
                      : 'Guardar y Configurar Puntos TPM / 5S'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* PER-MACHINE TPM / 5S STEP BUILDER PANEL */}
          {configuringAsset && (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-md overflow-hidden">
              <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#92C020]">
                    Configuración de Puntos TPM / 5S
                  </p>
                  <h2 className="text-base font-bold tracking-tight mt-0.5">
                    {configuringAsset.code} — {configuringAsset.name} ({configuringAsset.area})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setConfiguringAsset(null)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-5">
                <form
                  onSubmit={handleAddQuickMachineStep}
                  className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3"
                >
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Agregar punto a revisar en {configuringAsset.name}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                    <input
                      type="text"
                      value={quickStepTitle}
                      onChange={(e) => setQuickStepTitle(e.target.value)}
                      placeholder="Ej. Aceite del spindle, Papel de la rebaba, Carritos de la rebaba..."
                      className="md:col-span-5 h-10 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    />
                    <select
                      value={quickStepCategory}
                      onChange={(e) => setQuickStepCategory(e.target.value as ChecklistCategory)}
                      className="md:col-span-2 h-10 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={quickStepCriteria}
                      onChange={(e) => setQuickStepCriteria(e.target.value)}
                      placeholder="Criterio / estándar (opcional)"
                      className="md:col-span-3 h-10 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    />
                    <button
                      type="submit"
                      className="md:col-span-2 h-10 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Agregar</span>
                    </button>
                  </div>
                </form>

                {machineItemsDraft.length === 0 ? (
                  <p className="text-xs sm:text-sm text-slate-500 text-center py-6">
                    Agrega arriba los pasos que el maquinista deberá revisar en {configuringAsset.name}.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {machineItemsDraft.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold">
                              Paso {idx + 1}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                              {item.categoryTag}
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveMachineDraftItem(idx, -1)}
                              className="w-8 h-8 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === machineItemsDraft.length - 1}
                              onClick={() => moveMachineDraftItem(idx, 1)}
                              className="w-8 h-8 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeMachineDraftItem(item.id)}
                              className="w-8 h-8 rounded-md hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) =>
                              updateMachineDraftItem(item.id, {
                                title: e.target.value,
                                question: `¿Se revisó "${e.target.value}" y cumple con el estándar establecido?`,
                              })
                            }
                            className="h-9 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white outline-none"
                          />
                          <input
                            type="text"
                            value={item.acceptanceCriteria}
                            onChange={(e) =>
                              updateMachineDraftItem(item.id, {
                                acceptanceCriteria: e.target.value,
                              })
                            }
                            className="h-9 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 outline-none"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setConfiguringAsset(null)}
                    className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs sm:text-sm cursor-pointer transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={machineItemsDraft.length === 0 || isSavingMachineSteps}
                    onClick={() => void handleSaveMachineSteps()}
                    className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {isSavingMachineSteps
                        ? 'Guardando en Supabase...'
                        : `Guardar ${machineItemsDraft.length} Punto(s) para ${configuringAsset.name}`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Machines List */}
          {assets.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
              <Cpu className="w-8 h-8 text-slate-400 mx-auto stroke-[1.75]" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Aún no hay máquinas registradas
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Haz clic en &ldquo;Agregar Máquina&rdquo; para dar de alta tus estaciones (ej. GROB 1) y configurar su checklist TPM.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {assets.map((asset) => {
                const machineTpl =
                  templates.find((t) => t.id === asset.defaultTemplateId) ??
                  templates.find(
                    (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(asset.area)
                  );
                const dotColor =
                  asset.status === 'Operativa'
                    ? 'bg-emerald-500'
                    : asset.status === 'Advertencia'
                      ? 'bg-amber-500'
                      : 'bg-rose-500';
                return (
                  <div
                    key={asset.id}
                    className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                          <span className="font-mono text-xs font-semibold text-[#0E2A47] dark:text-sky-400">
                            {asset.code}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {asset.area}
                          </span>
                        </div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
                          {asset.name}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {asset.model}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrModalAsset(asset)}
                          title="Imprimir Etiqueta QR"
                          className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>QR</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (
                              window.confirm(
                                `¿Eliminar la máquina ${asset.code} (${asset.name}) y sus puntos TPM configurados?`
                              )
                            ) {
                              if (configuringAsset?.id === asset.id) {
                                setConfiguringAsset(null);
                              }
                              const res = await deleteAsset(asset.id);
                              if (!res.ok) {
                                setGlobalNotice(
                                  res.error ?? `No se pudo eliminar la máquina ${asset.code}.`
                                );
                              } else {
                                setGlobalNotice(`Máquina ${asset.code} eliminada.`);
                              }
                            }
                          }}
                          title="Eliminar máquina"
                          className="w-8 h-8 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {machineTpl && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Puntos TPM / 5S asignados ({machineTpl.items.length})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {machineTpl.items.slice(0, 4).map((pt) => (
                            <span
                              key={pt.id}
                              className="px-2 py-0.5 rounded bg-white dark:bg-[#0F1928] border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                            >
                              {pt.order}. {pt.title}
                            </span>
                          ))}
                          {machineTpl.items.length > 4 && (
                            <span className="px-1.5 py-0.5 text-[11px] text-slate-400">
                              +{machineTpl.items.length - 4} más
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => openMachineStepEditor(asset)}
                        className="h-9 flex-1 px-3 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <ListChecks className="w-3.5 h-3.5" />
                        <span>Configurar Puntos TPM</span>
                      </button>

                      <select
                        value={asset.status}
                        onChange={(e) =>
                          void updateAssetStatus(asset.id, e.target.value as AssetStatus)
                        }
                        aria-label={`Estatus de ${asset.code}`}
                        className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                      >
                        <option value="Operativa">Operativa</option>
                        <option value="Advertencia">Advertencia</option>
                        <option value="Con Falla">Con Falla</option>
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            asset.defaultTemplateId
                              ? `/audit/${asset.id}/${asset.defaultTemplateId}`
                              : `/audit/${asset.id}`
                          )
                        }
                        className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Probar</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: GENERAL TEMPLATES                                              */}
      {/* ===================================================================== */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Administra plantillas generales o edita las plantillas específicas por máquina.
            </p>
            {!editingTemplate && (
              <button
                type="button"
                onClick={startNewTemplate}
                className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Nueva Plantilla General</span>
              </button>
            )}
          </div>

          {editingTemplate ? (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                  Editar Plantilla
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={editingTemplate.name}
                  onChange={(e) =>
                    setEditingTemplate({ ...editingTemplate, name: e.target.value })
                  }
                  placeholder="Nombre de la plantilla"
                  className="sm:col-span-2 h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                />
                <select
                  value={editingTemplate.category}
                  onChange={(e) =>
                    setEditingTemplate({
                      ...editingTemplate,
                      category: e.target.value as ChecklistCategory,
                    })
                  }
                  className="h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                {editingTemplate.items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-400 w-6">
                        {idx + 1}.
                      </span>
                      <input
                        type="text"
                        value={item.title}
                        onChange={(e) =>
                          setEditingTemplate({
                            ...editingTemplate,
                            items: editingTemplate.items.map((it) =>
                              it.id === item.id
                                ? {
                                    ...it,
                                    title: e.target.value,
                                    question: `¿Se revisó "${e.target.value}" y cumple con el estándar establecido?`,
                                  }
                                : it
                            ),
                          })
                        }
                        placeholder="Título del punto"
                        className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                      />
                      <button
                        type="button"
                        disabled={editingTemplate.items.length <= 1}
                        onClick={() =>
                          setEditingTemplate({
                            ...editingTemplate,
                            items: editingTemplate.items
                              .filter((it) => it.id !== item.id)
                              .map((it, i) => ({ ...it, order: i + 1 })),
                          })
                        }
                        title="Eliminar punto"
                        className="w-8 h-8 rounded-md hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 disabled:opacity-35 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={item.acceptanceCriteria}
                      onChange={(e) =>
                        setEditingTemplate({
                          ...editingTemplate,
                          items: editingTemplate.items.map((it) =>
                            it.id === item.id ? { ...it, acceptanceCriteria: e.target.value } : it
                          ),
                        })
                      }
                      placeholder="Criterio de aceptación"
                      className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 outline-none"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() =>
                    setEditingTemplate({
                      ...editingTemplate,
                      items: [
                        ...editingTemplate.items,
                        {
                          id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                          order: editingTemplate.items.length + 1,
                          title: 'Nuevo punto de revisión',
                          question: '¿Cumple con el estándar?',
                          acceptanceCriteria: 'Dentro de especificación.',
                          categoryTag: editingTemplate.category,
                        },
                      ],
                    })
                  }
                  className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  + Agregar Punto
                </button>
                <button
                  type="button"
                  disabled={
                    isSavingTemplate ||
                    !editingTemplate.name.trim() ||
                    editingTemplate.items.length === 0 ||
                    editingTemplate.items.some((it) => !it.title.trim())
                  }
                  onClick={async () => {
                    if (
                      isSavingTemplate ||
                      !editingTemplate.name.trim() ||
                      editingTemplate.items.length === 0 ||
                      editingTemplate.items.some((it) => !it.title.trim())
                    ) {
                      return;
                    }
                    setIsSavingTemplate(true);
                    try {
                      const res = await saveTemplate({
                        ...editingTemplate,
                        name: editingTemplate.name.trim(),
                        items: editingTemplate.items.map((it) => ({
                          ...it,
                          title: it.title.trim(),
                          question:
                            it.question.trim() || `¿Se revisó "${it.title.trim()}" y cumple?`,
                        })),
                      });
                      if (!res.ok) {
                        setGlobalNotice(res.error ?? 'No se pudo guardar la plantilla.');
                        return;
                      }
                      setGlobalNotice(`Plantilla "${editingTemplate.name.trim()}" actualizada.`);
                      setEditingTemplate(null);
                    } finally {
                      setIsSavingTemplate(false);
                    }
                  }}
                  className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  {isSavingTemplate ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </div>
          ) : templates.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
              <ClipboardList className="w-8 h-8 text-slate-400 mx-auto stroke-[1.75]" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Sin plantillas creadas todavía
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Crea una plantilla general o configura puntos directamente desde cada máquina.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold">
                        {tpl.category}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {tpl.items.length} puntos · {tpl.frequency}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-1">
                      {tpl.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingTemplate(JSON.parse(JSON.stringify(tpl)) as AuditTemplate)
                      }
                      className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (window.confirm(`¿Eliminar la plantilla "${tpl.name}"?`)) {
                          const res = await deleteTemplate(tpl.id);
                          if (!res.ok) {
                            setGlobalNotice(res.error ?? 'No se pudo eliminar la plantilla.');
                          } else {
                            setGlobalNotice(`Plantilla "${tpl.name}" eliminada.`);
                          }
                        }
                      }}
                      className="w-9 h-9 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin QR Scanner Modal */}
      {showAdminQrModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowAdminQrModal(false)}
        >
          <div
            className="max-w-md w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold tracking-tight">Escanear QR para Configurar TPM</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Apunta al código QR de la máquina (ej. GROB-01)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminQrModal(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div
                id={ADMIN_QR_READER_ID}
                className="w-full min-h-64 rounded-lg bg-[#091626] overflow-hidden"
              />
              {adminQrError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg p-3">
                  {adminQrError}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <QrLabelModal
        asset={qrModalAsset}
        batchAssets={qrBatchAssets}
        onClose={closeQrModal}
      />
    </div>
  );
};

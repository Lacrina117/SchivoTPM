import React, { useCallback, useEffect, useRef, useState } from 'react';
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
    assets,
    templates,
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
  const [globalNotice, setGlobalNotice] = useState<string | null>(null);

  // --- PERSONNEL / MACHINIST CREATION STATE ---
  const lockedDept: Department = currentUser?.department ?? 'Maquinado';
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
    const startScan = async () => {
      setAdminQrError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setAdminQrError('Cámara no disponible en este dispositivo. Agrega o elige la máquina manualmente.');
        return;
      }
      try {
        const scanner = new Html5Qrcode(ADMIN_QR_READER_ID, { verbose: false });
        adminScannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            if (cancelled) return;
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
        }
      } catch (err) {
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
    if (assets.some((a) => a.code.toUpperCase() === cleanCode)) {
      setAssetFormError(`Ya existe una máquina con el código ${cleanCode}.`);
      return;
    }

    setAssetFormError(null);
    setIsSavingAsset(true);
    try {
      const created = await addAsset({
        code: cleanCode,
        name: assetName,
        model: assetModel || 'Equipo CNC',
        area: assetArea,
        operator: 'Por asignar',
        defaultTemplateId: '',
      });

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
    setIsSavingMachineSteps(true);
    try {
      await saveMachineChecklist(configuringAsset.id, machineItemsDraft);
      setGlobalNotice(
        `Se guardaron ${machineItemsDraft.length} punto(s) de TPM / 5S para ${configuringAsset.name} (${configuringAsset.code}). Ya están activos para los maquinistas.`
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
  const machinistsCount = visibleProfiles.filter((p) => p.role === 'maquinista').length;
  const supervisorsCount = visibleProfiles.filter((p) => p.role !== 'maquinista').length;

  return (
    <div className="space-y-6">
      {/* Steel-Blue Corporate Sub-Header */}
      <section className="-mx-3.5 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-4 bg-[#C2D6E2] dark:bg-slate-800 border-b border-slate-300/80 dark:border-slate-700">
        <h1 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-white tracking-tight">
          Administración Exclusiva de Líderes &amp; Supervisores
        </h1>
        <p className="text-xs sm:text-sm font-bold text-[#0E2A47]/80 dark:text-slate-300 mt-0.5">
          Schivo Manufacturing Mexico SA de CV · Alta de maquinistas, configuración de TPM por máquina (ej. GROB 1) y etiquetas QR.
        </p>
      </section>

      {globalNotice && (
        <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B] px-4 py-3 text-sm font-bold text-[#2b6318] dark:text-[#98db7f] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Check className="w-5 h-5 text-[#74B85B] shrink-0" />
            {globalNotice}
          </span>
          <button type="button" onClick={() => setGlobalNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 3 Admin Navigation Tabs */}
      <div className="grid grid-cols-3 gap-2 max-w-2xl">
        <button
          type="button"
          onClick={() => setActiveTab('personnel')}
          className={`min-h-12 px-3 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 border cursor-pointer transition-colors ${
            activeTab === 'personnel'
              ? 'bg-[#2E75B6] border-[#2E75B6] text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]/60'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Personal ({visibleProfiles.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('assets')}
          className={`min-h-12 px-3 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 border cursor-pointer transition-colors ${
            activeTab === 'assets'
              ? 'bg-[#2E75B6] border-[#2E75B6] text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]/60'
          }`}
        >
          <Cpu className="w-4 h-4" />
          <span>Máquinas &amp; TPM ({assets.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('templates')}
          className={`min-h-12 px-3 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 border cursor-pointer transition-colors ${
            activeTab === 'templates'
              ? 'bg-[#2E75B6] border-[#2E75B6] text-white shadow-sm'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]/60'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          <span>Plantillas ({templates.length})</span>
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
            className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden h-fit"
          >
            <div className="h-1.5 bg-[#92C020]" />
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#C2D6E2] dark:bg-slate-800 text-[#0E2A47] dark:text-cyan-400 flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                    Dar de Alta Personal
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Contraseña obligatoria para todo el personal
                  </p>
                </div>
              </div>

              {/* Role & Department (super_admin vs locked department leader) */}
              {isSuperAdmin ? (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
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
                      className="w-full min-h-12 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                    >
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEmpRole('maquinista')}
                      className={`min-h-12 rounded-xl border-2 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        empRole === 'maquinista'
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                          : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400'
                      }`}
                    >
                      <HardHat className="w-4 h-4" />
                      <span>Operador / Maquinista</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmpRole('supervisor')}
                      className={`min-h-12 rounded-xl border-2 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        empRole === 'supervisor'
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                          : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400'
                      }`}
                    >
                      <Users className="w-4 h-4" />
                      <span>Supervisor / Líder</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#C2D6E2]/45 dark:bg-slate-800/80 border border-[#2E75B6]/30 px-3.5 py-2.5 flex items-center gap-2 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                  <Lock className="w-4 h-4 text-[#2E75B6] shrink-0" />
                  <span>
                    Candado de área: solo personal operativo para <strong>{lockedDept}</strong>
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
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm font-mono font-bold text-[#0E2A47] dark:text-white outline-none"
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
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm text-[#0E2A47] dark:text-white outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                      Turno
                    </label>
                    <select
                      value={empShift}
                      onChange={(e) => setEmpShift(e.target.value as ShiftName)}
                      className="w-full min-h-12 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none"
                    >
                      <option value="Turno Día">Turno Día (7:00 AM - 7:00 PM)</option>
                      <option value="Turno Noche">Turno Noche (7:00 PM - 7:00 AM)</option>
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
                        className="w-full min-h-12 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none"
                      >
                        {(isSuperAdmin ? empRole : 'maquinista') !== 'maquinista' && (
                          <option value="">Todas las áreas de Maquinado</option>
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
                      placeholder="Mínimo 4 caracteres (obligatoria)"
                      className="w-full min-h-12 pl-3.5 pr-12 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmpPassword((prev) => !prev)}
                      aria-label={showEmpPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
                    >
                      {showEmpPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                className="w-full min-h-14 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] disabled:opacity-60 text-white font-black text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <UserPlus className="w-5 h-5" />
                <span>
                  {isSavingEmp
                    ? 'Guardando en Supabase...'
                    : empRole === 'maquinista'
                      ? 'Crear Maquinista'
                      : 'Crear Supervisor / Líder'}
                </span>
              </button>
            </div>
          </form>

          {/* Registered Personnel Directory */}
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="h-1.5 bg-[#2E75B6]" />
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                    Personal Registrado en Planta
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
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
                  className="min-h-10 px-3 rounded-xl bg-[#ECEFF1] hover:bg-[#C2D6E2] dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-[#0E2A47] dark:text-slate-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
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
                <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                  {visibleProfiles.map((emp) => {
                    const isSelf = emp.employeeNumber === currentUser?.employeeNumber;
                    const canManage =
                      !isSelf &&
                      (isSuperAdmin ||
                        (emp.role === 'maquinista' &&
                          (emp.department ?? 'Maquinado') === lockedDept));
                    return (
                      <div
                        key={emp.employeeNumber}
                        className="rounded-xl bg-[#ECEFF1]/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black text-[#2E75B6] dark:text-cyan-400">
                              #{emp.employeeNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                                emp.role === 'super_admin'
                                  ? 'bg-[#F59E0B] text-[#0E2A47]'
                                  : emp.role === 'maquinista'
                                    ? 'bg-[#92C020] text-[#0E2A47]'
                                    : 'bg-[#0E2A47] text-white dark:bg-[#2E75B6]'
                              }`}
                            >
                              {emp.role === 'super_admin'
                                ? 'Admin Principal'
                                : emp.role === 'maquinista'
                                  ? 'Operador'
                                  : 'Supervisor / Líder'}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-extrabold text-[#0E2A47] dark:text-slate-300">
                              {emp.department ?? 'Maquinado'}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {emp.shift}
                            </span>
                          </div>
                          <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white mt-0.5 truncate">
                            {emp.name} {isSelf && '(Sesión actual)'}
                          </p>
                          {emp.area && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">{emp.area}</p>
                          )}
                        </div>

                        {canManage && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(emp);
                                setResetPwdValue('');
                                setShowResetPwd(false);
                                setResetPwdError(null);
                              }}
                              title="Restablecer Contraseña"
                              className="w-10 h-10 rounded-xl bg-[#2E75B6]/12 hover:bg-[#2E75B6] text-[#2E75B6] hover:text-white border border-[#2E75B6]/30 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `¿Eliminar al usuario #${emp.employeeNumber} (${emp.name})?`
                                  )
                                ) {
                                  void deleteEmployeeProfile(emp.employeeNumber);
                                }
                              }}
                              title="Eliminar usuario"
                              className="w-10 h-10 rounded-xl bg-[#E05252]/12 hover:bg-[#E05252] text-[#E05252] hover:text-white border border-[#E05252]/30 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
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

              {resetTarget && (
                <div
                  className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
                  onClick={() => setResetTarget(null)}
                >
                  <div
                    className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-black uppercase tracking-wider text-[#92C020]">
                          #{resetTarget.employeeNumber} · {resetTarget.name}
                        </p>
                        <h3 className="text-base font-extrabold">Restablecer Contraseña</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResetTarget(null)}
                        className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-5 h-5" />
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
                          className="w-full min-h-12 pl-4 pr-12 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPwd((prev) => !prev)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
                        >
                          {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {resetPwdError && (
                        <p className="text-xs font-bold text-[#b52b2b] dark:text-red-300 bg-[#E05252]/15 border border-[#E05252]/40 rounded-lg px-3 py-2">
                          {resetPwdError}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={isResettingPwd}
                        className="w-full min-h-12 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-black text-sm cursor-pointer"
                      >
                        {isResettingPwd ? 'Guardando...' : 'Guardar Nueva Contraseña'}
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MACHINES & PER-MACHINE TPM / 5S CONFIGURATOR (GROB 1, etc.)    */}
      {/* ===================================================================== */}
      {activeTab === 'assets' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
              Escanea el QR de una máquina o agrégala manualmente para definir sus puntos exactos de TPM / 5S.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowAdminQrModal(true)}
                className="min-h-12 px-4 rounded-xl bg-[#92C020] hover:brightness-95 text-[#0E2A47] font-black text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Camera className="w-5 h-5" />
                <span>Escanear QR Máquina</span>
              </button>

              <button
                type="button"
                onClick={() => setShowNewAssetForm((prev) => !prev)}
                className="min-h-12 px-4 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#2E75B6] dark:hover:bg-[#235d94] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                {showNewAssetForm ? <X className="w-5 h-5" /> : <Plus className="w-5 h-5" />}
                <span>{showNewAssetForm ? 'Cancelar' : 'Agregar Máquina Manual'}</span>
              </button>
            </div>
          </div>

          {/* New Machine Form */}
          {showNewAssetForm && (
            <form
              onSubmit={handleCreateAsset}
              className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#2E75B6] shadow-sm p-5 space-y-4"
            >
              <h2 className="text-lg font-extrabold text-[#0E2A47] dark:text-white flex items-center gap-2">
                <QrCode className="w-5 h-5 text-[#2E75B6]" />
                Dar de Alta Máquina (ej. GROB 1)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Código QR Único * (ej. GROB-01)
                  </label>
                  <input
                    type="text"
                    required
                    value={assetCode}
                    onChange={(e) => setAssetCode(e.target.value)}
                    placeholder="GROB-01"
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm font-mono uppercase text-[#0E2A47] dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Nombre de Máquina *
                  </label>
                  <input
                    type="text"
                    required
                    value={assetName}
                    onChange={(e) => setAssetName(e.target.value)}
                    placeholder="GROB 1"
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm text-[#0E2A47] dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Modelo / Descripción
                  </label>
                  <input
                    type="text"
                    value={assetModel}
                    onChange={(e) => setAssetModel(e.target.value)}
                    placeholder="Centro Maquinado 5 Ejes"
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-sm text-[#0E2A47] dark:text-white outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                    Área de Planta
                  </label>
                  <select
                    value={assetArea}
                    onChange={(e) => setAssetArea(e.target.value as PlantArea)}
                    className="w-full min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none"
                  >
                    {PLANT_AREAS.map((area) => (
                      <option key={area} value={area}>
                        {area}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {assetFormError && (
                <p className="text-xs font-bold text-[#b52b2b] dark:text-red-300 bg-[#E05252]/15 border border-[#E05252]/40 rounded-lg px-3 py-2">
                  {assetFormError}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingAsset}
                  className="min-h-12 px-6 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] disabled:opacity-60 text-white font-extrabold text-sm flex items-center gap-2 cursor-pointer"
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
            <div className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#92C020] shadow-md overflow-hidden">
              <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider text-[#92C020]">
                    Configuración de Puntos a Revisar por Máquina
                  </p>
                  <h2 className="text-lg font-extrabold">
                    {configuringAsset.code} — {configuringAsset.name} ({configuringAsset.area})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setConfiguringAsset(null)}
                  className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-5">
                {/* Fast Step Adder (e.g. Aceite del spindle, Papel de la rebaba, Carritos de la rebaba) */}
                <form
                  onSubmit={handleAddQuickMachineStep}
                  className="rounded-xl bg-[#C2D6E2]/45 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 p-4 space-y-3"
                >
                  <p className="text-xs font-black uppercase tracking-wider text-[#0E2A47] dark:text-cyan-300">
                    Agregar Punto a Revisar en {configuringAsset.name}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                    <input
                      type="text"
                      value={quickStepTitle}
                      onChange={(e) => setQuickStepTitle(e.target.value)}
                      placeholder="Ej. Aceite del spindle, Papel de la rebaba, Carritos de la rebaba..."
                      className="md:col-span-5 min-h-12 px-3.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
                    />
                    <select
                      value={quickStepCategory}
                      onChange={(e) => setQuickStepCategory(e.target.value as ChecklistCategory)}
                      className="md:col-span-2 min-h-12 px-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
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
                      className="md:col-span-3 min-h-12 px-3.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
                    />
                    <button
                      type="submit"
                      className="md:col-span-2 min-h-12 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Agregar</span>
                    </button>
                  </div>
                </form>

                {/* Configured Steps List */}
                {machineItemsDraft.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-6">
                    Agrega arriba los pasos que el maquinista deberá revisar en {configuringAsset.name}.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {machineItemsDraft.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-xl bg-[#ECEFF1]/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#0E2A47] text-white text-xs font-black">
                              Paso {idx + 1}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-[#92C020] text-[#0E2A47] text-[11px] font-black">
                              {item.categoryTag}
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveMachineDraftItem(idx, -1)}
                              className="w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === machineItemsDraft.length - 1}
                              onClick={() => moveMachineDraftItem(idx, 1)}
                              className="w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeMachineDraftItem(item.id)}
                              className="w-9 h-9 rounded-lg bg-[#E05252]/15 hover:bg-[#E05252] text-[#E05252] hover:text-white flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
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
                            className="min-h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                          />
                          <input
                            type="text"
                            value={item.acceptanceCriteria}
                            onChange={(e) =>
                              updateMachineDraftItem(item.id, {
                                acceptanceCriteria: e.target.value,
                              })
                            }
                            className="min-h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-600 dark:text-slate-300 outline-none"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setConfiguringAsset(null)}
                    className="min-h-12 px-5 rounded-xl bg-[#ECEFF1] dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 font-bold text-sm cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={machineItemsDraft.length === 0 || isSavingMachineSteps}
                    onClick={() => void handleSaveMachineSteps()}
                    className="min-h-12 px-6 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] disabled:opacity-50 text-white font-black text-sm flex items-center gap-2 cursor-pointer"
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assets.map((asset) => {
              const machineTpl =
                templates.find((t) => t.id === asset.defaultTemplateId) ??
                templates.find(
                  (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(asset.area)
                );
              return (
                <div
                  key={asset.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                >
                  <div
                    className={`h-1.5 ${
                      asset.status === 'Operativa'
                        ? 'bg-[#92C020]'
                        : asset.status === 'Advertencia'
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#E05252]'
                    }`}
                  />
                  <div className="p-4 sm:p-5 space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                            {asset.code}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {asset.area}
                          </span>
                        </div>
                        <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white mt-0.5">
                          {asset.name}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {asset.model}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrModalAsset(asset)}
                          title="Imprimir Etiqueta QR"
                          className="min-h-10 px-3 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-4 h-4" />
                          <span>QR</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Eliminar la máquina ${asset.code} (${asset.name}) y sus puntos TPM configurados?`
                              )
                            ) {
                              if (configuringAsset?.id === asset.id) {
                                setConfiguringAsset(null);
                              }
                              void deleteAsset(asset.id);
                            }
                          }}
                          title="Eliminar máquina"
                          className="w-10 h-10 rounded-xl bg-[#E05252]/12 hover:bg-[#E05252] text-[#E05252] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Preview of configured TPM / 5S points */}
                    {machineTpl && (
                      <div className="rounded-lg bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-[#2E75B6] dark:text-cyan-400">
                          Puntos TPM / 5S asignados ({machineTpl.items.length}):
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {machineTpl.items.slice(0, 4).map((pt) => (
                            <span
                              key={pt.id}
                              className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-bold text-[#0E2A47] dark:text-slate-300"
                            >
                              {pt.order}. {pt.title}
                            </span>
                          ))}
                          {machineTpl.items.length > 4 && (
                            <span className="px-2 py-0.5 text-[11px] font-bold text-slate-500">
                              +{machineTpl.items.length - 4} más
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => openMachineStepEditor(asset)}
                        className="min-h-11 flex-1 px-3.5 rounded-xl bg-[#92C020] hover:brightness-95 text-[#0E2A47] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ListChecks className="w-4 h-4" />
                        <span>Configurar Puntos TPM / 5S</span>
                      </button>

                      <select
                        value={asset.status}
                        onChange={(e) =>
                          void updateAssetStatus(asset.id, e.target.value as AssetStatus)
                        }
                        aria-label={`Estatus de ${asset.code}`}
                        className="min-h-11 px-2.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200 outline-none cursor-pointer"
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
                        className="min-h-11 px-3 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:text-slate-200 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Probar</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: GENERAL TEMPLATES                                              */}
      {/* ===================================================================== */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
              Administra plantillas generales o edita las plantillas específicas por máquina.
            </p>
            {!editingTemplate && (
              <button
                type="button"
                onClick={startNewTemplate}
                className="min-h-12 px-5 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#2E75B6] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>Nueva Plantilla General</span>
              </button>
            )}
          </div>

          {editingTemplate ? (
            <div className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#2E75B6] shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold text-[#0E2A47] dark:text-white">
                  Editar Plantilla
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  className="min-h-10 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-800 text-xs font-extrabold cursor-pointer"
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
                  className="sm:col-span-2 min-h-12 px-3.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
                />
                <select
                  value={editingTemplate.category}
                  onChange={(e) =>
                    setEditingTemplate({
                      ...editingTemplate,
                      category: e.target.value as ChecklistCategory,
                    })
                  }
                  className="min-h-12 px-3 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none"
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
                    className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-[#2E75B6] w-6">{idx + 1}.</span>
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
                        className="flex-1 min-h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white"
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
                        className="w-9 h-9 rounded-lg bg-[#E05252]/15 hover:bg-[#E05252] text-[#E05252] hover:text-white disabled:opacity-35 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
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
                      className="w-full min-h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setEditingTemplate({
                      ...editingTemplate,
                      items: [
                        ...editingTemplate.items,
                        {
                          id: `item-${Date.now()}`,
                          order: editingTemplate.items.length + 1,
                          title: 'Nuevo punto de revisión',
                          question: '¿Cumple con el estándar?',
                          acceptanceCriteria: 'Dentro de especificación.',
                          categoryTag: editingTemplate.category,
                        },
                      ],
                    })
                  }
                  className="min-h-11 px-4 rounded-xl bg-[#B0CAD8] text-[#0E2A47] text-xs font-extrabold cursor-pointer"
                >
                  + Agregar Punto
                </button>
                <button
                  type="button"
                  disabled={!editingTemplate.name.trim() || editingTemplate.items.length === 0}
                  onClick={async () => {
                    if (!editingTemplate.name.trim() || editingTemplate.items.length === 0) return;
                    await saveTemplate(editingTemplate);
                    setGlobalNotice(`Plantilla "${editingTemplate.name}" actualizada.`);
                    setEditingTemplate(null);
                  }}
                  className="min-h-11 px-5 rounded-xl bg-[#74B85B] disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  Guardar Cambios
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#C2D6E2] dark:bg-slate-800 text-[#0E2A47] dark:text-cyan-300 text-xs font-extrabold">
                        {tpl.category}
                      </span>
                      <span className="text-xs text-slate-500">
                        {tpl.items.length} puntos · {tpl.frequency}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-[#0E2A47] dark:text-white mt-1">
                      {tpl.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingTemplate(JSON.parse(JSON.stringify(tpl)) as AuditTemplate)
                      }
                      className="min-h-10 px-4 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:text-cyan-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span>Editar</span>
                    </button>
                    {templates.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`¿Eliminar la plantilla "${tpl.name}"?`)) {
                            void deleteTemplate(tpl.id);
                          }
                        }}
                        className="w-10 h-10 rounded-xl bg-[#E05252]/12 hover:bg-[#E05252] text-[#E05252] hover:text-white flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin QR Scanner Modal (Scan QR -> Configure Machine TPM/5S directly) */}
      {showAdminQrModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowAdminQrModal(false)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0E2A47] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold">Escanear QR para Configurar TPM</h3>
                <p className="text-[11px] text-[#C2D6E2]">
                  Apunta al código QR de la máquina (ej. GROB-01)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminQrModal(false)}
                className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div
                id={ADMIN_QR_READER_ID}
                className="w-full min-h-64 rounded-xl bg-slate-950 overflow-hidden"
              />
              {adminQrError && (
                <p className="text-xs font-bold text-[#b52b2b] bg-[#E05252]/10 border border-[#E05252]/30 rounded-lg p-3">
                  {adminQrError}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <QrLabelModal asset={qrModalAsset} onClose={() => setQrModalAsset(null)} />
    </div>
  );
};

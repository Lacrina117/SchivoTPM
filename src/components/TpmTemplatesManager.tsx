import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Cpu,
  Edit3,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Lock,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import { compressImageFile } from '../utils/imageCompressor';
import {
  DEPARTMENTS,
  PLANT_AREAS,
  formatTemplateRevision,
  resolveAssetTemplateId,
  type ChecklistCategory,
  type Department,
  type SupervisionDepartmentFilter,
  type TpmTemplate,
  type TpmTemplateItem,
} from '../types/database';
import { BatchAssignTemplateModal } from './BatchAssignTemplateModal';
import { ChangeReasonModal } from './ChangeReasonModal';
import { ReferenceImageModal } from './ReferenceImageModal';

const CATEGORIES: ChecklistCategory[] = ['TPM', '5S', 'LPA', 'Seguridad'];
const FREQUENCIES = ['Cada Turno', 'Diario', 'Semanal', 'Cambio de Producto'];

interface TpmTemplatesManagerProps {
  /** Optional external department filter (e.g. from /supervision for super_admin) */
  departmentFilter?: SupervisionDepartmentFilter;
  /** Optional callback to surface success/error notices in the host page */
  onNotice?: (message: string) => void;
  /** Optional template ID to immediately open in edit mode (e.g. from a Machine card) */
  initialEditTemplateId?: string | null;
  onClearInitialEdit?: () => void;
}

interface ReferenceImagePickerProps {
  item: TpmTemplateItem;
  onChange: (imageUrl: string | undefined) => void;
  onPreview: (item: TpmTemplateItem) => void;
}

const ReferenceImagePicker: React.FC<ReferenceImagePickerProps> = ({
  item,
  onChange,
  onPreview,
}) => {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [compressionMeta, setCompressionMeta] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!item.referenceImageUrl) {
      setCompressionMeta(null);
      setErrorMsg(null);
    }
  }, [item.referenceImageUrl]);

  const handleSelectedFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsCompressing(true);
    setErrorMsg(null);
    try {
      // Compresión obligatoria a través de imageCompressor.ts (<150 KB JPEG, máx 800px)
      const compressed = await compressImageFile(file, 800, 0.7);
      onChange(compressed.dataUrl);
      setCompressionMeta(
        `${compressed.width}×${compressed.height}px · ${compressed.sizeKB} KB JPEG (antes ${compressed.originalSizeKB} KB)`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo procesar la imagen seleccionada. Usa únicamente JPG, PNG o WebP.'
      );
    } finally {
      setIsCompressing(false);
    }
  };

  return (
    <div className="rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-700/80 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
          <ImageIcon className="w-3.5 h-3.5 text-[#0E2A47] dark:text-sky-400" />
          Imagen de Referencia de Casilla (Opcional)
        </span>
        {compressionMeta && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3 h-3" />
            {compressionMeta}
          </span>
        )}
      </div>

      {/* Hidden inputs: Gallery (no capture) & Direct Camera (capture="environment") */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleSelectedFile}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        onChange={handleSelectedFile}
        className="hidden"
      />

      {isCompressing && (
        <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#0E2A47] dark:text-sky-400" />
          <span>Comprimiendo imagen de referencia (&lt;150 KB JPEG)...</span>
        </div>
      )}

      {errorMsg && (
        <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {item.referenceImageUrl ? (
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
          <button
            type="button"
            onClick={() => onPreview(item)}
            title="Ver imagen de referencia en pantalla completa"
            className="group relative w-full sm:w-36 h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-900 shrink-0 cursor-pointer"
          >
            <img
              src={item.referenceImageUrl}
              alt={`Referencia para ${item.title || 'punto TPM'}`}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
            />
            <span className="absolute inset-0 bg-slate-950/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <span className="px-2 py-1 rounded-md bg-slate-950/80 text-white text-[11px] font-semibold inline-flex items-center gap-1">
                <Eye className="w-3.5 h-3.5" />
                Ampliar
              </span>
            </span>
          </button>

          <div className="flex-1 w-full space-y-2">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              El operador verá esta miniatura junto a la pregunta y podrá abrirla en pantalla grande.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={isCompressing}
                onClick={() => galleryInputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Cambiar (Galería)</span>
              </button>
              <button
                type="button"
                disabled={isCompressing}
                onClick={() => cameraInputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Tomar Foto</span>
              </button>
              <button
                type="button"
                onClick={() => onChange(undefined)}
                className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isCompressing}
            onClick={() => galleryInputRef.current?.click()}
            className="h-9 px-3 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#0E2A47] dark:text-sky-400" />
            <span>Subir desde Galería</span>
          </button>

          <button
            type="button"
            disabled={isCompressing}
            onClick={() => cameraInputRef.current?.click()}
            className="h-9 px-3 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Tomar Foto con Cámara</span>
          </button>

          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            Compresión automática JPEG ≤800px (&lt;150 KB)
          </span>
        </div>
      )}
    </div>
  );
};

export const TpmTemplatesManager: React.FC<TpmTemplatesManagerProps> = ({
  departmentFilter,
  onNotice,
  initialEditTemplateId,
  onClearInitialEdit,
}) => {
  const { user, isSuperAdmin, activeDepartment } = useAuth();
  const {
    tpmTemplates,
    assets: allAssets,
    saveTpmTemplate,
    duplicateTpmTemplate,
    deleteTpmTemplate,
  } = useGemba();

  const lockedDept: Department = user?.department ?? 'Maquinado';
  const [localDeptFilter, setLocalDeptFilter] = useState<SupervisionDepartmentFilter>(
    isSuperAdmin ? 'Toda la Planta' : lockedDept
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [showLegacyDedicated, setShowLegacyDedicated] = useState(false);

  const [editingTemplate, setEditingTemplate] = useState<TpmTemplate | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<string | null>(null);

  // Batch assignment modal state
  const [assignModalTemplate, setAssignModalTemplate] = useState<TpmTemplate | null>(null);

  // Lightbox preview modal state
  const [previewItem, setPreviewItem] = useState<TpmTemplateItem | null>(null);

  // ISO 9001 / 13485 mandatory ChangeReasonModal states
  const [confirmSaveModalOpen, setConfirmSaveModalOpen] = useState(false);
  const [pendingDeleteTemplate, setPendingDeleteTemplate] = useState<TpmTemplate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const isEditingExistingTemplate = useMemo(
    () => Boolean(editingTemplate && tpmTemplates.some((t) => t.id === editingTemplate.id)),
    [editingTemplate, tpmTemplates]
  );

  const effectiveDeptFilter: SupervisionDepartmentFilter = !isSuperAdmin
    ? lockedDept
    : departmentFilter ?? localDeptFilter;

  const notify = (msg: string) => {
    setLocalBanner(msg);
    onNotice?.(msg);
  };

  // Open a specific template if requested by parent (e.g. clicking "Editar plantilla" on a Machine card)
  useEffect(() => {
    if (!initialEditTemplateId) return;
    const found = tpmTemplates.find((t) => t.id === initialEditTemplateId);
    if (found) {
      setEditingTemplate(JSON.parse(JSON.stringify(found)) as TpmTemplate);
      setEditorError(null);
    }
    onClearInitialEdit?.();
  }, [initialEditTemplateId, tpmTemplates, onClearInitialEdit]);

  const scopedAssets = useMemo(() => {
    if (isSuperAdmin) return allAssets;
    return allAssets.filter((a) => (a.department ?? 'Maquinado') === lockedDept);
  }, [allAssets, isSuperAdmin, lockedDept]);

  // Group assets by their assigned template_id
  const linkedAssetsByTemplate = useMemo(() => {
    const map = new Map<string, typeof allAssets>();
    for (const asset of scopedAssets) {
      const tid = resolveAssetTemplateId(asset);
      if (!tid) continue;
      const list = map.get(tid) ?? [];
      list.push(asset);
      map.set(tid, list);
    }
    return map;
  }, [scopedAssets]);

  const deptScopedTemplates = useMemo(() => {
    return tpmTemplates.filter((tpl) => {
      if (!isSuperAdmin) {
        return (tpl.department ?? 'Maquinado') === lockedDept;
      }
      if (effectiveDeptFilter === 'Toda la Planta') return true;
      return (tpl.department ?? 'Maquinado') === effectiveDeptFilter;
    });
  }, [tpmTemplates, isSuperAdmin, lockedDept, effectiveDeptFilter]);

  const reusableTemplates = useMemo(
    () => deptScopedTemplates.filter((t) => !t.id.startsWith('machine-tpl-')),
    [deptScopedTemplates]
  );

  const legacyDedicatedTemplates = useMemo(
    () => deptScopedTemplates.filter((t) => t.id.startsWith('machine-tpl-')),
    [deptScopedTemplates]
  );

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = showLegacyDedicated ? deptScopedTemplates : reusableTemplates;
    if (!q) return list;
    return list.filter(
      (tpl) =>
        tpl.name.toLowerCase().includes(q) ||
        (tpl.documentCode ?? '').toLowerCase().includes(q) ||
        (tpl.description ?? '').toLowerCase().includes(q) ||
        tpl.department.toLowerCase().includes(q) ||
        tpl.items.some(
          (it) =>
            it.title.toLowerCase().includes(q) ||
            it.description.toLowerCase().includes(q)
        )
    );
  }, [deptScopedTemplates, reusableTemplates, showLegacyDedicated, searchQuery]);

  const startCreateTemplate = () => {
    setEditorError(null);
    setLocalBanner(null);
    const defaultDept: Department = !isSuperAdmin
      ? lockedDept
      : effectiveDeptFilter !== 'Toda la Planta'
        ? effectiveDeptFilter
        : activeDepartment;
    const newTplId = `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const nextCodeNum = String(reusableTemplates.length + 1).padStart(2, '0');
    setEditingTemplate({
      id: newTplId,
      name: '',
      description: '',
      department: defaultDept,
      category: 'TPM',
      documentCode: `FOR-TPM-${nextCodeNum}`,
      version: 1,
      isActive: true,
      estimatedMinutes: 5,
      frequency: 'Cada Turno',
      applicableAreas: defaultDept === 'Maquinado' ? [...PLANT_AREAS] : [],
      items: [
        {
          id: `${newTplId}-item-1`,
          templateId: newTplId,
          orderIndex: 1,
          title: '',
          description: '',
          categoryTag: 'TPM',
          criticalSafety: false,
        },
      ],
    });
  };

  const addDraftItem = () => {
    if (!editingTemplate) return;
    const nextOrder = editingTemplate.items.length + 1;
    const newItem: TpmTemplateItem = {
      id: `${editingTemplate.id}-item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      templateId: editingTemplate.id,
      orderIndex: nextOrder,
      title: '',
      description: '',
      categoryTag: editingTemplate.category || 'TPM',
      criticalSafety: false,
    };
    setEditingTemplate({
      ...editingTemplate,
      items: [...editingTemplate.items, newItem],
    });
  };

  const updateDraftItem = (itemId: string, patch: Partial<TpmTemplateItem>) => {
    setEditingTemplate((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
      };
    });
  };

  const moveDraftItem = (index: number, direction: -1 | 1) => {
    setEditingTemplate((prev) => {
      if (!prev) return prev;
      const target = index + direction;
      if (target < 0 || target >= prev.items.length) return prev;
      const next = [...prev.items];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return {
        ...prev,
        items: next.map((it, idx) => ({ ...it, orderIndex: idx + 1 })),
      };
    });
  };

  const removeDraftItem = (itemId: string) => {
    setEditingTemplate((prev) => {
      if (!prev || prev.items.length <= 1) return prev;
      return {
        ...prev,
        items: prev.items
          .filter((it) => it.id !== itemId)
          .map((it, idx) => ({ ...it, orderIndex: idx + 1 })),
      };
    });
  };

  const executeSaveTemplate = async (changeReason?: string) => {
    if (!editingTemplate || isSaving) return;
    setIsSaving(true);
    try {
      const res = await saveTpmTemplate(editingTemplate, changeReason);
      if (!res.ok) {
        setEditorError(res.error ?? 'No se pudo guardar la plantilla.');
        return;
      }
      const savedRev = formatTemplateRevision(res.template?.version ?? editingTemplate.version ?? 1);
      const savedCode = res.template?.documentCode ?? editingTemplate.documentCode ?? 'FOR-TPM-01';
      const linkedCount = linkedAssetsByTemplate.get(editingTemplate.id)?.length ?? 0;
      const msg =
        linkedCount > 0
          ? `Plantilla "${editingTemplate.name.trim()}" (${savedCode} · ${savedRev}) guardada. Las ${linkedCount} máquina(s) vinculadas ya reflejan los cambios automáticamente.`
          : `Plantilla "${editingTemplate.name.trim()}" (${savedCode} · ${savedRev}) guardada correctamente.`;
      setConfirmSaveModalOpen(false);
      setEditingTemplate(null);
      notify(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate || isSaving) return;
    setEditorError(null);

    if (!editingTemplate.name.trim()) {
      setEditorError('Escribe un nombre para la plantilla (ej. "Plantilla Grob 350").');
      return;
    }
    if (editingTemplate.items.length === 0) {
      setEditorError('Agrega al menos un punto de revisión.');
      return;
    }
    const emptyIdx = editingTemplate.items.findIndex((it) => !it.title.trim());
    if (emptyIdx !== -1) {
      setEditorError(`El punto #${emptyIdx + 1} requiere un título o pregunta antes de guardar.`);
      return;
    }

    // ISO 9001 / 13485: Editing an existing template increments version and requires a mandatory change reason
    if (isEditingExistingTemplate) {
      setConfirmSaveModalOpen(true);
      return;
    }

    await executeSaveTemplate('Creación inicial de plantilla TPM (Rev. 01)');
  };

  const handleDuplicate = async (tpl: TpmTemplate) => {
    if (duplicatingId) return;
    setDuplicatingId(tpl.id);
    try {
      const res = await duplicateTpmTemplate(tpl.id);
      if (!res.ok || !res.template) {
        notify(res.error ?? 'No se pudo duplicar la plantilla.');
        return;
      }
      notify(`Plantilla duplicada como "${res.template.name}". Puedes editarla o asignarla a máquinas.`);
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDelete = (tpl: TpmTemplate) => {
    setPendingDeleteTemplate(tpl);
  };

  const executeSoftDeleteTemplate = async (reason: string) => {
    if (!pendingDeleteTemplate || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await deleteTpmTemplate(pendingDeleteTemplate.id, reason);
      if (!res.ok) {
        notify(res.error ?? 'No se pudo desactivar la plantilla.');
      } else {
        notify(
          `Plantilla "${pendingDeleteTemplate.name}" desactivada (Soft Delete) y registrada en Bitácora de Auditoría.`
        );
      }
      setPendingDeleteTemplate(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Feedback banner when hosted standalone */}
      {localBanner && !onNotice && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {localBanner}
          </span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* CREATE / EDIT TEMPLATE WORKSPACE                                      */}
      {/* ===================================================================== */}
      {editingTemplate ? (
        <form
          onSubmit={handleSaveTemplate}
          className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden"
        >
          {/* Corporate Header Bar */}
          <div className="px-5 py-4 bg-[#091626] text-white flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#92C020] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Gestor de Plantillas TPM Reutilizables
              </p>
              <h2 className="text-base sm:text-lg font-bold tracking-tight mt-0.5 truncate">
                {editingTemplate.name.trim() || 'Nueva Plantilla TPM'}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {(linkedAssetsByTemplate.get(editingTemplate.id)?.length ?? 0) > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-[#92C020]/15 border border-[#92C020]/40 text-[#92C020] text-xs font-semibold">
                  Actualiza {linkedAssetsByTemplate.get(editingTemplate.id)?.length} máquina(s) en vivo
                </span>
              )}
              <button
                type="button"
                onClick={() => setEditingTemplate(null)}
                aria-label="Cerrar editor de plantilla"
                className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
                <span>Volver</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-6">
            {/* Metadata Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5">
              <div className="sm:col-span-2 lg:col-span-5 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Nombre de la Plantilla *
                </label>
                <input
                  type="text"
                  required
                  value={editingTemplate.name}
                  onChange={(e) =>
                    setEditingTemplate({ ...editingTemplate, name: e.target.value })
                  }
                  placeholder="Ej. Plantilla Grob 350, Plantilla Nakamura-Tome, Plantilla Haas 3 Ejes"
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-medium text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div className="lg:col-span-3 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Departamento *
                </label>
                {isSuperAdmin ? (
                  <select
                    value={editingTemplate.department}
                    onChange={(e) =>
                      setEditingTemplate({
                        ...editingTemplate,
                        department: e.target.value as Department,
                      })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                  >
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    <span>{lockedDept}</span>
                  </div>
                )}
              </div>

              <div className="lg:col-span-2 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Categoría
                </label>
                <select
                  value={editingTemplate.category}
                  onChange={(e) =>
                    setEditingTemplate({
                      ...editingTemplate,
                      category: e.target.value as ChecklistCategory,
                    })
                  }
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Frecuencia
                </label>
                <select
                  value={editingTemplate.frequency}
                  onChange={(e) =>
                    setEditingTemplate({ ...editingTemplate, frequency: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
                >
                  {FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {freq}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 lg:col-span-4 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Código de Documento (Control ISO) *
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    value={editingTemplate.documentCode ?? 'FOR-TPM-01'}
                    onChange={(e) =>
                      setEditingTemplate({
                        ...editingTemplate,
                        documentCode: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="Ej. FOR-TPM-01"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] font-mono text-sm font-bold uppercase text-slate-900 dark:text-white outline-none"
                  />
                  <span className="h-10 px-3 rounded-lg bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 border border-[#0E2A47]/20 dark:border-[#2E75B6]/40 text-[#0E2A47] dark:text-sky-300 font-mono text-xs font-extrabold inline-flex items-center whitespace-nowrap">
                    {isEditingExistingTemplate
                      ? `${formatTemplateRevision(editingTemplate.version)} → ${formatTemplateRevision((editingTemplate.version ?? 1) + 1)}`
                      : formatTemplateRevision(editingTemplate.version ?? 1)}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-8 space-y-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Descripción corta de la plantilla (Opcional)
                </label>
                <input
                  type="text"
                  value={editingTemplate.description ?? ''}
                  onChange={(e) =>
                    setEditingTemplate({ ...editingTemplate, description: e.target.value })
                  }
                  placeholder="Ej. Checklist estándar de arranque de turno para centros de maquinado GROB 350 (5 ejes)."
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            {/* Checklist Items / Casillas Section */}
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Puntos / Casillas del Checklist ({editingTemplate.items.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ordena cada punto y adjunta una imagen de referencia visual opcional para guiar al maquinista.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addDraftItem}
                  className="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar Punto</span>
                </button>
              </div>

              <div className="space-y-3">
                {editingTemplate.items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200/90 dark:border-slate-800 p-4 space-y-3"
                  >
                    {/* Item Top Controls: Order badge, Category, Critical toggle, Reorder & Delete */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono px-2.5 py-1 rounded-md bg-[#0E2A47] dark:bg-[#2E75B6] text-white text-xs font-bold">
                          Punto {idx + 1}
                        </span>
                        <select
                          value={item.categoryTag || 'TPM'}
                          onChange={(e) =>
                            updateDraftItem(item.id, { categoryTag: e.target.value })
                          }
                          aria-label={`Categoría del punto ${idx + 1}`}
                          className="h-7 px-2 rounded-md bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
                        >
                          {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            updateDraftItem(item.id, { criticalSafety: !item.criticalSafety })
                          }
                          className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            item.criticalSafety
                              ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
                              : 'bg-white dark:bg-[#0F1928] border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-700'
                          }`}
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>{item.criticalSafety ? 'Crítico de Seguridad' : 'Marcar Seguridad'}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveDraftItem(idx, -1)}
                          title="Subir punto"
                          aria-label="Subir punto"
                          className="w-8 h-8 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === editingTemplate.items.length - 1}
                          onClick={() => moveDraftItem(idx, 1)}
                          title="Bajar punto"
                          aria-label="Bajar punto"
                          className="w-8 h-8 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={editingTemplate.items.length <= 1}
                          onClick={() => removeDraftItem(item.id)}
                          title="Eliminar punto"
                          aria-label="Eliminar punto"
                          className="w-8 h-8 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 disabled:opacity-30 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Title / Question & Short Instruction */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block">
                          Título / Pregunta del punto *
                        </label>
                        <input
                          type="text"
                          required
                          value={item.title}
                          onChange={(e) =>
                            updateDraftItem(item.id, {
                              title: e.target.value,
                              question: `¿Se verificó "${e.target.value}" y cumple con el estándar establecido?`,
                            })
                          }
                          placeholder="Ej. Verificar nivel de aceite hidráulico"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-medium text-slate-900 dark:text-white outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block">
                          Descripción corta / Instrucción de qué revisar
                        </label>
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) =>
                            updateDraftItem(item.id, { description: e.target.value })
                          }
                          placeholder="Ej. Nivel visible entre marcas MÍN y MÁX en la mirilla trasera."
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-700 dark:text-slate-200 outline-none"
                        />
                      </div>
                    </div>

                    {/* Reference Image Upload / Camera with Mandatory Compression */}
                    <ReferenceImagePicker
                      item={item}
                      onChange={(url) => updateDraftItem(item.id, { referenceImageUrl: url })}
                      onPreview={(preview) => setPreviewItem(preview)}
                    />
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={addDraftItem}
                className="w-full h-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0E2A47] dark:hover:border-[#2E75B6] hover:bg-slate-50 dark:hover:bg-slate-900/60 text-slate-600 dark:text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Agregar otro punto / casilla al checklist</span>
              </button>
            </div>

            {editorError && (
              <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3.5 py-2.5">
                {editorError}
              </p>
            )}

            {/* Save Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nota: Los operadores solo adjuntan foto opcional o al reportar un hallazgo (NO CUMPLE).
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Guardando...' : 'Guardar Plantilla TPM'}</span>
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        /* =================================================================== */
        /* TEMPLATE LIST & TOOLBAR VIEW                                        */
        /* =================================================================== */
        <>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
                Plantillas TPM Reutilizables
              </h2>
              <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
                Crea una plantilla con fotos de referencia y asígnala en lote a varias máquinas. Cualquier edición actualiza todas las máquinas vinculadas automáticamente.
              </p>
            </div>

            <button
              type="button"
              onClick={startCreateTemplate}
              className="h-10 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 self-start lg:self-auto"
            >
              <Plus className="w-4 h-4" />
              <span>Nueva Plantilla TPM</span>
            </button>
          </div>

          {/* Search & Department Filter Bar */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="relative w-full xl:max-w-sm shrink-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar plantilla o punto de inspección..."
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-800 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isSuperAdmin && !departmentFilter && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  {(['Toda la Planta', ...DEPARTMENTS] as SupervisionDepartmentFilter[]).map(
                    (dept) => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => setLocalDeptFilter(dept)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          localDeptFilter === dept
                            ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                            : 'bg-white dark:bg-[#0F1928] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {dept}
                      </button>
                    )
                  )}
                </div>
              )}

              {legacyDedicatedTemplates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowLegacyDedicated((prev) => !prev)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                    showLegacyDedicated
                      ? 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900'
                      : 'bg-white dark:bg-[#0F1928] border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {showLegacyDedicated
                    ? `Ocultar individuales (${legacyDedicatedTemplates.length})`
                    : `Ver individuales (${legacyDedicatedTemplates.length})`}
                </button>
              )}
            </div>
          </div>

          {/* Templates Grid */}
          {filteredTemplates.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center space-y-2.5">
              <ClipboardList className="w-8 h-8 text-slate-400 mx-auto stroke-[1.75]" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {reusableTemplates.length === 0
                  ? 'Aún no hay plantillas TPM en este departamento'
                  : 'Ninguna plantilla coincide con tu búsqueda'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Crea una plantilla estándar (ej. &ldquo;Plantilla Grob 350&rdquo; o &ldquo;Plantilla Nakamura-Tome&rdquo;) con fotos de referencia para asignarla a tus máquinas en un solo clic.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={startCreateTemplate}
                  className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Crear Primera Plantilla TPM</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {filteredTemplates.map((tpl) => {
                const linkedAssets = linkedAssetsByTemplate.get(tpl.id) ?? [];
                const refPhotoItems = tpl.items.filter((i) => Boolean(i.referenceImageUrl));
                const isDedicated = tpl.id.startsWith('machine-tpl-');

                return (
                  <article
                    key={tpl.id}
                    className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-[#0E2A47] dark:bg-[#2E75B6] text-white font-mono text-[11px] font-bold tracking-wide">
                            {tpl.documentCode ?? 'FOR-TPM-01'} · {formatTemplateRevision(tpl.version)}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 text-[#0E2A47] dark:text-sky-300 text-[11px] font-bold uppercase tracking-wide">
                            {tpl.department}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold">
                            {tpl.category}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {tpl.items.length} punto(s) · {refPhotoItems.length} foto(s) ref. · {tpl.frequency}
                          </span>
                          {isDedicated && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                              Individual de máquina
                            </span>
                          )}
                        </div>

                        <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                          {tpl.name}
                        </h3>
                        {tpl.description && (
                          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            {tpl.description}
                          </p>
                        )}
                      </div>

                      {/* Primary Action Buttons */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setAssignModalTemplate(tpl)}
                          className="h-9 px-3.5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Asignar Plantilla TPM</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditorError(null);
                            setEditingTemplate(JSON.parse(JSON.stringify(tpl)) as TpmTemplate);
                          }}
                          className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>

                        <button
                          type="button"
                          disabled={duplicatingId === tpl.id}
                          onClick={() => void handleDuplicate(tpl)}
                          title="Duplicar plantilla"
                          className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{duplicatingId === tpl.id ? 'Copiando...' : 'Duplicar'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDelete(tpl)}
                          title="Eliminar plantilla"
                          aria-label={`Eliminar ${tpl.name}`}
                          className="w-9 h-9 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Linked Machines & Reference Thumbnails Row */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                      {/* Linked Machines */}
                      <div className="lg:col-span-6 space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <Cpu className="w-3.5 h-3.5" />
                          Máquinas vinculadas ({linkedAssets.length})
                        </p>
                        {linkedAssets.length === 0 ? (
                          <p className="text-xs text-slate-400 dark:text-slate-500">
                            Sin máquinas asignadas todavía. Usa &ldquo;Asignar Plantilla TPM&rdquo; para vincular equipos en lote.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {linkedAssets.slice(0, 8).map((a) => (
                              <span
                                key={a.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-[11px] font-medium"
                              >
                                <span className="font-mono font-bold">{a.code}</span>
                                <span>{a.name}</span>
                              </span>
                            ))}
                            {linkedAssets.length > 8 && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
                                +{linkedAssets.length - 8} más
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Checklist Points & Reference Photos Preview */}
                      <div className="lg:col-span-6 space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <ImageIcon className="w-3.5 h-3.5" />
                          Casillas e Imágenes de Referencia
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {tpl.items.slice(0, 5).map((pt) => (
                            <button
                              key={pt.id}
                              type="button"
                              disabled={!pt.referenceImageUrl}
                              onClick={() => pt.referenceImageUrl && setPreviewItem(pt)}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium text-left transition-colors ${
                                pt.referenceImageUrl
                                  ? 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-900/70 dark:hover:bg-slate-800 border-slate-200/90 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer'
                                  : 'bg-slate-50/50 dark:bg-slate-900/40 border-slate-200/60 dark:border-slate-800/80 text-slate-500 dark:text-slate-400 cursor-default'
                              }`}
                            >
                              {pt.referenceImageUrl && (
                                <img
                                  src={pt.referenceImageUrl}
                                  alt=""
                                  className="w-5 h-5 rounded object-cover shrink-0 border border-slate-300/80 dark:border-slate-600"
                                />
                              )}
                              <span className="truncate max-w-[190px]">
                                <span className="font-mono text-slate-400 mr-1">
                                  {pt.orderIndex}.
                                </span>
                                {pt.title}
                              </span>
                            </button>
                          ))}
                          {tpl.items.length > 5 && (
                            <span className="px-2 py-1 text-[11px] text-slate-400">
                              +{tpl.items.length - 5} más
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Batch Assignment Modal */}
      <BatchAssignTemplateModal
        isOpen={Boolean(assignModalTemplate)}
        onClose={() => setAssignModalTemplate(null)}
        template={assignModalTemplate}
        templates={tpmTemplates}
        assets={scopedAssets}
        onApplied={(summary) => notify(summary)}
      />

      {/* Reference Image Lightbox Preview */}
      <ReferenceImageModal
        isOpen={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        imageUrl={previewItem?.referenceImageUrl}
        title={previewItem?.title ?? ''}
        instruction={previewItem?.description}
        orderNumber={previewItem?.orderIndex}
        categoryTag={previewItem?.categoryTag}
      />

      {/* ISO 9001 / 13485 Mandatory Change Reason Modal for Editing Existing Template */}
      <ChangeReasonModal
        isOpen={confirmSaveModalOpen && Boolean(editingTemplate)}
        title="Registrar Nueva Revisión de Plantilla TPM"
        subtitle={`Se incrementará automáticamente la revisión de "${editingTemplate?.name ?? ''}". Las auditorías pasadas conservarán su versión original congelada.`}
        badge={
          editingTemplate
            ? `${editingTemplate.documentCode ?? 'FOR-TPM-01'} · ${formatTemplateRevision(editingTemplate.version)} → ${formatTemplateRevision((editingTemplate.version ?? 1) + 1)}`
            : undefined
        }
        confirmLabel="Guardar Nueva Revisión"
        suggestedReasons={[
          'Actualización de criterio de inspección por mejora continua',
          'Corrección de imagen de referencia visual',
          'Acción correctiva derivada de auditoría ISO / hallazgo',
          'Ajuste de puntos críticos de seguridad',
        ]}
        isSubmitting={isSaving}
        onCancel={() => setConfirmSaveModalOpen(false)}
        onConfirm={(reason) => executeSaveTemplate(reason)}
      />

      {/* ISO 9001 / 13485 Mandatory Change Reason Modal for Soft-Deleting Template */}
      <ChangeReasonModal
        isOpen={Boolean(pendingDeleteTemplate)}
        title="Desactivar Plantilla TPM (Soft Delete)"
        subtitle={
          pendingDeleteTemplate
            ? `Se ocultará "${pendingDeleteTemplate.name}" de la operación diaria y se desvinculará de sus máquinas, conservando el historial íntegro para auditoría.`
            : undefined
        }
        badge={
          pendingDeleteTemplate
            ? `${pendingDeleteTemplate.documentCode ?? 'FOR-TPM-01'} · ${formatTemplateRevision(pendingDeleteTemplate.version)}`
            : undefined
        }
        confirmLabel="Desactivar Plantilla"
        variant="danger"
        suggestedReasons={[
          'Plantilla obsoleta reemplazada por nueva versión estándar',
          'Equipo retirado o reubicado de línea de producción',
          'Consolidación de checklists duplicados',
        ]}
        isSubmitting={isDeleting}
        onCancel={() => setPendingDeleteTemplate(null)}
        onConfirm={(reason) => executeSoftDeleteTemplate(reason)}
      />
    </div>
  );
};

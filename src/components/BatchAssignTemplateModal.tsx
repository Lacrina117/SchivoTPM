import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Cpu,
  Layers,
  Link2,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { Asset, PlantArea, TpmTemplate } from '../types/database';
import { resolveAssetTemplateId } from '../types/database';
import { useGemba } from '../context/GembaContext';

interface BatchAssignTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** If provided, modal opens pre-locked to this template; if null, user picks a template from dropdown */
  template: TpmTemplate | null;
  templates: TpmTemplate[];
  assets: Asset[];
  onApplied?: (summary: string) => void;
}

export const BatchAssignTemplateModal: React.FC<BatchAssignTemplateModalProps> = ({
  isOpen,
  onClose,
  template,
  templates,
  assets,
  onApplied,
}) => {
  const { assignTemplateToMachines } = useGemba();

  const reusableTemplates = useMemo(
    () => templates.filter((t) => !t.id.startsWith('machine-tpl-')),
    [templates]
  );

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());
  const [initialLinkedIds, setInitialLinkedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState<'Todas' | PlantArea>('Todas');
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeTemplate = useMemo(
    () =>
      template ??
      reusableTemplates.find((t) => t.id === selectedTemplateId) ??
      templates.find((t) => t.id === selectedTemplateId) ??
      null,
    [template, reusableTemplates, templates, selectedTemplateId]
  );

  // Scope candidate machines to the template's department so cross-department mistakes cannot happen
  const scopedAssets = useMemo(() => {
    if (!activeTemplate) return assets;
    return assets.filter(
      (a) => (a.department ?? 'Maquinado') === activeTemplate.department
    );
  }, [assets, activeTemplate]);

  const availableAreas = useMemo<('Todas' | PlantArea)[]>(() => {
    const uniq = Array.from(new Set(scopedAssets.map((a) => a.area)));
    return ['Todas', ...uniq];
  }, [scopedAssets]);

  // Initialize selection whenever modal opens or selected template changes
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSearchQuery('');
    setAreaFilter('Todas');
    if (template) {
      setSelectedTemplateId(template.id);
    } else if (!selectedTemplateId && reusableTemplates.length > 0) {
      setSelectedTemplateId(reusableTemplates[0].id);
    }
  }, [isOpen, template, reusableTemplates, selectedTemplateId]);

  const scopedAssetsRef = useRef(scopedAssets);
  scopedAssetsRef.current = scopedAssets;

  useEffect(() => {
    if (!isOpen || !activeTemplate) {
      setSelectedAssetIds(new Set());
      setInitialLinkedIds(new Set());
      return;
    }
    const alreadyLinked = new Set(
      scopedAssetsRef.current
        .filter((a) => resolveAssetTemplateId(a) === activeTemplate.id)
        .map((a) => a.id)
    );
    setInitialLinkedIds(alreadyLinked);
    setSelectedAssetIds(new Set(alreadyLinked));
  }, [isOpen, activeTemplate?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedAssets.filter((a) => {
      const okArea = areaFilter === 'Todas' || a.area === areaFilter;
      const okQuery =
        !q ||
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.model.toLowerCase().includes(q) ||
        a.area.toLowerCase().includes(q);
      return okArea && okQuery;
    });
  }, [scopedAssets, searchQuery, areaFilter]);

  if (!isOpen) return null;

  const templateNameMap = new Map(templates.map((t) => [t.id, t.name]));

  const toggleAsset = (assetId: string) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      filteredAssets.forEach((a) => next.add(a.id));
      return next;
    });
  };

  const clearAllVisible = () => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      filteredAssets.forEach((a) => next.delete(a.id));
      return next;
    });
  };

  const newlyAssignedCount = Array.from(selectedAssetIds).filter(
    (id) => !initialLinkedIds.has(id)
  ).length;
  const unlinkedIds = Array.from(initialLinkedIds).filter((id) => !selectedAssetIds.has(id));
  const hasChanges = newlyAssignedCount > 0 || unlinkedIds.length > 0;

  const handleApply = async () => {
    if (!activeTemplate || isApplying) return;
    setErrorMsg(null);
    setIsApplying(true);
    try {
      const assignIds = Array.from(selectedAssetIds);
      const res = await assignTemplateToMachines(activeTemplate.id, assignIds, unlinkedIds);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'No se pudo asignar la plantilla.');
        return;
      }
      const msg =
        unlinkedIds.length > 0
          ? `Plantilla "${activeTemplate.name}" aplicada a ${assignIds.length} máquina(s) y desvinculada de ${unlinkedIds.length}.`
          : `Plantilla "${activeTemplate.name}" asignada a ${assignIds.length} máquina(s) con actualización centralizada.`;
      onApplied?.(msg);
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Asignar Plantilla TPM en Lote"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#92C020] flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5" />
              Vinculación en Lote · Actualización Centralizada
            </p>
            <h2 className="text-base sm:text-lg font-bold tracking-tight mt-0.5 truncate">
              {activeTemplate
                ? `Asignar "${activeTemplate.name}"`
                : 'Asignar Plantilla TPM a Máquinas'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Template Picker if opened from Machines tab without a fixed template */}
          {!template && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Selecciona la Plantilla TPM a aplicar *
              </label>
              {reusableTemplates.length === 0 ? (
                <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3.5 py-2.5">
                  Aún no hay plantillas TPM reutilizables. Crea una primero en la pestaña &ldquo;Plantillas TPM&rdquo;.
                </p>
              ) : (
                <select
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                >
                  {reusableTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.department} · {tpl.items.length} puntos)
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {activeTemplate && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 text-[#0E2A47] dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {activeTemplate.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeTemplate.department} · {activeTemplate.items.length} puntos ·{' '}
                      {activeTemplate.items.filter((i) => Boolean(i.referenceImageUrl)).length} foto(s) de referencia
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                  Cambios futuros sincronizan automático
                </span>
              </div>

              {/* Search + Area Filter + Bulk Controls */}
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar máquina (ej. GROB, Nakamura, código)..."
                      className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#0E2A47] dark:focus:border-[#2E75B6]"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Marcar todas
                    </button>
                    <button
                      type="button"
                      onClick={clearAllVisible}
                      className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Limpiar
                    </button>
                  </div>
                </div>

                {availableAreas.length > 2 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {availableAreas.map((area) => (
                      <button
                        key={area}
                        type="button"
                        onClick={() => setAreaFilter(area)}
                        className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border cursor-pointer transition-colors ${
                          areaFilter === area
                            ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {area}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Machines Checkbox List */}
              {scopedAssets.length === 0 ? (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-1.5">
                  <Cpu className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-white">
                    No hay máquinas registradas en {activeTemplate.department}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Registra primero tus máquinas en Admin → Máquinas &amp; TPM para asignarles esta plantilla.
                  </p>
                </div>
              ) : filteredAssets.length === 0 ? (
                <p className="text-xs sm:text-sm text-slate-500 text-center py-6">
                  Ninguna máquina coincide con el filtro actual.
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredAssets.map((asset) => {
                    const checked = selectedAssetIds.has(asset.id);
                    const currentTplId = resolveAssetTemplateId(asset);
                    const currentTplName = currentTplId
                      ? templateNameMap.get(currentTplId)
                      : undefined;
                    const isAlreadyThis = currentTplId === activeTemplate.id;

                    return (
                      <label
                        key={asset.id}
                        className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border transition-all cursor-pointer select-none ${
                          checked
                            ? 'bg-[#0E2A47]/[0.04] dark:bg-[#2E75B6]/15 border-[#0E2A47] dark:border-[#2E75B6]'
                            : 'bg-white dark:bg-slate-900/50 border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAsset(asset.id)}
                            className="sr-only"
                          />
                          {checked ? (
                            <CheckSquare className="w-5 h-5 text-[#0E2A47] dark:text-[#92C020] shrink-0" />
                          ) : (
                            <Square className="w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-[#0E2A47] dark:text-sky-400">
                                {asset.code}
                              </span>
                              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {asset.name}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {asset.area} · {asset.model}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          {isAlreadyThis ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                              <Check className="w-3 h-3" />
                              Asignada
                            </span>
                          ) : currentTplName ? (
                            <span className="inline-block max-w-[160px] truncate px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                              Actual: {currentTplName}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-medium">
                              Sin plantilla
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {errorMsg && (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3.5 py-2.5">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200/90 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            <strong className="font-mono text-slate-900 dark:text-white">
              {selectedAssetIds.size}
            </strong>{' '}
            máquina(s) seleccionada(s)
            {unlinkedIds.length > 0 && (
              <span className="text-amber-700 dark:text-amber-400 ml-1.5">
                · {unlinkedIds.length} se desvinculará(n)
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!activeTemplate || isApplying || (!hasChanges && selectedAssetIds.size === 0)}
              onClick={() => void handleApply()}
              className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Link2 className="w-4 h-4" />
              <span>
                {isApplying
                  ? 'Aplicando...'
                  : `Aplicar a ${selectedAssetIds.size} Máquina(s)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

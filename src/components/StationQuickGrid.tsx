import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Gauge,
  Package,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import type { Asset, ChecklistCategory, Severity } from '../types';
import { useGemba } from '../context/GembaContext';
import { VoiceInput } from './VoiceInput';
import { PhotoCapture } from './PhotoCapture';

interface StationQuickGridProps {
  asset: Asset;
}

interface MosaicAction {
  key: string;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  mode: 'checklist' | 'andon';
  templateCategory?: ChecklistCategory;
  preferredTemplateId?: string;
  defaultSeverity?: Severity;
}

const MOSAIC_ITEMS: MosaicAction[] = [
  {
    key: 'tpm',
    label: 'TPM Autónomo',
    subtitle: 'Checklist diario / arranque',
    icon: ClipboardCheck,
    mode: 'checklist',
    preferredTemplateId: 'tpm-cnc-diario',
    templateCategory: 'TPM',
  },
  {
    key: 'calidad',
    label: 'Calidad',
    subtitle: 'Auditoría LPA / Metrología',
    icon: Award,
    mode: 'checklist',
    preferredTemplateId: 'lpa-seguridad',
    templateCategory: 'LPA',
  },
  {
    key: 'mantenimiento',
    label: 'Mantenimiento',
    subtitle: 'Reportar falla / paro',
    icon: Wrench,
    mode: 'andon',
    templateCategory: 'TPM',
    defaultSeverity: 'Critica',
  },
  {
    key: 'material',
    label: 'Material',
    subtitle: 'Faltante / suministro',
    icon: Package,
    mode: 'andon',
    templateCategory: '5S',
    defaultSeverity: 'Media',
  },
  {
    key: 'seguridad',
    label: 'Seguridad',
    subtitle: 'Condición insegura / EPP',
    icon: ShieldAlert,
    mode: 'andon',
    templateCategory: 'Seguridad',
    defaultSeverity: 'Critica',
  },
  {
    key: 'eficiencia',
    label: 'Eficiencia / Otros',
    subtitle: 'Auditoría 5S / Mejora',
    icon: Gauge,
    mode: 'checklist',
    preferredTemplateId: '5s-celda-cnc',
    templateCategory: '5S',
  },
];

export const StationQuickGrid: React.FC<StationQuickGridProps> = ({ asset }) => {
  const navigate = useNavigate();
  const { templates, createQuickTicket } = useGemba();

  const [andonAction, setAndonAction] = useState<MosaicAction | null>(null);
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<Severity>('Media');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const handleTileClick = (item: MosaicAction) => {
    setSuccessBanner(null);
    if (item.mode === 'checklist') {
      const ownMachineTemplate = asset.defaultTemplateId
        ? templates.find((t) => t.id === asset.defaultTemplateId)
        : undefined;
      const generalTemplates = templates.filter((t) => !t.id.startsWith('machine-tpl-'));

      const targetTemplate =
        item.key === 'tpm'
          ? ownMachineTemplate ??
            generalTemplates.find((t) => t.id === item.preferredTemplateId) ??
            generalTemplates.find((t) => t.category === item.templateCategory)
          : generalTemplates.find((t) => t.id === item.preferredTemplateId) ??
            generalTemplates.find((t) => t.category === item.templateCategory) ??
            ownMachineTemplate;

      if (targetTemplate) {
        navigate(`/audit/${asset.id}/${targetTemplate.id}`);
      } else {
        navigate(`/audit/${asset.id}`);
      }
      return;
    }

    setAndonAction(item);
    setSeverity(item.defaultSeverity ?? 'Media');
    setDescription('');
    setPhotoDataUrl(undefined);
    setErrorMsg(null);
  };

  const handleSubmitAndon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!andonAction) return;
    if (description.trim().length < 5) {
      setErrorMsg('Describe o dicta brevemente la alerta (mínimo 5 caracteres).');
      return;
    }

    setIsSending(true);
    setErrorMsg(null);
    try {
      const created = await createQuickTicket({
        assetId: asset.id,
        category: andonAction.templateCategory ?? 'TPM',
        itemTitle: `Reporte Rápido iGo&Tell: ${andonAction.label}`,
        description,
        severity,
        photoDataUrl,
      });

      if (created) {
        setSuccessBanner(
          `Alerta ${created.id} (${andonAction.label}) enviada para ${asset.code} y guardada en Tarjetas Rojas.`
        );
      }
      setAndonAction(null);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Sub-header with Scanned Machine / Station Name */}
      <div className="px-4 sm:px-5 py-3.5 bg-[#C2D6E2] dark:bg-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0E2A47]/75 dark:text-slate-400">
            Estación / Reporte Rápido (iGo&amp;Tell)
          </p>
          <h3 className="text-base sm:text-lg font-black text-[#0E2A47] dark:text-white leading-tight">
            {asset.code} — {asset.name}
          </h3>
        </div>
        <span className="px-3 py-1 rounded-full bg-white/80 dark:bg-slate-900 text-[#0E2A47] dark:text-slate-200 text-xs font-extrabold">
          {asset.area}
        </span>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {successBanner && (
          <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B] px-4 py-3 text-xs sm:text-sm font-bold text-[#2b6318] dark:text-[#9ee086] flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-[#74B85B] shrink-0" />
              {successBanner}
            </span>
            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="underline font-extrabold shrink-0 cursor-pointer"
            >
              Ver Ticket
            </button>
          </div>
        )}

        {/* Symmetric 2x3 Giant Tactile Mosaic Grid */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {MOSAIC_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleTileClick(item)}
                className="min-h-[118px] sm:min-h-[132px] p-4 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] active:scale-[0.98] text-[#0E2A47] dark:bg-slate-800 dark:border dark:border-slate-700 dark:hover:bg-slate-700 dark:text-white shadow-sm transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
              >
                <div className="w-12 h-12 rounded-2xl bg-white/60 dark:bg-slate-900/70 flex items-center justify-center shadow-xs">
                  <Icon className="w-7 h-7 stroke-[2.2]" />
                </div>
                <div>
                  <p className="text-sm sm:text-base font-extrabold leading-tight">
                    {item.label}
                  </p>
                  <p className="text-[11px] font-semibold opacity-75 mt-0.5 hidden sm:block">
                    {item.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Instant Andon / Red-Tag Report Modal for Mantenimiento / Material / Seguridad */}
      {andonAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setAndonAction(null)}
        >
          <div
            className="max-w-lg w-full my-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#92C020]">
                  Reporte Rápido Andon · {asset.code}
                </p>
                <h4 className="text-base font-extrabold">
                  {andonAction.label} — {asset.name}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setAndonAction(null)}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitAndon} className="p-5 space-y-4">
              <VoiceInput
                value={description}
                onChange={setDescription}
                placeholder={`Dicta o describe la incidencia de ${andonAction.label.toLowerCase()}...`}
              />

              <div className="space-y-2">
                <span className="text-sm font-bold text-[#0E2A47] dark:text-slate-200 block">
                  Prioridad de Atención
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 'Leve', label: 'Leve', active: 'bg-[#4F7CAC] text-white border-[#4F7CAC]' },
                      { value: 'Media', label: 'Media', active: 'bg-[#F59E0B] text-[#0E2A47] border-[#F59E0B]' },
                      { value: 'Critica', label: 'Crítica (Paro)', active: 'bg-[#E05252] text-white border-[#E05252]' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSeverity(opt.value)}
                      className={`min-h-12 px-2 rounded-xl border-2 text-xs font-extrabold transition-colors cursor-pointer ${
                        severity === opt.value
                          ? opt.active
                          : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <PhotoCapture
                photoDataUrl={photoDataUrl}
                onChange={setPhotoDataUrl}
                assetCode={asset.code}
                itemTitle={andonAction.label}
              />

              {errorMsg && (
                <p className="text-xs font-bold text-[#E05252] bg-[#E05252]/10 border border-[#E05252]/30 rounded-xl px-3.5 py-2.5">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={isSending}
                className="w-full min-h-14 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-extrabold text-base cursor-pointer transition-colors"
              >
                {isSending ? 'Enviando Alerta...' : 'Generar Ticket Andon'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

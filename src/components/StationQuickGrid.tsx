import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardCheck,
  History,
  Wrench,
  X,
} from 'lucide-react';
import { resolveAssetTemplateId, type Asset, type ChecklistCategory, type Severity } from '../types';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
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
    key: 'mantenimiento',
    label: 'Mantenimiento',
    subtitle: 'Reportar falla / paro',
    icon: Wrench,
    mode: 'andon',
    templateCategory: 'TPM',
    defaultSeverity: 'Critica',
  },
];

export const StationQuickGrid: React.FC<StationQuickGridProps> = ({ asset }) => {
  const navigate = useNavigate();
  const { canViewMachineHistory } = useAuth();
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
      const assignedId = resolveAssetTemplateId(asset);
      const ownMachineTemplate = assignedId
        ? templates.find((t) => t.id === assignedId)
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
    <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Acciones rápidas de estación
          </p>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight mt-0.5">
            <span className="font-mono text-[#0E2A47] dark:text-sky-400 mr-1.5">{asset.code}</span>
            {asset.name}
          </h3>
        </div>
        <span className="px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium">
          {asset.area}
        </span>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {successBanner && (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              {successBanner}
            </span>
            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="underline font-semibold shrink-0 cursor-pointer"
            >
              Ver Ticket
            </button>
          </div>
        )}

        <div
          className={`grid gap-3 ${
            canViewMachineHistory ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2'
          }`}
        >
          {MOSAIC_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleTileClick(item)}
                className="min-h-[104px] p-4 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-[0.99] text-slate-900 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 dark:hover:bg-slate-800 dark:text-white transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
              >
                <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center">
                  <Icon className="w-5 h-5 text-[#0E2A47] dark:text-sky-400" />
                </div>
                <div>
                  <p className="text-sm font-semibold leading-tight">
                    {item.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 hidden sm:block">
                    {item.subtitle}
                  </p>
                </div>
              </button>
            );
          })}

          {canViewMachineHistory && (
            <button
              type="button"
              onClick={() => navigate(`/maquina/${asset.id}/historial`)}
              className="min-h-[104px] p-4 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-[0.99] text-slate-900 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 dark:hover:bg-slate-800 dark:text-white transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center">
                <History className="w-5 h-5 text-[#0E2A47] dark:text-[#92C020]" />
              </div>
              <div>
                <p className="text-sm font-semibold leading-tight">
                  Historial de Máquina
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 hidden sm:block">
                  Expediente técnico y fallas
                </p>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* Instant Andon / Red-Tag Report Modal for Mantenimiento */}
      {andonAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setAndonAction(null)}
        >
          <div
            className="max-w-lg w-full my-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#92C020]">
                  Reporte Rápido Andon · {asset.code}
                </p>
                <h4 className="text-base font-bold tracking-tight mt-0.5">
                  {andonAction.label} — {asset.name}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setAndonAction(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAndon} className="p-5 space-y-4">
              <VoiceInput
                value={description}
                onChange={setDescription}
                placeholder={`Dicta o describe la incidencia de ${andonAction.label.toLowerCase()}...`}
              />

              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Prioridad de Atención
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 'Leve', label: 'Leve', active: 'bg-[#0E2A47] dark:bg-[#2E75B6] text-white border-[#0E2A47] dark:border-[#2E75B6]' },
                      { value: 'Media', label: 'Media', active: 'bg-amber-500 text-slate-950 border-amber-500' },
                      { value: 'Critica', label: 'Crítica (Paro)', active: 'bg-rose-600 text-white border-rose-600' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSeverity(opt.value)}
                      className={`h-10 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        severity === opt.value
                          ? opt.active
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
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
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3.5 py-2.5">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={isSending}
                className="w-full h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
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

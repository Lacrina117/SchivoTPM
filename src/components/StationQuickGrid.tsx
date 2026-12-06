import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ClipboardCheck,
  Flame,
  History,
  OctagonAlert,
  Zap,
} from 'lucide-react';
import {
  getAssetActiveFaultText,
  getWarmupRequirementLabel,
  isAssetInWarmup,
  isAssetPlantStopped,
  isAssetStopped,
  resolveAssetTemplateId,
  type Asset,
} from '../types';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';

interface StationQuickGridProps {
  asset: Asset;
}

export const StationQuickGrid: React.FC<StationQuickGridProps> = ({ asset }) => {
  const navigate = useNavigate();
  const { canViewMachineHistory } = useAuth();
  const { templates, findings } = useGemba();

  const plantStopped = isAssetPlantStopped(asset);
  const inWarmup = isAssetInWarmup(asset);
  const stopped = isAssetStopped(asset);
  const openFindingsForAsset = findings.filter(
    (f) => f.assetId === asset.id && f.status !== 'Resuelto' && (f.status as string) !== 'Cerrado'
  );
  const activeFaultText = stopped
    ? getAssetActiveFaultText(asset, openFindingsForAsset)
    : null;

  const handleLaunchTpm = () => {
    const assignedId = resolveAssetTemplateId(asset);
    const ownMachineTemplate = assignedId
      ? templates.find((t) => t.id === assignedId)
      : undefined;
    const generalTemplates = templates.filter((t) => !t.id.startsWith('machine-tpl-'));

    const targetTemplate =
      ownMachineTemplate ??
      generalTemplates.find((t) => t.id === 'tpm-cnc-diario') ??
      generalTemplates.find((t) => t.category === 'TPM');

    if (targetTemplate) {
      navigate(`/audit/${asset.id}/${targetTemplate.id}`);
    } else {
      navigate(`/audit/${asset.id}`);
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
        <div
          className={`grid gap-3 ${
            canViewMachineHistory ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {inWarmup ? (
            <div className="min-h-[104px] p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-400 dark:border-amber-500/50 text-amber-900 dark:text-amber-200 flex flex-col items-center justify-center text-center gap-2">
              <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight">En Warm-Up (Exenta de TPM)</p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 line-clamp-2">
                  {getWarmupRequirementLabel(asset.warmupRequirement)}
                </p>
              </div>
            </div>
          ) : plantStopped ? (
            <div className="min-h-[104px] p-4 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 flex flex-col items-center justify-center text-center gap-2">
              <div className="w-10 h-10 rounded-lg bg-rose-600 text-white flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight">
                  Paro por Falla Eléctrica (Exenta de TPM)
                </p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5 line-clamp-2">
                  Esperando restablecimiento de energía en planta
                </p>
              </div>
            </div>
          ) : stopped ? (
            <button
              type="button"
              onClick={() => navigate('/tickets')}
              className="min-h-[104px] p-4 rounded-lg bg-rose-50 hover:bg-rose-100/80 dark:bg-rose-950/30 dark:hover:bg-rose-950/50 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-lg bg-rose-600 text-white flex items-center justify-center">
                <OctagonAlert className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight">
                  Detenida por falla (Exenta de TPM)
                </p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5 line-clamp-2">
                  {activeFaultText} — Ver en Hallazgos
                </p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLaunchTpm}
              className="min-h-[104px] p-4 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-[0.99] text-slate-900 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 dark:hover:bg-slate-800 dark:text-white transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center">
                <ClipboardCheck className="w-5 h-5 text-[#0E2A47] dark:text-sky-400" />
              </div>
              <div>
                <p className="text-sm font-semibold leading-tight">TPM Autónomo</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 hidden sm:block">
                  Checklist diario / arranque
                </p>
              </div>
            </button>
          )}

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

        <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ¿Necesitas reportar una falla en esta máquina?
          </span>
          <button
            type="button"
            onClick={() => navigate('/tickets')}
            className="font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
          >
            Ir a Hallazgos →
          </button>
        </p>
      </div>
    </div>
  );
};

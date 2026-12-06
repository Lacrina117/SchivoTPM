import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Flame, Zap } from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import {
  getWarmupRequirementLabel,
  isAssetInWarmup,
  isAssetPlantStopped,
  type Asset,
} from '../types/database';
import { formatElapsedClock, getIncidentElapsedSeconds } from './PlantIncidentLiveTimer';

interface MachineWarmupStatusCardProps {
  asset: Asset;
  onWarmupCompleted?: (info: { machineName: string; totalDowntimeLabel?: string }) => void;
}

export const MachineWarmupStatusCard: React.FC<MachineWarmupStatusCardProps> = ({
  asset,
  onWarmupCompleted,
}) => {
  const { completeMachineWarmup } = useGemba();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isCompleting, setIsCompleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isPlantStopped = isAssetPlantStopped(asset);
  const isWarmup = isAssetInWarmup(asset);

  useEffect(() => {
    if (!isPlantStopped && !isWarmup) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isPlantStopped, isWarmup]);

  if (!isPlantStopped && !isWarmup) return null;

  const totalDowntimeSecs = asset.downtimeStartedAt
    ? getIncidentElapsedSeconds(asset.downtimeStartedAt, nowMs)
    : 0;

  if (isPlantStopped) {
    return (
      <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-500/80 p-4 sm:p-5 space-y-3.5 text-left">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Zap className="w-6 h-6" />
          </div>
          <div className="min-w-0 space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-black uppercase tracking-wider">
              Paro por Falla Eléctrica · Exenta de TPM
            </span>
            <p className="text-sm sm:text-base font-extrabold text-rose-950 dark:text-white leading-snug">
              Máquina detenida por falla eléctrica general en planta. Esperando restablecimiento de
              energía.
            </p>
            <p className="text-xs text-rose-800/90 dark:text-rose-200/85 leading-relaxed">
              No se requiere realizar checklist TPM ni operar el equipo mientras permanezca activa
              la incidencia eléctrica en planta.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-rose-950/90 dark:bg-black/45 border border-rose-500/50 px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-widest text-rose-300">
              Tiempo Muerto Acumulado (En Vivo)
            </p>
            <p className="font-mono text-2xl sm:text-3xl font-black tabular-nums text-white leading-none mt-1">
              {asset.downtimeStartedAt ? formatElapsedClock(totalDowntimeSecs) : '--:--:--'}
            </p>
          </div>
          <Clock className="w-7 h-7 text-rose-400 shrink-0 animate-pulse" />
        </div>
      </div>
    );
  }

  const warmupLabel = getWarmupRequirementLabel(
    asset.warmupRequirement === 'supervisor_requested' ? 'supervisor_requested' : 'mandatory'
  );

  const handleConfirmWarmup = async () => {
    if (isCompleting) return;
    setErrorMsg(null);
    setIsCompleting(true);
    try {
      const res = await completeMachineWarmup(asset.id);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'No se pudo completar el Warm-Up. Intenta nuevamente.');
        return;
      }
      onWarmupCompleted?.({
        machineName: asset.name,
        totalDowntimeLabel: res.totalDowntimeLabel,
      });
    } finally {
      setIsCompleting(false);
    }
  };

  return (
    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border-2 border-amber-500/85 p-4 sm:p-5 space-y-4 text-left">
      <div className="flex items-start gap-3">
        <div className="w-11 h-11 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0 shadow-sm">
          <Flame className="w-6 h-6" />
        </div>
        <div className="min-w-0 space-y-1">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[11px] font-black uppercase tracking-wider">
            {warmupLabel}
          </span>
          <p className="text-sm sm:text-base font-extrabold text-amber-950 dark:text-white leading-snug">
            Máquina en ciclo de Warm-Up tras restablecimiento eléctrico
          </p>
          <p className="text-xs text-amber-900/90 dark:text-amber-100/85 leading-relaxed">
            El tiempo muerto continúa acumulándose hasta confirmar el término del calentamiento.
            Esta máquina permanece exenta de TPM hasta pasar a estado Operativa.
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-[#1A1308] dark:bg-black/50 border border-amber-500/60 px-4 py-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-widest text-amber-300">
            Tiempo Muerto Total Acumulado
          </p>
          <p className="font-mono text-2xl sm:text-3xl font-black tabular-nums text-white leading-none mt-1">
            {asset.downtimeStartedAt ? formatElapsedClock(totalDowntimeSecs) : '--:--:--'}
          </p>
        </div>
        <Clock className="w-7 h-7 text-amber-400 shrink-0 animate-pulse" />
      </div>

      {errorMsg && (
        <div className="rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      <button
        type="button"
        disabled={isCompleting}
        onClick={() => void handleConfirmWarmup()}
        className="w-full min-h-12 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
      >
        <CheckCircle2 className="w-5 h-5 shrink-0" />
        <span>
          {isCompleting
            ? 'Confirmando fin de Warm-Up...'
            : 'Warm-Up terminado — Empezar a maquinar'}
        </span>
      </button>
    </div>
  );
};

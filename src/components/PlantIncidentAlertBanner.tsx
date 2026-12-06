import React from 'react';
import {
  AlertOctagon,
  ArrowRight,
  Droplets,
  FlaskConical,
  Fuel,
  Siren,
  Zap,
} from 'lucide-react';
import type { PlantIncident, PlantIncidentType } from '../types/database';
import { PlantIncidentLiveTimer } from './PlantIncidentLiveTimer';

interface PlantIncidentAlertBannerProps {
  incidents: PlantIncident[];
  onViewIncidents?: () => void;
}

function getCategoryIcon(type: PlantIncidentType) {
  switch (type) {
    case 'falta_agua':
      return Droplets;
    case 'apagon_luz':
      return Zap;
    case 'bajo_combustible':
      return Fuel;
    case 'falta_quimico':
      return FlaskConical;
  }
}

export const PlantIncidentAlertBanner: React.FC<PlantIncidentAlertBannerProps> = ({
  incidents,
  onViewIncidents,
}) => {
  const activeCritical = incidents.filter(
    (inc) => inc.status !== 'Resuelto' && inc.severity === 'Critica'
  );

  if (activeCritical.length === 0) return null;

  const primary = activeCritical[0];
  const PrimaryIcon = getCategoryIcon(primary.type);

  return (
    <section
      role="alert"
      className="rounded-xl bg-rose-600 dark:bg-rose-700 text-white border border-rose-500/60 shadow-md overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
            <Siren className="w-5 h-5 text-white animate-pulse" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white text-rose-700 text-[11px] font-bold">
                <AlertOctagon className="w-3.5 h-3.5" />
                Alerta Crítica de Planta
                {activeCritical.length > 1 ? ` (${activeCritical.length})` : ''}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-black/20 text-[11px] font-medium">
                {primary.department} · {primary.shift}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-black/20 text-[11px] font-medium">
                {primary.status === 'Activo' ? 'Activo / Abierto' : primary.status}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <PrimaryIcon className="w-4 h-4 shrink-0 text-amber-200" />
              <h2 className="text-sm sm:text-base font-bold leading-tight text-white">
                {primary.title}
              </h2>
            </div>

            <p className="text-xs sm:text-[13px] text-white/95 leading-snug">
              <strong className="font-semibold">Impacto operativo:</strong> {primary.operationalImpact}
            </p>
            <p className="text-[11px] text-white/85">
              Reportó: {primary.reportedBy} · Inicio: {primary.createdAt}
              {activeCritical.length > 1
                ? ` · +${activeCritical.length - 1} incidencia(s) adicional(es)`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            {primary.type === 'apagon_luz' && (
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-200">
                Duración:
              </span>
            )}
            <PlantIncidentLiveTimer
              createdAtIso={primary.startedAtIso ?? primary.createdAtIso}
              variant="on-danger"
            />
          </div>
          {onViewIncidents && (
            <button
              type="button"
              onClick={onViewIncidents}
              className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-100 text-rose-700 font-semibold text-xs inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <span>Atender Incidencias</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

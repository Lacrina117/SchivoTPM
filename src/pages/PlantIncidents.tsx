import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  CloudOff,
  Droplets,
  FlaskConical,
  Fuel,
  Send,
  ShieldAlert,
  UserCheck,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  PLANT_INCIDENT_CATEGORIES,
  PLANT_INCIDENT_CATEGORY_LIST,
  getChemicalIncidentImpact,
  isAssetMechanicalFault,
  type ChemicalStockStatus,
  type PlantIncidentType,
} from '../types/database';
import { getCurrentShiftBounds } from '../utils/shiftHandoverCheck';
import { VoiceInput } from '../components/VoiceInput';
import { PhotoCapture } from '../components/PhotoCapture';
import { PlantIncidentAlertBanner } from '../components/PlantIncidentAlertBanner';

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

export const PlantIncidents: React.FC = () => {
  const navigate = useNavigate();
  const { user, canReportPlantIncidents } = useAuth();
  const { assets, plantIncidents, createPlantIncident, isOnline } = useGemba();

  const machiningShutdownPreview = useMemo(() => {
    const machining = assets.filter((a) => (a.department ?? 'Maquinado') === 'Maquinado');
    const willStop = machining.filter((a) => !isAssetMechanicalFault(a));
    const protectedFaults = machining.filter((a) => isAssetMechanicalFault(a));
    return { willStop, protectedFaults };
  }, [assets]);

  const [selectedType, setSelectedType] = useState<PlantIncidentType | null>(null);
  const [chemicalStatus, setChemicalStatus] = useState<ChemicalStockStatus>('agotado');
  const [chemicalName, setChemicalName] = useState('');
  const [notes, setNotes] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdNotice, setCreatedNotice] = useState<{
    id: string;
    title: string;
    offline: boolean;
    affectedMachinesCount?: number;
    protectedFaultMachinesCount?: number;
  } | null>(null);

  const [clockTick, setClockTick] = useState(() => Math.floor(Date.now() / 30000));
  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Math.floor(Date.now() / 30000)), 30000);
    return () => window.clearInterval(id);
  }, []);

  const currentShiftInfo = useMemo(() => getCurrentShiftBounds(new Date(clockTick * 30000)), [clockTick]);
  const currentDateLabel = useMemo(() => {
    return new Date(clockTick * 30000).toLocaleString('es-MX', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [clockTick]);

  // Extra defense-in-depth inside the page component
  if (!canReportPlantIncidents || !user) {
    return null;
  }

  const selectedMeta = selectedType ? PLANT_INCIDENT_CATEGORIES[selectedType] : null;
  const activeImpactText =
    selectedType === 'falta_quimico'
      ? getChemicalIncidentImpact(chemicalStatus)
      : selectedMeta?.operationalImpact ?? '';
  const activeSeverity =
    selectedType === 'falta_quimico'
      ? chemicalStatus === 'agotado'
        ? 'Critica'
        : 'Preventiva'
      : selectedMeta?.defaultSeverity ?? 'Critica';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedType) {
      setFormError('Selecciona una de las 4 categorías de incidencia de planta.');
      return;
    }

    if (selectedType === 'falta_quimico') {
      if (!chemicalStatus) {
        setFormError('Selecciona el estado del químico (Por terminarse o Agotado).');
        return;
      }
      if (!chemicalName.trim()) {
        setFormError('Indica qué químico específico hace falta.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const res = await createPlantIncident({
        type: selectedType,
        chemicalStatus: selectedType === 'falta_quimico' ? chemicalStatus : undefined,
        chemicalName: selectedType === 'falta_quimico' ? chemicalName.trim() : undefined,
        notes: notes.trim() || undefined,
        photoDataUrl,
      });

      if (!res.ok || !res.incident) {
        setFormError(res.error ?? 'No se pudo registrar la incidencia.');
        return;
      }

      setCreatedNotice({
        id: res.incident.id,
        title: res.incident.title,
        offline: !res.incident.synced,
        affectedMachinesCount: res.affectedMachinesCount,
        protectedFaultMachinesCount: res.protectedFaultMachinesCount,
      });
      setSelectedType(null);
      setChemicalStatus('agotado');
      setChemicalName('');
      setNotes('');
      setPhotoDataUrl(undefined);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>
              Incidencias de Planta ·{' '}
              {user.role === 'super_admin'
                ? 'Admin Principal'
                : user.role === 'admin'
                  ? 'Admin'
                  : 'Líder'}{' '}
              {user.role === 'super_admin'
                ? user.activeDepartment ?? user.department
                : user.department}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-[-0.025em]">
            Reportar Problema de Planta
          </h1>
          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
            Registro inmediato de afectaciones a infraestructura, suministros y productividad.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/supervision?tab=incidencias')}
          className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-colors self-start lg:self-auto"
        >
          <span>Ver Historial en Supervisión</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Active Critical Alert Banner */}
      <PlantIncidentAlertBanner
        incidents={plantIncidents}
        onViewIncidents={() => navigate('/supervision?tab=incidencias')}
      />

      {/* Success Banner */}
      {createdNotice && (
        <div className="rounded-2xl bg-[#74B85B]/15 border-2 border-[#74B85B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[#74B85B] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-black text-[#2b6318] dark:text-[#98db7f]">
                Incidencia registrada correctamente ({createdNotice.id})
              </p>
              <p className="text-xs font-bold text-[#0E2A47] dark:text-slate-200 mt-0.5">
                {createdNotice.title} ·{' '}
                {createdNotice.offline
                  ? 'Guardada localmente (Offline). Se sincronizará automáticamente con Supabase al reconectar.'
                  : 'Sincronizada en tiempo real con Supervisión y Gerencia.'}
              </p>
              {createdNotice.affectedMachinesCount !== undefined && (
                <p className="text-xs font-extrabold text-rose-700 dark:text-rose-300 mt-1">
                  Paro masivo ejecutado: {createdNotice.affectedMachinesCount} máquina(s) CNC
                  pasaron a &ldquo;Detenida por Planta&rdquo;
                  {createdNotice.protectedFaultMachinesCount &&
                  createdNotice.protectedFaultMachinesCount > 0
                    ? ` · ${createdNotice.protectedFaultMachinesCount} equipo(s) con Tarjeta Roja mecánica protegidos sin cambios.`
                    : '.'}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/supervision?tab=incidencias')}
            className="min-h-10 px-4 rounded-xl bg-[#0E2A47] text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <span>Dar Seguimiento</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Automatic Shift & Reporter Metadata Bar */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#2E75B6]/12 text-[#2E75B6] dark:text-cyan-400 flex items-center justify-center shrink-0 mt-0.5">
            <UserCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Líder que Reporta
            </p>
            <p className="text-xs sm:text-sm font-black text-[#0E2A47] dark:text-white leading-snug break-words">
              {user.name}{' '}
              <span className="font-mono text-[#2E75B6] dark:text-cyan-400">
                (#{user.employeeNumber})
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#92C020]/18 text-[#4c6b0b] dark:text-[#92C020] flex items-center justify-center shrink-0 mt-0.5">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Departamento
            </p>
            <p className="text-xs sm:text-sm font-black text-[#0E2A47] dark:text-white leading-snug">
              {user.department}
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0E2A47]/10 dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Turno Actual y Hora (Automático)
            </p>
            <p className="text-xs sm:text-sm font-black text-[#0E2A47] dark:text-white leading-snug break-words">
              {currentShiftInfo.shift} · {currentDateLabel}
            </p>
          </div>
        </div>
      </section>

      {/* Main Form */}
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Step 1: 4 Category Cards */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm sm:text-base font-black text-[#0E2A47] dark:text-white">
                1. Selecciona la Categoría de Incidencia
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cada categoría registra automáticamente su impacto operativo para reportes de gerencia
              </p>
            </div>
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300 text-xs font-extrabold">
                <CloudOff className="w-3.5 h-3.5" />
                Soporte Offline Activo
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {PLANT_INCIDENT_CATEGORY_LIST.map((cat) => {
              const Icon = getCategoryIcon(cat.type);
              const isSelected = selectedType === cat.type;
              const badgeColor =
                cat.type === 'bajo_combustible'
                  ? 'bg-[#F59E0B] text-[#0E2A47]'
                  : cat.type === 'falta_quimico'
                    ? 'bg-[#2E75B6] text-white'
                    : 'bg-[#E05252] text-white';

              return (
                <button
                  key={cat.type}
                  type="button"
                  onClick={() => {
                    setSelectedType(cat.type);
                    setFormError(null);
                  }}
                  className={`text-left rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                    isSelected
                      ? 'bg-[#0E2A47] dark:bg-[#133457] border-[#92C020] text-white shadow-md ring-2 ring-[#92C020]/30'
                      : 'bg-[#ECEFF1]/70 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-100 hover:border-[#2E75B6]/60 hover:bg-[#C2D6E2]/35 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-[#92C020] text-[#0E2A47]'
                            : cat.type === 'bajo_combustible'
                              ? 'bg-[#F59E0B]/18 text-[#b45309] dark:text-amber-300'
                              : cat.type === 'falta_quimico'
                                ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                                : 'bg-[#E05252]/15 text-[#E05252] dark:text-red-300'
                        }`}
                      >
                        <Icon className="w-6 h-6" />
                      </div>
                      <div>
                        <p className="text-sm sm:text-base font-black leading-tight">{cat.label}</p>
                        {cat.tracksLiveDuration && (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-extrabold mt-0.5 ${
                              isSelected ? 'text-[#92C020]' : 'text-[#E05252] dark:text-red-300'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            Inicia cronómetro de duración automático
                          </span>
                        )}
                      </div>
                    </div>

                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase shrink-0 ${badgeColor}`}>
                      {cat.type === 'falta_quimico'
                        ? 'Preventivo / Crítico'
                        : cat.defaultSeverity === 'Critica'
                          ? 'CRÍTICA'
                          : 'ALTA'}
                    </span>
                  </div>

                  <p
                    className={`text-xs leading-relaxed font-medium ${
                      isSelected ? 'text-[#C2D6E2]' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <strong className={isSelected ? 'text-white' : 'text-[#0E2A47] dark:text-slate-200'}>
                      Impacto operativo:
                    </strong>{' '}
                    {cat.operationalImpact}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 2: Operational Impact + Conditional Chemical Fields + Notes/Photo */}
        {selectedType && selectedMeta && (
          <section className="rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#2E75B6]/40 shadow-sm p-4 sm:p-5 space-y-5">
            {/* Automatic Impact Banner */}
            <div
              className={`rounded-xl p-4 border-2 flex items-start gap-3 ${
                activeSeverity === 'Critica'
                  ? 'bg-[#E05252]/10 border-[#E05252]/50 text-[#8b1e1e] dark:text-red-200'
                  : activeSeverity === 'Alta'
                    ? 'bg-[#F59E0B]/12 border-[#F59E0B]/50 text-[#78350f] dark:text-amber-200'
                    : 'bg-[#2E75B6]/10 border-[#2E75B6]/40 text-[#0E2A47] dark:text-cyan-200'
              }`}
            >
              {activeSeverity === 'Critica' ? (
                <AlertOctagon className="w-5 h-5 text-[#E05252] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider">
                    Etiqueta de Impacto Operativo (Registro Gerencial)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                      activeSeverity === 'Critica'
                        ? 'bg-[#E05252] text-white'
                        : activeSeverity === 'Alta'
                          ? 'bg-[#F59E0B] text-[#0E2A47]'
                          : 'bg-[#2E75B6] text-white'
                    }`}
                  >
                    Severidad: {activeSeverity === 'Critica' ? 'Crítica' : activeSeverity}
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-bold leading-snug">{activeImpactText}</p>
                {selectedType === 'apagon_luz' && (
                  <div className="space-y-1 pt-0.5">
                    <p className="text-xs font-extrabold flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      Paro masivo automático: {machiningShutdownPreview.willStop.length} máquina(s)
                      CNC activas de Maquinado pasarán automáticamente a &ldquo;Detenida por
                      Planta&rdquo; con cronómetro continuo.
                    </p>
                    {machiningShutdownPreview.protectedFaults.length > 0 && (
                      <p className="text-[11px] font-semibold opacity-90">
                        Protección activa: {machiningShutdownPreview.protectedFaults.length}{' '}
                        equipo(s) con Tarjeta Roja mecánica (
                        {machiningShutdownPreview.protectedFaults.map((m) => m.name).join(', ')})
                        permanecerán intactos en &ldquo;Con Falla&rdquo;.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Category 4 Exclusive Required Fields */}
            {selectedType === 'falta_quimico' && (
              <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs sm:text-sm font-black text-[#0E2A47] dark:text-white block">
                    Estado del Químico <span className="text-[#E05252]">* (Obligatorio)</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setChemicalStatus('por_terminarse')}
                      className={`min-h-14 px-4 rounded-xl border-2 text-left transition-all cursor-pointer ${
                        chemicalStatus === 'por_terminarse'
                          ? 'bg-[#F59E0B] border-[#d97706] text-[#0E2A47] shadow-sm'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-slate-200'
                      }`}
                    >
                      <p className="text-sm font-black">Por terminarse (Preventivo)</p>
                      <p className="text-[11px] font-bold opacity-85">
                        Aviso temprano para reabastecimiento antes de paro
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setChemicalStatus('agotado')}
                      className={`min-h-14 px-4 rounded-xl border-2 text-left transition-all cursor-pointer ${
                        chemicalStatus === 'agotado'
                          ? 'bg-[#E05252] border-[#b91c1c] text-white shadow-sm'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-slate-200'
                      }`}
                    >
                      <p className="text-sm font-black">Agotado (Crítico)</p>
                      <p className="text-[11px] font-bold opacity-90">
                        Sin existencia en piso · Activa alerta crítica
                      </p>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="chemical-name-input"
                    className="text-xs sm:text-sm font-black text-[#0E2A47] dark:text-white block"
                  >
                    ¿Qué químico específico hace falta?{' '}
                    <span className="text-[#E05252]">* (Obligatorio)</span>
                  </label>
                  <input
                    id="chemical-name-input"
                    type="text"
                    required
                    value={chemicalName}
                    onChange={(e) => setChemicalName(e.target.value)}
                    placeholder="Ej. Alcohol isopropílico, aceite hidráulico, grasa, soluble..."
                    className="w-full min-h-12 px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-bold text-[#0E2A47] dark:text-white outline-none focus:border-[#2E75B6]"
                  />
                </div>
              </div>
            )}

            {/* Notes with Voice Input */}
            <VoiceInput
              value={notes}
              onChange={setNotes}
              label="Detalles Adicionales"
              required={false}
              placeholder="Agrega detalles de celdas afectadas, máquinas detenidas o presiona Dictar por Voz..."
            />

            {/* Optional Compressed Photo */}
            <PhotoCapture
              photoDataUrl={photoDataUrl}
              onChange={setPhotoDataUrl}
              assetCode={`PLANTA-${user.department.toUpperCase()}`}
              itemTitle={selectedMeta.label}
              optional
            />

            {formError && (
              <p className="text-xs sm:text-sm font-bold text-[#b52b2b] dark:text-red-300 bg-[#E05252]/15 border border-[#E05252]/40 rounded-xl px-4 py-3">
                {formError}
              </p>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setSelectedType(null);
                  setFormError(null);
                }}
                className="min-h-12 px-5 rounded-xl bg-[#ECEFF1] dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 font-extrabold text-sm cursor-pointer"
              >
                Limpiar Selección
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="min-h-14 px-6 rounded-xl bg-[#E05252] hover:bg-[#c83e3e] disabled:opacity-60 text-white font-black text-sm sm:text-base inline-flex items-center justify-center gap-2.5 shadow-md cursor-pointer transition-colors"
              >
                <Send className="w-5 h-5" />
                <span>
                  {isSubmitting ? 'Registrando Incidencia...' : 'Registrar Incidencia de Planta'}
                </span>
              </button>
            </div>
          </section>
        )}
      </form>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CloudOff,
  Cpu,
  Gauge,
  Hash,
  Lock,
  Minus,
  Moon,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
  UserX,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import { VoiceInput } from './VoiceInput';
import {
  SQDCP_FPY_TARGET_PCT,
  SQDCP_QUICK_NOTE_CHIPS,
  buildSqdcpSlotKey,
  calculateSqdcpFpy,
  formatSqdcpDowntime,
  formatSqdcpFpy,
  isNakamuraMachine,
  normalizeSqdcpEmployeeTag,
  type Asset,
  type SqdcpLog,
  type SqdcpShift,
} from '../types/database';
import {
  formatLongDateEs,
  getCurrentOperationalShiftInfo,
  sortSqdcpMachines,
} from '../utils/sqdcpUtils';

interface SqdcpCaptureFormProps {
  machines: Asset[];
  initialMachineId?: string;
  initialWorkDate?: string;
  initialShift?: SqdcpShift;
  onSaved?: (log: SqdcpLog) => void;
}

function splitMinutes(totalMinutes: number): { hours: number; minutes: number } {
  const safe = Math.max(0, Math.min(1440, Math.floor(totalMinutes || 0)));
  return {
    hours: Math.floor(safe / 60),
    minutes: safe % 60,
  };
}

export const SqdcpCaptureForm: React.FC<SqdcpCaptureFormProps> = ({
  machines,
  initialMachineId,
  initialWorkDate,
  initialShift,
  onSaved,
}) => {
  const { user, isSupervisor } = useAuth();
  const { sqdcpLogs, saveSqdcpLog, isOnline } = useGemba();

  const sortedMachines = useMemo(() => sortSqdcpMachines(machines), [machines]);
  const defaultOpShift = useMemo(() => getCurrentOperationalShiftInfo(), []);

  const [workDate, setWorkDate] = useState<string>(initialWorkDate || defaultOpShift.workDate);
  const [shift, setShift] = useState<SqdcpShift>(
    initialShift || (user?.shift === 'Turno Noche' ? 'Noche' : defaultOpShift.shift)
  );
  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => {
    if (initialMachineId && sortedMachines.some((m) => m.id === initialMachineId)) {
      return initialMachineId;
    }
    return sortedMachines[0]?.id ?? '';
  });

  // Form fields
  const [safetyIncidents, setSafetyIncidents] = useState<number>(0);
  const [enablePallet2, setEnablePallet2] = useState<boolean>(false);
  const [pallet1PiecesStr, setPallet1PiecesStr] = useState<string>('0');
  const [pallet2PiecesStr, setPallet2PiecesStr] = useState<string>('0');
  const [pallet1ScrapStr, setPallet1ScrapStr] = useState<string>('0');
  const [pallet2ScrapStr, setPallet2ScrapStr] = useState<string>('0');
  const [p1Hours, setP1Hours] = useState<number>(0);
  const [p1Mins, setP1Mins] = useState<number>(0);
  const [p2Hours, setP2Hours] = useState<number>(0);
  const [p2Mins, setP2Mins] = useState<number>(0);
  const [attendance, setAttendance] = useState<boolean>(true);
  const [notesActions, setNotesActions] = useState<string>('');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'cloud' | 'offline';
    message: string;
  } | null>(null);

  // Keep selectedMachineId valid when machine list arrives from cloud
  useEffect(() => {
    if (!selectedMachineId && sortedMachines.length > 0) {
      setSelectedMachineId(sortedMachines[0].id);
    } else if (
      selectedMachineId &&
      sortedMachines.length > 0 &&
      !sortedMachines.some((m) => m.id === selectedMachineId)
    ) {
      setSelectedMachineId(sortedMachines[0].id);
    }
  }, [selectedMachineId, sortedMachines]);

  const selectedMachine = useMemo(
    () => sortedMachines.find((m) => m.id === selectedMachineId) ?? null,
    [sortedMachines, selectedMachineId]
  );

  const isSelectedNakamura = useMemo(
    () => isNakamuraMachine(selectedMachine),
    [selectedMachine]
  );

  const logBySlot = useMemo(() => {
    const map = new Map<string, SqdcpLog>();
    for (const l of sqdcpLogs) {
      map.set(buildSqdcpSlotKey(l.machineId, l.workDate, l.shift), l);
    }
    return map;
  }, [sqdcpLogs]);

  const existingRecord = useMemo(() => {
    if (!selectedMachineId) return null;
    return logBySlot.get(buildSqdcpSlotKey(selectedMachineId, workDate, shift)) ?? null;
  }, [logBySlot, selectedMachineId, workDate, shift]);

  // Hydrate form whenever machine / date / shift changes
  useEffect(() => {
    setErrorMsg(null);
    setFeedback(null);

    if (existingRecord) {
      const hasP2 =
        existingRecord.pallet2Pieces !== null ||
        existingRecord.pallet2Scrap !== null ||
        existingRecord.pallet2DowntimeMinutes !== null;
      setSafetyIncidents(existingRecord.safetyIncidents);
      setEnablePallet2(hasP2);
      setPallet1PiecesStr(String(existingRecord.pallet1Pieces));
      setPallet2PiecesStr(String(existingRecord.pallet2Pieces ?? 0));
      setPallet1ScrapStr(String(existingRecord.pallet1Scrap));
      setPallet2ScrapStr(String(existingRecord.pallet2Scrap ?? 0));
      const dt1 = splitMinutes(existingRecord.pallet1DowntimeMinutes);
      setP1Hours(dt1.hours);
      setP1Mins(dt1.minutes);
      const dt2 = splitMinutes(existingRecord.pallet2DowntimeMinutes ?? 0);
      setP2Hours(dt2.hours);
      setP2Mins(dt2.minutes);
      setAttendance(existingRecord.attendance);
      setNotesActions(existingRecord.notesActions ?? '');
    } else {
      setSafetyIncidents(0);
      // Nakamura hides Pallet 2 by default; GROB enables Pallet 2 by default
      setEnablePallet2(!isNakamuraMachine(selectedMachine));
      setPallet1PiecesStr('0');
      setPallet2PiecesStr('0');
      setPallet1ScrapStr('0');
      setPallet2ScrapStr('0');
      setP1Hours(0);
      setP1Mins(0);
      setP2Hours(0);
      setP2Mins(0);
      setAttendance(true);
      setNotesActions('');
    }
  }, [selectedMachineId, workDate, shift, existingRecord?.id, existingRecord?.updatedAt, selectedMachine]);

  const parseNonNegInt = (val: string): number => {
    const cleaned = val.replace(/[^0-9]/g, '');
    if (!cleaned) return 0;
    const n = parseInt(cleaned, 10);
    return Number.isFinite(n) && n >= 0 ? Math.min(100000, n) : 0;
  };

  const p1Pieces = parseNonNegInt(pallet1PiecesStr);
  const p2Pieces = enablePallet2 ? parseNonNegInt(pallet2PiecesStr) : null;
  const p1Scrap = parseNonNegInt(pallet1ScrapStr);
  const p2Scrap = enablePallet2 ? parseNonNegInt(pallet2ScrapStr) : null;
  const p1DowntimeTotal = Math.min(1440, p1Hours * 60 + p1Mins);
  const p2DowntimeTotal = enablePallet2 ? Math.min(1440, p2Hours * 60 + p2Mins) : null;

  const p1ScrapExceeds = p1Scrap > p1Pieces;
  const p2ScrapExceeds = enablePallet2 && p2Scrap !== null && p2Pieces !== null && p2Scrap > p2Pieces;
  const hasValidationError = p1ScrapExceeds || p2ScrapExceeds || !selectedMachine;

  const totalPieces = p1Pieces + (p2Pieces ?? 0);
  const totalScrap = p1Scrap + (p2Scrap ?? 0);
  const liveFpy = useMemo(
    () => calculateSqdcpFpy(p1Pieces, p2Pieces, p1Scrap, p2Scrap),
    [p1Pieces, p2Pieces, p1Scrap, p2Scrap]
  );

  const fpyMeetsTarget = liveFpy !== null && liveFpy >= SQDCP_FPY_TARGET_PCT;

  const handleToggleChip = (chip: string) => {
    setNotesActions((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) {
        return trimmed;
      }
      const next = `${trimmed} · ${chip}`;
      return next.slice(0, 2000);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);

    if (!selectedMachine) {
      setErrorMsg('Selecciona la máquina que operaste en este turno.');
      return;
    }
    if (p1ScrapExceeds) {
      setErrorMsg('El SCRAP de Pallet 1 no puede ser mayor a las piezas maquinadas en Pallet 1.');
      return;
    }
    if (p2ScrapExceeds) {
      setErrorMsg('El SCRAP de Pallet 2 no puede ser mayor a las piezas maquinadas en Pallet 2.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await saveSqdcpLog({
        machineId: selectedMachine.id,
        workDate,
        shift,
        safetyIncidents,
        pallet1Pieces: p1Pieces,
        pallet2Pieces: p2Pieces,
        pallet1Scrap: p1Scrap,
        pallet2Scrap: p2Scrap,
        pallet1DowntimeMinutes: p1DowntimeTotal,
        pallet2DowntimeMinutes: p2DowntimeTotal,
        attendance,
        notesActions: notesActions.trim() ? notesActions.trim() : null,
      });

      if (!res.ok || !res.log) {
        setErrorMsg(res.error || 'No se pudo guardar el registro SQDCP.');
        return;
      }

      const fpyTxt = formatSqdcpFpy(res.log.fpyQualityPct);
      if (res.syncedToCloud) {
        setFeedback({
          type: 'cloud',
          message: `${res.action === 'UPDATE' ? 'Registro actualizado' : 'Registro guardado'} en la nube — ${selectedMachine.name} (Turno ${shift}): ${totalPieces} pzs, ${totalScrap} scrap, FPY ${fpyTxt}.`,
        });
      } else {
        setFeedback({
          type: 'offline',
          message: `Guardado en respaldo offline (${selectedMachine.name} · Turno ${shift}). Se sincronizará automáticamente al recuperar Wi-Fi.`,
        });
      }
      onSaved?.(res.log);
    } finally {
      setIsSaving(false);
    }
  };

  const empTag = normalizeSqdcpEmployeeTag(user?.employeeNumber ?? '');

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* PASO 1: ENCABEZADO AUTOMÁTICO + SELECTOR VISUAL DE MÁQUINA */}
      <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="bg-gradient-to-r from-[#0E2A47] to-[#153B63] px-5 py-4 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#92C020]">
                Paso 1 · Datos del Turno (Autocompletados)
              </p>
              <h2 className="text-base sm:text-lg font-bold tracking-tight mt-0.5">
                Captura Rápida SQDCP
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/15 font-mono font-semibold">
                <Hash className="w-3.5 h-3.5 text-[#92C020]" />
                {empTag} · {user?.name ?? 'Operador'}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/15 font-medium">
                <Calendar className="w-3.5 h-3.5 text-sky-300" />
                {formatLongDateEs(workDate)}
              </span>
            </div>
          </div>

          {/* Shift Selector & Supervisor Date Selector */}
          <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl bg-white/10 p-1 border border-white/10">
              <button
                type="button"
                onClick={() => setShift('Día')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  shift === 'Día'
                    ? 'bg-amber-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                Turno Día
              </button>
              <button
                type="button"
                onClick={() => setShift('Noche')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  shift === 'Noche'
                    ? 'bg-indigo-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                Turno Noche
              </button>
            </div>

            {isSupervisor && (
              <label className="flex items-center gap-2 text-xs text-slate-200">
                <span className="font-medium text-slate-300">Fecha operativa:</span>
                <input
                  type="date"
                  value={workDate}
                  onChange={(e) => e.target.value && setWorkDate(e.target.value)}
                  className="h-8 px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#92C020]"
                />
              </label>
            )}

            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/35 text-amber-200 text-xs font-semibold ml-auto">
                <CloudOff className="w-3.5 h-3.5" />
                Modo Offline activo (respaldo local)
              </span>
            )}
          </div>
        </div>

        {/* Visual Machine Selector */}
        <div className="p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
              Selecciona la Máquina que operaste
            </label>
            {selectedMachine && (
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Área: <strong className="text-slate-700 dark:text-slate-200">{selectedMachine.area}</strong>
              </span>
            )}
          </div>

          {sortedMachines.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
              No se encontraron máquinas activas en el departamento. Verifica la sincronización.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {sortedMachines.map((machine) => {
                const isSelected = machine.id === selectedMachineId;
                const existing = logBySlot.get(buildSqdcpSlotKey(machine.id, workDate, shift));
                return (
                  <button
                    key={machine.id}
                    type="button"
                    onClick={() => setSelectedMachineId(machine.id)}
                    className={`relative flex flex-col items-start justify-between p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer min-h-[78px] ${
                      isSelected
                        ? 'border-[#0E2A47] dark:border-[#92C020] bg-[#0E2A47]/[0.05] dark:bg-[#92C020]/10 shadow-sm'
                        : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="w-full flex items-center justify-between gap-1">
                      <span
                        className={`text-sm font-bold leading-tight ${
                          isSelected
                            ? 'text-[#0E2A47] dark:text-white'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {machine.name}
                      </span>
                      {isSelected && (
                        <span className="w-5 h-5 rounded-full bg-[#0E2A47] dark:bg-[#92C020] text-white dark:text-slate-950 flex items-center justify-center shrink-0">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="mt-2 w-full flex items-center justify-between gap-1">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {isNakamuraMachine(machine) ? '1 Pallet' : 'Dual Pallet'}
                      </span>
                      {existing && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                          Capturado
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {existingRecord && (
            <div className="mt-3.5 px-3.5 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800/70 flex items-center gap-2.5 text-xs text-sky-900 dark:text-sky-200">
              <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>
                Ya existe un registro para <strong>{selectedMachine?.name}</strong> (Turno {shift},{' '}
                {workDate}) capturado por <strong>{existingRecord.employeeNumber}</strong>. Puedes
                ajustar las cifras al final del turno; el cambio quedará registrado en{' '}
                <strong>Auditoría</strong>.
              </span>
            </div>
          )}
        </div>
      </section>

      {/* BLOQUES S — D — C — Q — P */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* LEFT COLUMN (7 cols): S, D, C */}
        <div className="lg:col-span-7 space-y-5">
          {/* S — SEGURIDAD */}
          <section
            className={`rounded-2xl border p-5 transition-colors shadow-sm ${
              safetyIncidents === 0
                ? 'bg-white dark:bg-[#0F1928] border-emerald-200/90 dark:border-emerald-800/50'
                : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-700'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-black text-lg flex items-center justify-center shrink-0">
                  S
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    Seguridad — Incidentes Registrables
                    <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      Meta: 0
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {safetyIncidents === 0
                      ? '0 — Sin incidentes en el turno (Meta cumplida)'
                      : `${safetyIncidents} incidente(s) registrable(s) reportado(s)`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSafetyIncidents((v) => Math.max(0, v - 1))}
                  disabled={safetyIncidents === 0}
                  aria-label="Disminuir incidentes de seguridad"
                  className="w-11 h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <div
                  className={`min-w-[68px] h-11 px-3 rounded-xl font-mono text-xl font-black flex items-center justify-center border ${
                    safetyIncidents === 0
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-100 dark:bg-rose-500/20 border-rose-400 dark:border-rose-600 text-rose-700 dark:text-rose-200'
                  }`}
                >
                  {safetyIncidents}
                </div>
                <button
                  type="button"
                  onClick={() => setSafetyIncidents((v) => Math.min(999, v + 1))}
                  aria-label="Incrementar incidentes de seguridad"
                  className="w-11 h-11 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 flex items-center justify-center hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          {/* D — ENTREGA (PIEZAS MAQUINADAS) */}
          <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-black text-lg flex items-center justify-center shrink-0">
                  D
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Entrega — Piezas Maquinadas
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Total del turno: <strong className="font-mono text-slate-800 dark:text-slate-200">{totalPieces} pzs</strong>
                  </p>
                </div>
              </div>

              {/* Smart Pallet 2 Toggle */}
              <button
                type="button"
                onClick={() => setEnablePallet2((prev) => !prev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  enablePallet2
                    ? 'bg-[#0E2A47] text-white border-[#0E2A47] dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {enablePallet2
                  ? '✓ Pallet 2 activo'
                  : isSelectedNakamura
                    ? '+ Agregar Pallet 2'
                    : '+ Activar Pallet 2'}
              </button>
            </div>

            <div className={`grid gap-4 ${enablePallet2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              {/* Pallet 1 Pieces */}
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4">
                <label
                  htmlFor="sqdcp-p1-pieces"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2"
                >
                  Pallet 1 (Piezas)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPallet1PiecesStr(String(Math.max(0, p1Pieces - 1)))}
                    className="w-11 h-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    id="sqdcp-p1-pieces"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100000}
                    value={pallet1PiecesStr}
                    onChange={(e) => setPallet1PiecesStr(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    className="w-full h-12 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-center font-mono text-2xl font-black text-slate-900 dark:text-white focus:border-[#0E2A47] dark:focus:border-[#92C020] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setPallet1PiecesStr(String(Math.min(100000, p1Pieces + 1)))}
                    className="w-11 h-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Pallet 2 Pieces */}
              {enablePallet2 && (
                <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4">
                  <label
                    htmlFor="sqdcp-p2-pieces"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2"
                  >
                    Pallet 2 (Piezas)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPallet2PiecesStr(String(Math.max(0, (p2Pieces ?? 0) - 1)))}
                      className="w-11 h-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      id="sqdcp-p2-pieces"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100000}
                      value={pallet2PiecesStr}
                      onChange={(e) => setPallet2PiecesStr(e.target.value)}
                      onFocus={(e) => e.target.select()}
                      className="w-full h-12 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-center font-mono text-2xl font-black text-slate-900 dark:text-white focus:border-[#0E2A47] dark:focus:border-[#92C020] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPallet2PiecesStr(String(Math.min(100000, (p2Pieces ?? 0) + 1)))
                      }
                      className="w-11 h-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* C — COSTO (SCRAP Y TIEMPO MUERTO) */}
          <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 font-black text-lg flex items-center justify-center shrink-0">
                C
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Costo — SCRAP y Tiempo Muerto
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  El SCRAP nunca puede superar las piezas maquinadas de su pallet.
                </p>
              </div>
            </div>

            {/* SCRAP Inputs */}
            <div className={`grid gap-4 ${enablePallet2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div
                className={`rounded-xl border p-4 ${
                  p1ScrapExceeds
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-400 dark:border-rose-600'
                    : 'bg-slate-50/80 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <label
                  htmlFor="sqdcp-p1-scrap"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2"
                >
                  SCRAP Pallet 1
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPallet1ScrapStr(String(Math.max(0, p1Scrap - 1)))}
                    className="w-11 h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    id="sqdcp-p1-scrap"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={p1Pieces}
                    value={pallet1ScrapStr}
                    onChange={(e) => setPallet1ScrapStr(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    className="w-full h-11 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-center font-mono text-xl font-black text-slate-900 dark:text-white focus:border-[#0E2A47] dark:focus:border-[#92C020] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setPallet1ScrapStr(String(Math.min(p1Pieces, p1Scrap + 1)))}
                    className="w-11 h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                {p1ScrapExceeds && (
                  <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                    Excede las {p1Pieces} piezas de Pallet 1.
                  </p>
                )}
              </div>

              {enablePallet2 && (
                <div
                  className={`rounded-xl border p-4 ${
                    p2ScrapExceeds
                      ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-400 dark:border-rose-600'
                      : 'bg-slate-50/80 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <label
                    htmlFor="sqdcp-p2-scrap"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2"
                  >
                    SCRAP Pallet 2
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPallet2ScrapStr(String(Math.max(0, (p2Scrap ?? 0) - 1)))}
                      className="w-11 h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      id="sqdcp-p2-scrap"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={p2Pieces ?? 0}
                      value={pallet2ScrapStr}
                      onChange={(e) => setPallet2ScrapStr(e.target.value)}
                      onFocus={(e) => e.target.select()}
                      className="w-full h-11 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-center font-mono text-xl font-black text-slate-900 dark:text-white focus:border-[#0E2A47] dark:focus:border-[#92C020] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPallet2ScrapStr(String(Math.min(p2Pieces ?? 0, (p2Scrap ?? 0) + 1)))
                      }
                      className="w-11 h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  {p2ScrapExceeds && (
                    <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                      Excede las {p2Pieces ?? 0} piezas de Pallet 2.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Downtime Selectors (Hours + Minutes) */}
            <div className={`grid gap-4 ${enablePallet2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              {/* Downtime Pallet 1 */}
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-500" />
                    Tiempo Muerto Pallet 1
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                    {formatSqdcpDowntime(p1DowntimeTotal)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Horas
                    </label>
                    <select
                      value={p1Hours}
                      onChange={(e) => setP1Hours(Number(e.target.value))}
                      className="w-full h-11 px-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-sm font-bold text-slate-900 dark:text-white"
                    >
                      {Array.from({ length: 13 }, (_, h) => (
                        <option key={h} value={h}>
                          {h} hr
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Minutos
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={59}
                      value={p1Mins}
                      onChange={(e) =>
                        setP1Mins(Math.max(0, Math.min(59, parseNonNegInt(e.target.value))))
                      }
                      onFocus={(e) => e.target.select()}
                      className="w-full h-11 px-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-sm font-bold text-slate-900 dark:text-white text-center"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[0, 15, 20, 30, 45, 50].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setP1Mins(m)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                        p1Mins === m
                          ? 'bg-[#0E2A47] text-white dark:bg-[#2E75B6]'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      +{m}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Downtime Pallet 2 */}
              {enablePallet2 && (
                <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      Tiempo Muerto Pallet 2
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                      {formatSqdcpDowntime(p2DowntimeTotal)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Horas
                      </label>
                      <select
                        value={p2Hours}
                        onChange={(e) => setP2Hours(Number(e.target.value))}
                        className="w-full h-11 px-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-sm font-bold text-slate-900 dark:text-white"
                      >
                        {Array.from({ length: 13 }, (_, h) => (
                          <option key={h} value={h}>
                            {h} hr
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Minutos
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={59}
                        value={p2Mins}
                        onChange={(e) =>
                          setP2Mins(Math.max(0, Math.min(59, parseNonNegInt(e.target.value))))
                        }
                        onFocus={(e) => e.target.select()}
                        className="w-full h-11 px-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-sm font-bold text-slate-900 dark:text-white text-center"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {[0, 15, 20, 30, 45, 50].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setP2Mins(m)}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                          p2Mins === m
                            ? 'bg-[#0E2A47] text-white dark:bg-[#2E75B6]'
                            : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        +{m}m
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN (5 cols): Q (Auto Read-only FPY), P (Attendance), Notas + Quick Chips + Save */}
        <div className="lg:col-span-5 space-y-5">
          {/* Q — CALIDAD FPY (SOLO LECTURA / AUTOMÁTICO) */}
          <section
            aria-readonly="true"
            className={`rounded-2xl border-2 p-5 shadow-sm transition-colors ${
              liveFpy === null
                ? 'bg-slate-50 dark:bg-[#0F1928] border-slate-200 dark:border-slate-800'
                : fpyMeetsTarget
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-400 dark:border-emerald-600'
                  : 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-400 dark:border-rose-600'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 font-black text-lg flex items-center justify-center shrink-0">
                  Q
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Calidad en Proceso (FPY)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                    <Lock className="w-3 h-3" />
                    Solo lectura · Meta: ≥ {SQDCP_FPY_TARGET_PCT}%
                  </p>
                </div>
              </div>
              <Gauge
                className={`w-5 h-5 ${
                  liveFpy === null
                    ? 'text-slate-400'
                    : fpyMeetsTarget
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              />
            </div>

            <div className="mt-4 flex items-end justify-between gap-3">
              <div>
                <p
                  className={`font-mono text-4xl font-black tracking-tight ${
                    liveFpy === null
                      ? 'text-slate-400 dark:text-slate-500'
                      : fpyMeetsTarget
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {formatSqdcpFpy(liveFpy)}
                </p>
                <p className="text-xs font-semibold mt-1 text-slate-600 dark:text-slate-300">
                  {liveFpy === null
                    ? 'Ingresa piezas maquinadas para calcular'
                    : fpyMeetsTarget
                      ? 'Meta de calidad cumplida (≥ 98%)'
                      : 'Por debajo de la meta (< 98%)'}
                </p>
              </div>
              <div className="text-right text-xs font-mono text-slate-600 dark:text-slate-300 space-y-0.5">
                <div>Buenas: {Math.max(0, totalPieces - totalScrap)}</div>
                <div>Total: {totalPieces} pzs</div>
                <div>Scrap: {totalScrap}</div>
              </div>
            </div>
          </section>

          {/* P — GENTE (ASISTENCIA) */}
          <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-violet-100 dark:bg-violet-500/20 text-violet-800 dark:text-violet-300 font-black text-lg flex items-center justify-center shrink-0">
                  P
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Gente — Asistencia
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Confirmación de cobertura en turno
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setAttendance((prev) => !prev)}
                className={`h-11 px-4 rounded-xl font-bold text-sm flex items-center gap-2 border-2 transition-all cursor-pointer ${
                  attendance
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-600 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-600 text-rose-800 dark:text-rose-200'
                }`}
              >
                {attendance ? (
                  <>
                    <UserCheck className="w-4 h-4" />
                    ✓ Presente
                  </>
                ) : (
                  <>
                    <UserX className="w-4 h-4" />
                    ✗ Ausente
                  </>
                )}
              </button>
            </div>
          </section>

          {/* NOTAS / ACCIONES DEL TURNO + CHIPS RÁPIDOS + DICTADO POR VOZ */}
          <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm space-y-3.5">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Notas / Acciones del Turno
              </h3>
            </div>

            <div>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Etiquetas rápidas (toca para agregar):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SQDCP_QUICK_NOTE_CHIPS.map((chip) => {
                  const active = notesActions.toLowerCase().includes(chip.toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => handleToggleChip(chip)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0E2A47] text-white border-[#0E2A47] dark:bg-[#92C020] dark:text-slate-950 dark:border-[#92C020]'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      + {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            <VoiceInput
              value={notesActions}
              onChange={setNotesActions}
              label="Detalle de notas o acciones"
              required={false}
              placeholder="Ej. Cambio de herramienta T12, ajuste de offset, espera de CMM..."
            />
          </section>

          {/* ALERTS & SUBMIT BUTTON */}
          {errorMsg && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700 p-3.5 flex items-start gap-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-xl border p-3.5 flex items-start gap-2.5 text-xs font-semibold ${
                feedback.type === 'cloud'
                  ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
              }`}
            >
              {feedback.type === 'cloud' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSaving || hasValidationError}
            className="w-full h-14 rounded-2xl bg-[#0E2A47] hover:bg-[#153B63] dark:bg-[#92C020] dark:hover:bg-[#A3D22B] text-white dark:text-slate-950 font-bold text-base shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 transition-all cursor-pointer"
          >
            {isSaving ? (
              <>
                <ShieldCheck className="w-5 h-5 animate-pulse" />
                <span>Guardando y auditando...</span>
              </>
            ) : (
              <>
                <Save className="w-5 h-5" />
                <span>
                  {existingRecord ? 'Actualizar Registro SQDCP' : 'Guardar Registro SQDCP'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
};

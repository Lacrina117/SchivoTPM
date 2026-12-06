import React, { useEffect, useMemo, useState } from 'react';
import { MessageSquarePlus, Moon, Plus, Sun, X } from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import {
  getAssetActiveFaultText,
  isAssetInWarmup,
  isAssetPlantStopped,
  isAssetStopped,
  type ShiftName,
  type SupervisionDepartmentFilter,
} from '../types/database';
import {
  getCurrentShiftBounds,
  getRunTimestampMs,
  getShiftHoursLabel,
  isRunInCurrentShift,
  runBelongsToPreviousShift,
} from '../utils/shiftHandoverCheck';

type CellState = 'ok' | 'fail' | 'pending' | 'stopped';

interface RowNote {
  text: string;
  time: string;
}

const DAY_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const NIGHT_HOURS = [19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6];

const NOTES_STORAGE_KEY = 'schivo_hourly_notes_v1';

function extractRunHour(completedAt: string, tsMs: number | null): number | null {
  if (tsMs !== null) {
    return new Date(tsMs).getHours();
  }
  const match = completedAt.match(/(\d{1,2}):\d{2}/);
  if (match) {
    const parsed = Number(match[1]);
    if (parsed >= 0 && parsed <= 23) return parsed;
  }
  return null;
}

function loadNotes(): Record<string, RowNote[]> {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, RowNote[]>;
  } catch {
    // Ignore storage read errors
  }
  return {};
}

interface HourlyComplianceBoardProps {
  departmentFilter?: SupervisionDepartmentFilter;
}

export const HourlyComplianceBoard: React.FC<HourlyComplianceBoardProps> = ({
  departmentFilter = 'Toda la Planta',
}) => {
  const { assets: allAssets, auditRuns: allAuditRuns, findings: allFindings } = useGemba();

  const assets = useMemo(
    () =>
      departmentFilter === 'Toda la Planta'
        ? allAssets
        : allAssets.filter((a) => (a.department ?? 'Maquinado') === departmentFilter),
    [allAssets, departmentFilter]
  );
  const auditRuns = useMemo(
    () =>
      departmentFilter === 'Toda la Planta'
        ? allAuditRuns
        : allAuditRuns.filter((r) => (r.department ?? 'Maquinado') === departmentFilter),
    [allAuditRuns, departmentFilter]
  );
  const findings = useMemo(
    () =>
      departmentFilter === 'Toda la Planta'
        ? allFindings
        : allFindings.filter((f) => (f.department ?? 'Maquinado') === departmentFilter),
    [allFindings, departmentFilter]
  );
  const [notesByAsset, setNotesByAsset] = useState<Record<string, RowNote[]>>(loadNotes);
  const [activeNoteAssetId, setActiveNoteAssetId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const [nowMinuteTick, setNowMinuteTick] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    const id = window.setInterval(() => setNowMinuteTick(Math.floor(Date.now() / 60000)), 60000);
    return () => window.clearInterval(id);
  }, []);

  const currentNow = useMemo(() => new Date(nowMinuteTick * 60000), [nowMinuteTick]);
  const liveShift: ShiftName = getCurrentShiftBounds(currentNow).shift;
  const [selectedShift, setSelectedShift] = useState<ShiftName>(liveShift);
  const prevLiveShiftRef = React.useRef<ShiftName>(liveShift);
  useEffect(() => {
    if (prevLiveShiftRef.current !== liveShift) {
      prevLiveShiftRef.current = liveShift;
      setSelectedShift(liveShift);
    }
  }, [liveShift]);

  const shiftHourNumbers = useMemo(
    () => (selectedShift === 'Turno Día' ? DAY_HOURS : NIGHT_HOURS),
    [selectedShift]
  );
  const SHIFT_HOURS = useMemo(
    () => shiftHourNumbers.map((h) => `${String(h).padStart(2, '0')}:00`),
    [shiftHourNumbers]
  );

  useEffect(() => {
    setNoteDraft('');
    if (!activeNoteAssetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveNoteAssetId(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeNoteAssetId]);

  const boardRows = useMemo(() => {
    const now = currentNow;
    const { start: liveShiftStart, end: liveShiftEnd } = getCurrentShiftBounds(now);
    const viewingLiveShift = selectedShift === liveShift;

    // For non-live shift view, inspect the previous 12h shift window (+ late-exit grace)
    const shiftStart = viewingLiveShift
      ? liveShiftStart
      : new Date(liveShiftStart.getTime() - 12 * 60 * 60 * 1000);
    const shiftEnd = viewingLiveShift ? liveShiftEnd : liveShiftStart;

    const targetShiftRuns = auditRuns.filter((r) => {
      if (viewingLiveShift) return isRunInCurrentShift(r, now);
      return runBelongsToPreviousShift(r, selectedShift, now);
    });

    return assets.map((asset) => {
      const stopped = isAssetStopped(asset);
      const assetShiftRuns = targetShiftRuns.filter((r) => r.assetId === asset.id);
      const assetOpenFindings = findings.filter(
        (f) => f.assetId === asset.id && f.status !== 'Resuelto'
      );
      const faultDesc = stopped ? getAssetActiveFaultText(asset, assetOpenFindings) : undefined;

      const cells: CellState[] = shiftHourNumbers.map((slotHour, slotIdx) => {
        if (stopped && viewingLiveShift) {
          return 'stopped';
        }
        const runsInSlot = assetShiftRuns.filter((r) => {
          const runHour = extractRunHour(r.completedAt, getRunTimestampMs(r));
          if (runHour === slotHour) return true;
          // Attribute late-exit grace runs (first 2h after shift end) to the final slot of the shift
          if (!viewingLiveShift && slotIdx === shiftHourNumbers.length - 1 && runHour !== null) {
            const graceHours = selectedShift === 'Turno Noche' ? [7, 8] : [19, 20];
            if (graceHours.includes(runHour)) return true;
          }
          return false;
        });

        if (runsInSlot.length > 0) {
          const hadFailures = runsInSlot.some((r) => r.noCumpleCount > 0 || r.score < 92);
          return hadFailures ? 'fail' : 'ok';
        }

        // If an open finding was created in this hour slot during the inspected shift, mark fail
        const findingInSlot = assetOpenFindings.some((f) => {
          const ts = f.createdAtIso ? Date.parse(f.createdAtIso) : NaN;
          if (!Number.isNaN(ts) && ts >= shiftStart.getTime() && ts < shiftEnd.getTime()) {
            return new Date(ts).getHours() === slotHour;
          }
          return false;
        });

        if (findingInSlot) return 'fail';
        return stopped ? 'stopped' : 'pending';
      });

      return { asset, cells, stopped, faultDesc };
    });
  }, [assets, auditRuns, findings, shiftHourNumbers, selectedShift, liveShift, currentNow]);

  const hourlyTotals = useMemo(() => {
    return SHIFT_HOURS.map((_, hIdx) => {
      let ok = 0;
      let fail = 0;
      let evaluable = 0;
      boardRows.forEach((row) => {
        if (row.cells[hIdx] === 'stopped') return;
        evaluable += 1;
        if (row.cells[hIdx] === 'ok') ok += 1;
        else if (row.cells[hIdx] === 'fail') fail += 1;
      });
      return { ok, fail, total: evaluable };
    });
  }, [boardRows, SHIFT_HOURS]);

  const activeAsset = assets.find((a) => a.id === activeNoteAssetId) ?? null;

  const saveQuickNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNoteAssetId || !noteDraft.trim()) return;
    const now = new Date();
    const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const next = {
      ...notesByAsset,
      [activeNoteAssetId]: [
        { text: noteDraft.trim(), time: stamp },
        ...(notesByAsset[activeNoteAssetId] ?? []),
      ],
    };
    setNotesByAsset(next);
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
    setNoteDraft('');
  };

  return (
    <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Tablero Visual de Cumplimiento — Hora por Hora
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {selectedShift === liveShift ? 'Turno activo en planta' : 'Turno anterior'} ·{' '}
              {getShiftHoursLabel(selectedShift)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Shift Toggle (Turno Día | Turno Noche) */}
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-0.5">
              {(['Turno Día', 'Turno Noche'] as ShiftName[]).map((sh) => {
                const isSelected = selectedShift === sh;
                const isLive = sh === liveShift;
                return (
                  <button
                    key={sh}
                    type="button"
                    onClick={() => setSelectedShift(sh)}
                    className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {sh === 'Turno Día' ? (
                      <Sun className="w-3.5 h-3.5 text-amber-500" />
                    ) : (
                      <Moon className="w-3.5 h-3.5 text-sky-500" />
                    )}
                    <span>{sh}</span>
                    {isLive && (
                      <span
                        title="Turno actual en planta"
                        className="w-1.5 h-1.5 rounded-full bg-[#84B819]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                Cumplido
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                Desviación
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 dark:bg-slate-700" />
                Pendiente
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-800" />
                Detenida (Exenta)
              </span>
            </div>
          </div>
        </div>

        {/* Compact Color-Block Matrix */}
        {boardRows.length === 0 ? (
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 py-8 px-4 text-center">
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Sin máquinas registradas todavía. El tablero hora por hora se llenará conforme agregues equipos en Admin.
            </p>
          </div>
        ) : (
        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full min-w-[820px] border-separate border-spacing-1.5">
            <thead>
              <tr>
                <th className="text-left text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-1.5 pr-2 w-44">
                  Estación / Equipo
                </th>
                {SHIFT_HOURS.map((hr) => (
                  <th
                    key={hr}
                    className="text-center text-xs font-extrabold text-[#0E2A47] dark:text-slate-300 pb-1.5"
                  >
                    {hr}
                  </th>
                ))}
                <th className="text-center text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-1.5 w-16">
                  Notas
                </th>
              </tr>
            </thead>
            <tbody>
              {boardRows.map(({ asset, cells, stopped, faultDesc }) => {
                const countNotes = (notesByAsset[asset.id] ?? []).length;
                return (
                  <tr key={asset.id}>
                    <td className="pr-2 py-0.5">
                      <div className="font-mono text-[11px] font-extrabold text-[#2E75B6] dark:text-cyan-400 leading-none">
                        {asset.code}
                      </div>
                      <div className="text-xs font-bold text-[#0E2A47] dark:text-slate-200 truncate max-w-44 mt-0.5">
                        {asset.name}
                      </div>
                      {stopped && faultDesc && (
                        <div
                          title={`${
                            isAssetInWarmup(asset)
                              ? 'En Warm-Up'
                              : isAssetPlantStopped(asset)
                                ? 'Paro eléctrico'
                                : 'Detenida por falla'
                          }: ${faultDesc}`}
                          className={`text-[10px] font-bold truncate max-w-44 mt-0.5 ${
                            isAssetInWarmup(asset)
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {isAssetInWarmup(asset)
                            ? `En Warm-Up: ${faultDesc}`
                            : isAssetPlantStopped(asset)
                              ? 'Paro por falla eléctrica'
                              : `Detenida por falla: ${faultDesc}`}
                        </div>
                      )}
                    </td>
                    {stopped && cells.every((c) => c === 'stopped') ? (
                      <td colSpan={SHIFT_HOURS.length} className="p-0">
                        <div
                          title={`${
                            isAssetInWarmup(asset)
                              ? 'En Warm-Up'
                              : isAssetPlantStopped(asset)
                                ? 'Paro por falla eléctrica'
                                : 'Detenida por falla'
                          }: ${faultDesc ?? 'Fuera de servicio'} (Exenta de TPM)`}
                          className={`h-9 px-3 rounded-lg border flex items-center justify-between gap-2 text-[11px] font-bold ${
                            isAssetInWarmup(asset)
                              ? 'bg-amber-950/85 border-amber-500/60 text-amber-100'
                              : 'bg-rose-950/90 dark:bg-rose-950/80 border-rose-500/50 text-rose-100'
                          }`}
                        >
                          <span className="truncate">
                            {isAssetInWarmup(asset)
                              ? `En Warm-Up: ${faultDesc}`
                              : isAssetPlantStopped(asset)
                                ? `Paro por falla eléctrica: ${faultDesc}`
                                : `Detenida por falla: ${faultDesc}`}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shrink-0 ${
                              isAssetInWarmup(asset)
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            Exenta de TPM
                          </span>
                        </div>
                      </td>
                    ) : (
                      cells.map((st, idx) => (
                        <td key={`${asset.id}-${idx}`} className="p-0">
                          <div
                            title={`${asset.code} · ${SHIFT_HOURS[idx]}: ${
                              st === 'ok'
                                ? 'Cumplido'
                                : st === 'fail'
                                  ? 'Falla / Desviación'
                                  : st === 'stopped'
                                    ? `Detenida por falla: ${faultDesc ?? 'Exenta de TPM'}`
                                    : 'Pendiente'
                            }`}
                            className={`h-9 rounded-lg flex items-center justify-center text-[11px] font-black transition-transform hover:scale-[1.03] ${
                              st === 'ok'
                                ? 'bg-[#74B85B] text-white'
                                : st === 'fail'
                                  ? 'bg-[#E05252] text-white'
                                  : st === 'stopped'
                                    ? 'bg-rose-900/85 text-rose-100'
                                    : 'bg-[#CBD5E1] text-slate-600 dark:bg-slate-600 dark:text-slate-200'
                            }`}
                          >
                            {st === 'ok' ? 'OK' : st === 'fail' ? '!' : st === 'stopped' ? 'PARO' : '—'}
                          </div>
                        </td>
                      ))
                    )}
                    <td className="text-center">
                      <button
                        type="button"
                        onClick={() => setActiveNoteAssetId(asset.id)}
                        title={`Agregar o ver notas de ${asset.code}`}
                        className="relative w-10 h-9 mx-auto rounded-lg bg-[#4F7CAC] hover:bg-[#3e6691] text-white font-extrabold flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4 stroke-[3]" />
                        {countNotes > 0 && (
                          <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-[#0E2A47] text-white text-[9px] font-black flex items-center justify-center">
                            {countNotes}
                          </span>
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* TOTAL Footer Row */}
            <tfoot>
              <tr>
                <td className="pt-2 pr-2">
                  <div className="rounded-lg bg-[#0E2A47] dark:bg-slate-800 text-white px-3 py-2 text-xs font-black tracking-wider">
                    TOTAL
                  </div>
                </td>
                {hourlyTotals.map((tot, idx) => {
                  const hasFail = tot.fail > 0;
                  const isPendingOnly = tot.ok === 0 && tot.fail === 0;
                  return (
                    <td key={`tot-${idx}`} className="pt-2">
                      <div
                        className={`rounded-lg py-2 text-center text-xs font-black ${
                          isPendingOnly
                            ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            : hasFail
                              ? 'bg-[#E05252]/15 text-[#E05252] border border-[#E05252]/40'
                              : 'bg-[#74B85B]/15 text-[#3e7d2a] dark:text-[#74B85B] border border-[#74B85B]/40'
                        }`}
                      >
                        {isPendingOnly ? '—' : `${tot.ok}/${tot.total}`}
                      </div>
                    </td>
                  );
                })}
                <td className="pt-2 text-center">
                  <span className="inline-flex items-center justify-center w-10 h-8 rounded-lg bg-[#C2D6E2] dark:bg-slate-800 text-[#0E2A47] dark:text-slate-200 text-xs font-black">
                    {boardRows.reduce(
                      (acc, row) => acc + (notesByAsset[row.asset.id]?.length ?? 0),
                      0
                    )}
                  </span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        )}

      {/* Quick Note Modal */}
      {activeAsset && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveNoteAssetId(null)}
        >
          <div
            className="max-w-md w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <MessageSquarePlus className="w-4 h-4 text-[#92C020]" />
                <div>
                  <h4 className="text-sm font-bold tracking-tight">Notas Rápidas — {activeAsset.code}</h4>
                  <p className="text-xs text-slate-400">{activeAsset.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveNoteAssetId(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <form onSubmit={saveQuickNote} className="space-y-3">
                <textarea
                  rows={3}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Escribe una nota de cambio de turno, ajuste o comentario de hora..."
                  className="w-full rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none resize-none"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm cursor-pointer transition-colors"
                >
                  Guardar Nota en Bitácora
                </button>
              </form>

              <div className="space-y-2 max-h-48 overflow-y-auto">
                {(notesByAsset[activeAsset.id] ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-2">
                    Sin notas registradas para esta estación en el turno.
                  </p>
                ) : (
                  (notesByAsset[activeAsset.id] ?? []).map((note, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3 text-xs"
                    >
                      <span className="font-mono font-semibold text-[#0E2A47] dark:text-sky-400">
                        {note.time} HRS
                      </span>
                      <p className="text-slate-700 dark:text-slate-200 mt-1">{note.text}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

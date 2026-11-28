import React, { useEffect, useMemo, useState } from 'react';
import { MessageSquarePlus, Plus, X } from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import type { SupervisionDepartmentFilter } from '../types/database';
import {
  getCurrentShiftBounds,
  getRunTimestampMs,
  getShiftHoursLabel,
  isRunInCurrentShift,
} from '../utils/shiftHandoverCheck';

type CellState = 'ok' | 'fail' | 'pending';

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

  const isDayNow = new Date().getHours() >= 7 && new Date().getHours() < 19;
  const shiftHourNumbers = useMemo(() => (isDayNow ? DAY_HOURS : NIGHT_HOURS), [isDayNow]);
  const SHIFT_HOURS = useMemo(
    () => shiftHourNumbers.map((h) => `${String(h).padStart(2, '0')}:00`),
    [shiftHourNumbers]
  );

  useEffect(() => {
    if (!activeNoteAssetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveNoteAssetId(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeNoteAssetId]);

  const boardRows = useMemo(() => {
    const now = new Date();
    const { start: shiftStart, end: shiftEnd } = getCurrentShiftBounds(now);
    const currentShiftRuns = auditRuns.filter((r) => isRunInCurrentShift(r, now));

    return assets.slice(0, 8).map((asset) => {
      const assetShiftRuns = currentShiftRuns.filter((r) => r.assetId === asset.id);
      const assetOpenFindings = findings.filter(
        (f) => f.assetId === asset.id && f.status !== 'Resuelto'
      );

      const cells: CellState[] = shiftHourNumbers.map((slotHour) => {
        const runsInSlot = assetShiftRuns.filter((r) => {
          const runHour = extractRunHour(r.completedAt, getRunTimestampMs(r));
          return runHour === slotHour;
        });

        if (runsInSlot.length > 0) {
          const hadFailures = runsInSlot.some((r) => r.noCumpleCount > 0 || r.score < 92);
          return hadFailures ? 'fail' : 'ok';
        }

        // If an open finding was created in this hour slot during the current shift, mark fail
        const findingInSlot = assetOpenFindings.some((f) => {
          const ts = f.createdAtIso ? Date.parse(f.createdAtIso) : NaN;
          if (!Number.isNaN(ts) && ts >= shiftStart.getTime() && ts < shiftEnd.getTime()) {
            return new Date(ts).getHours() === slotHour;
          }
          return false;
        });

        if (findingInSlot) return 'fail';
        return 'pending';
      });

      return { asset, cells };
    });
  }, [assets, auditRuns, findings, shiftHourNumbers]);

  const hourlyTotals = useMemo(() => {
    return SHIFT_HOURS.map((_, hIdx) => {
      let ok = 0;
      let fail = 0;
      boardRows.forEach((row) => {
        if (row.cells[hIdx] === 'ok') ok += 1;
        else if (row.cells[hIdx] === 'fail') fail += 1;
      });
      return { ok, fail, total: boardRows.length };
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
    <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Top Accent Strip */}
      <div className="h-1.5 bg-[#2E75B6]" />

      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
              Tablero Visual de Cumplimiento — Hora por Hora
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Control Andon en vivo ({getShiftHoursLabel(isDayNow ? 'Turno Día' : 'Turno Noche')}) por estación CNC basado en recorridos reales
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-[#74B85B]" />
              Cumplido
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-[#E05252]" />
              Falla / Desviación
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-[#CBD5E1] dark:bg-slate-600" />
              Pendiente
            </span>
          </div>
        </div>

        {/* Compact Color-Block Matrix */}
        {boardRows.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
            Sin máquinas registradas todavía. El tablero hora por hora se llenará conforme agregues equipos en Admin.
          </p>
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
              {boardRows.map(({ asset, cells }) => {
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
                    </td>
                    {cells.map((st, idx) => (
                      <td key={`${asset.id}-${idx}`} className="p-0">
                        <div
                          title={`${asset.code} · ${SHIFT_HOURS[idx]}: ${
                            st === 'ok'
                              ? 'Cumplido'
                              : st === 'fail'
                                ? 'Falla / Desviación'
                                : 'Pendiente'
                          }`}
                          className={`h-9 rounded-lg flex items-center justify-center text-[11px] font-black transition-transform hover:scale-[1.03] ${
                            st === 'ok'
                              ? 'bg-[#74B85B] text-white'
                              : st === 'fail'
                                ? 'bg-[#E05252] text-white'
                                : 'bg-[#CBD5E1] text-slate-600 dark:bg-slate-600 dark:text-slate-200'
                          }`}
                        >
                          {st === 'ok' ? 'OK' : st === 'fail' ? '!' : '—'}
                        </div>
                      </td>
                    ))}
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
      </div>

      {/* Quick Note Modal */}
      {activeAsset && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveNoteAssetId(null)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#4F7CAC] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-5 h-5" />
                <div>
                  <h4 className="text-sm font-extrabold">Notas Rápidas — {activeAsset.code}</h4>
                  <p className="text-[11px] text-white/85">{activeAsset.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveNoteAssetId(null)}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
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
                  className="w-full rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-[#4F7CAC] px-3.5 py-2.5 text-sm text-[#0E2A47] dark:text-white outline-none resize-none"
                />
                <button
                  type="submit"
                  className="w-full min-h-12 rounded-xl bg-[#4F7CAC] hover:bg-[#3f6792] text-white font-extrabold text-sm cursor-pointer"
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
                      className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs"
                    >
                      <span className="font-mono font-extrabold text-[#4F7CAC]">{note.time} HRS</span>
                      <p className="text-[#0E2A47] dark:text-slate-200 mt-1">{note.text}</p>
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

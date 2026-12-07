import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileDown,
  FileSpreadsheet,
  Filter,
  Loader2,
  Moon,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  SQDCP_FPY_TARGET_PCT,
  SQDCP_SAFETY_TARGET,
  buildSqdcpSlotKey,
  formatSqdcpDowntime,
  formatSqdcpFpy,
  type Asset,
  type SqdcpLog,
  type SqdcpPeriodMode,
} from '../types/database';
import {
  SPANISH_MONTH_NAMES,
  addDaysYmd,
  buildSingleDayColumn,
  buildSqdcpLogLookup,
  computeSqdcpPeriodSummary,
  formatLongDateEs,
  formatShortDateDm,
  getCurrentOperationalShiftInfo,
  getMondayOfWeekYmd,
  getMonthWeekBlocks,
  getWeekDaysFromMonday,
  sortSqdcpMachines,
  type SqdcpDayColumn,
} from '../utils/sqdcpUtils';
import { exportSqdcpToExcel, exportSqdcpToPdf } from '../utils/sqdcpExporter';

interface SqdcpSupervisionViewProps {
  machines: Asset[];
  onEditSlot?: (machineId: string, workDate: string, shift: 'Día' | 'Noche') => void;
}

interface SqdcpMatrixTableProps {
  machine: Asset;
  titleBadge: string;
  days: SqdcpDayColumn[];
  logLookup: Map<string, SqdcpLog>;
  onEditSlot?: (machineId: string, workDate: string, shift: 'Día' | 'Noche') => void;
}

const SqdcpMatrixTable: React.FC<SqdcpMatrixTableProps> = ({
  machine,
  titleBadge,
  days,
  logLookup,
  onEditSlot,
}) => {
  const getLog = (day: SqdcpDayColumn, shift: 'Día' | 'Noche'): SqdcpLog | undefined =>
    logLookup.get(buildSqdcpSlotKey(machine.id, day.date, shift));

  const renderSlotBtn = (
    day: SqdcpDayColumn,
    shift: 'Día' | 'Noche',
    content: React.ReactNode,
    className: string
  ) => (
    <td
      key={`${day.date}-${shift}`}
      onClick={() => onEditSlot?.(machine.id, day.date, shift)}
      title={onEditSlot ? `Editar ${machine.name} · ${day.dayName} ${day.shortDate} (Turno ${shift})` : undefined}
      className={`border border-slate-200 dark:border-slate-800 px-1.5 py-2 text-center font-mono text-xs transition-colors ${
        onEditSlot ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-[#2E75B6]' : ''
      } ${!day.inSelectedMonth ? 'opacity-45 bg-slate-50/60 dark:bg-slate-900/40' : ''} ${className}`}
    >
      {content}
    </td>
  );

  return (
    <div className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Official Floor Board Header */}
      <div className="bg-[#0E2A47] px-4 py-3 text-white flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#92C020]">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
            TABLERO DE GESTIÓN DIARIA — SQDCP
          </h3>
          <p className="text-[11px] text-slate-300 mt-0.5">{titleBadge}</p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-white/10 border border-white/15">
          <span className="text-[11px] uppercase tracking-wider text-slate-300">MÁQUINA:</span>
          <span className="text-sm font-black text-[#92C020]">{machine.name}</span>
        </div>
      </div>

      {/* Main Matrix Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[780px]">
          <thead>
            <tr className="bg-[#153B63] text-white text-[11px]">
              <th
                rowSpan={2}
                className="border border-slate-600/50 px-2.5 py-2 text-center font-bold w-28"
              >
                Categoría
              </th>
              <th
                rowSpan={2}
                className="border border-slate-600/50 px-3 py-2 text-left font-bold min-w-[175px]"
              >
                Indicador
              </th>
              <th
                rowSpan={2}
                className="border border-slate-600/50 px-2 py-2 text-center font-bold w-14"
              >
                Meta
              </th>
              {days.map((day) => (
                <th
                  key={day.date}
                  colSpan={2}
                  className={`border border-slate-600/50 px-1.5 py-1.5 text-center font-bold ${
                    !day.inSelectedMonth ? 'opacity-55' : ''
                  }`}
                >
                  <div className="text-xs font-black">
                    {days.length === 1 ? day.dayName : day.shortLetter}
                  </div>
                  <div className="text-[10px] font-mono text-sky-200 font-normal">
                    {day.shortDate}
                  </div>
                </th>
              ))}
            </tr>
            <tr className="bg-slate-100 dark:bg-slate-900/90 text-slate-700 dark:text-slate-300 text-[10.5px]">
              {days.map((day) => (
                <React.Fragment key={`${day.date}-shifts`}>
                  <th className="border border-slate-200 dark:border-slate-800 px-1 py-1 text-center font-bold">
                    Día
                  </th>
                  <th className="border border-slate-200 dark:border-slate-800 px-1 py-1 text-center font-bold">
                    Noche
                  </th>
                </React.Fragment>
              ))}
            </tr>
          </thead>

          <tbody>
            {/* Subrow: No Emp */}
            <tr className="bg-slate-100/80 dark:bg-slate-900/60">
              <td
                colSpan={3}
                className="border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-right text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
              >
                No Emp
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-emp`}>
                  {renderSlotBtn(
                    day,
                    'Día',
                    getLog(day, 'Día')?.employeeNumber ?? '-',
                    'font-bold text-slate-700 dark:text-slate-200 bg-slate-50/70 dark:bg-slate-900/40'
                  )}
                  {renderSlotBtn(
                    day,
                    'Noche',
                    getLog(day, 'Noche')?.employeeNumber ?? '-',
                    'font-bold text-slate-700 dark:text-slate-200 bg-slate-50/70 dark:bg-slate-900/40'
                  )}
                </React.Fragment>
              ))}
            </tr>

            {/* S - Safety */}
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-center font-bold text-xs bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
                S - Safety
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Zero Incidentes registrables
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                0
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-s`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    if (!log) {
                      return renderSlotBtn(day, sh, '-', 'text-slate-400');
                    }
                    const pass = log.safetyIncidents <= SQDCP_SAFETY_TARGET;
                    return renderSlotBtn(
                      day,
                      sh,
                      log.safetyIncidents,
                      pass
                        ? 'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 font-bold'
                        : 'bg-rose-100/90 dark:bg-rose-500/25 text-rose-800 dark:text-rose-200 font-black'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>

            {/* Q - Quality */}
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-center font-bold text-xs bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300">
                Q - Quality
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Calidad en proceso FPY
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                98%
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-q`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    if (!log || log.fpyQualityPct === null) {
                      return renderSlotBtn(day, sh, '-', 'text-slate-400');
                    }
                    const pass = log.fpyQualityPct >= SQDCP_FPY_TARGET_PCT;
                    return renderSlotBtn(
                      day,
                      sh,
                      formatSqdcpFpy(log.fpyQualityPct),
                      pass
                        ? 'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 font-bold'
                        : 'bg-rose-100/90 dark:bg-rose-500/25 text-rose-800 dark:text-rose-200 font-black'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>

            {/* D - Delivery (Pallet 1 & 2) */}
            <tr>
              <td
                rowSpan={2}
                className="border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-center font-bold text-xs bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
              >
                D - Delivery
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Pallet 1
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs bg-slate-50 dark:bg-slate-900/50 text-slate-400">
                -
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-d1`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    return renderSlotBtn(
                      day,
                      sh,
                      log ? log.pallet1Pieces : '-',
                      log ? 'text-slate-900 dark:text-white font-semibold' : 'text-slate-400'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Pallet 2
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs bg-slate-50 dark:bg-slate-900/50 text-slate-400">
                -
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-d2`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    const hasVal = log && log.pallet2Pieces !== null;
                    return renderSlotBtn(
                      day,
                      sh,
                      hasVal ? log.pallet2Pieces : '-',
                      hasVal ? 'text-slate-900 dark:text-white font-semibold' : 'text-slate-400'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>

            {/* C - Cost (SCRAP P1, SCRAP P2, Tiempo Muerto P1, Tiempo Muerto P2) */}
            <tr>
              <td
                rowSpan={4}
                className="border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-center font-bold text-xs bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300"
              >
                C - Cost
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                SCRAP Pallet 1
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                0
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-cs1`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    if (!log) return renderSlotBtn(day, sh, '-', 'text-slate-400');
                    return renderSlotBtn(
                      day,
                      sh,
                      log.pallet1Scrap,
                      log.pallet1Scrap > 0
                        ? 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 font-bold'
                        : 'text-slate-700 dark:text-slate-300'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                SCRAP Pallet 2
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                0
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-cs2`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    if (!log || log.pallet2Scrap === null) {
                      return renderSlotBtn(day, sh, '-', 'text-slate-400');
                    }
                    return renderSlotBtn(
                      day,
                      sh,
                      log.pallet2Scrap,
                      log.pallet2Scrap > 0
                        ? 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 font-bold'
                        : 'text-slate-700 dark:text-slate-300'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Tiempo Muerto Pallet 1
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                0
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-ct1`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    return renderSlotBtn(
                      day,
                      sh,
                      log ? formatSqdcpDowntime(log.pallet1DowntimeMinutes) : '-',
                      log && log.pallet1DowntimeMinutes > 0
                        ? 'text-amber-800 dark:text-amber-300 font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Tiempo Muerto Pallet 2
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200">
                0
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-ct2`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    const hasVal = log && log.pallet2DowntimeMinutes !== null;
                    return renderSlotBtn(
                      day,
                      sh,
                      hasVal ? formatSqdcpDowntime(log.pallet2DowntimeMinutes) : '-',
                      hasVal && (log.pallet2DowntimeMinutes ?? 0) > 0
                        ? 'text-amber-800 dark:text-amber-300 font-semibold'
                        : 'text-slate-400'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>

            {/* P - People */}
            <tr>
              <td className="border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-center font-bold text-xs bg-violet-50 dark:bg-violet-950/40 text-violet-800 dark:text-violet-300">
                P - People
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Asistencia
              </td>
              <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs font-bold bg-slate-50 dark:bg-slate-900/50 text-emerald-700 dark:text-emerald-300">
                ✓
              </td>
              {days.map((day) => (
                <React.Fragment key={`${day.date}-p`}>
                  {(['Día', 'Noche'] as const).map((sh) => {
                    const log = getLog(day, sh);
                    if (!log) return renderSlotBtn(day, sh, '-', 'text-slate-400');
                    return renderSlotBtn(
                      day,
                      sh,
                      log.attendance ? '✓' : '✗',
                      log.attendance
                        ? 'bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-black'
                        : 'bg-rose-100/80 dark:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-black'
                    );
                  })}
                </React.Fragment>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {/* Lower Block: Notas / Acciones ordered by day (Lunes .. Domingo) split by Día / Noche */}
      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
        <div className="px-4 py-2.5 bg-slate-100/90 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Notas / Acciones
          </h4>
          {onEditSlot && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Toca cualquier celda para capturar o ajustar el turno
            </span>
          )}
        </div>
        <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
          {days.map((day) => {
            const logD = getLog(day, 'Día');
            const logN = getLog(day, 'Noche');
            return (
              <div
                key={`notes-${day.date}`}
                className={`grid grid-cols-1 md:grid-cols-12 text-xs ${
                  !day.inSelectedMonth ? 'opacity-50' : ''
                }`}
              >
                <div className="md:col-span-2 px-4 py-2.5 bg-white/60 dark:bg-slate-900/40 font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between md:block border-b md:border-b-0 md:border-r border-slate-200/80 dark:border-slate-800">
                  <span>{day.dayName}</span>
                  <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400 md:block">
                    {day.shortDate}
                  </span>
                </div>
                <div className="md:col-span-5 px-4 py-2.5 border-b md:border-b-0 md:border-r border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-0.5">
                    <Sun className="w-3 h-3" />
                    Día {logD ? `(${logD.employeeNumber})` : ''}
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {logD?.notesActions || <span className="text-slate-400">—</span>}
                  </p>
                </div>
                <div className="md:col-span-5 px-4 py-2.5">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400 mb-0.5">
                    <Moon className="w-3 h-3" />
                    Noche {logN ? `(${logN.employeeNumber})` : ''}
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {logN?.notesActions || <span className="text-slate-400">—</span>}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const SqdcpSupervisionView: React.FC<SqdcpSupervisionViewProps> = ({
  machines,
  onEditSlot,
}) => {
  const { user } = useAuth();
  const { sqdcpLogs } = useGemba();

  const sortedMachines = useMemo(() => sortSqdcpMachines(machines), [machines]);
  const todayYmd = useMemo(() => getCurrentOperationalShiftInfo().workDate, []);
  const initialDateObj = useMemo(() => new Date(), []);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(
    () => sortedMachines[0]?.id ?? ''
  );
  const [periodMode, setPeriodMode] = useState<SqdcpPeriodMode>('semanal');
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [selectedWeekMonday, setSelectedWeekMonday] = useState<string>(() =>
    getMondayOfWeekYmd(todayYmd)
  );
  const [selectedYear, setSelectedYear] = useState<number>(initialDateObj.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(initialDateObj.getMonth() + 1);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);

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

  const logLookup = useMemo(() => buildSqdcpLogLookup(sqdcpLogs), [sqdcpLogs]);

  const dailyColumns = useMemo(() => [buildSingleDayColumn(selectedDate)], [selectedDate]);
  const weeklyColumns = useMemo(
    () => getWeekDaysFromMonday(selectedWeekMonday),
    [selectedWeekMonday]
  );
  const monthWeekBlocks = useMemo(
    () => getMonthWeekBlocks(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  // Period KPI summary for currently visible selection
  const periodSummary = useMemo(() => {
    if (!selectedMachine) return computeSqdcpPeriodSummary([]);
    if (periodMode === 'diario') {
      const logs: SqdcpLog[] = [];
      const d = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, selectedDate, 'Día'));
      const n = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, selectedDate, 'Noche'));
      if (d) logs.push(d);
      if (n) logs.push(n);
      return computeSqdcpPeriodSummary(logs);
    }
    if (periodMode === 'semanal') {
      const logs: SqdcpLog[] = [];
      for (const day of weeklyColumns) {
        const d = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, day.date, 'Día'));
        const n = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, day.date, 'Noche'));
        if (d) logs.push(d);
        if (n) logs.push(n);
      }
      return computeSqdcpPeriodSummary(logs);
    }
    const prefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-`;
    const mLogs = sqdcpLogs.filter(
      (l) => l.machineId === selectedMachine.id && l.workDate.startsWith(prefix)
    );
    return computeSqdcpPeriodSummary(mLogs);
  }, [
    selectedMachine,
    periodMode,
    selectedDate,
    weeklyColumns,
    selectedYear,
    selectedMonth,
    logLookup,
    sqdcpLogs,
  ]);

  const handleExportExcel = async () => {
    if (!selectedMachine || exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportSqdcpToExcel({
        machine: selectedMachine,
        periodMode,
        selectedDate,
        selectedWeekMonday,
        selectedYear,
        selectedMonth,
        logs: sqdcpLogs,
        exportedBy: user ? `${user.name} (#${user.employeeNumber})` : undefined,
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    if (!selectedMachine || exportingPdf) return;
    setExportingPdf(true);
    try {
      exportSqdcpToPdf({
        machine: selectedMachine,
        periodMode,
        selectedDate,
        selectedWeekMonday,
        selectedYear,
        selectedMonth,
        logs: sqdcpLogs,
        exportedBy: user ? `${user.name} (#${user.employeeNumber})` : undefined,
      });
    } finally {
      window.setTimeout(() => setExportingPdf(false), 300);
    }
  };

  const yearsOptions = useMemo(() => {
    const cur = new Date().getFullYear();
    return [cur - 1, cur, cur + 1];
  }, []);

  return (
    <div className="space-y-5">
      {/* FILTER BAR + EXPORT BUTTONS */}
      <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Filtros del Tablero SQDCP
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!selectedMachine || exportingExcel}
              className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
            >
              {exportingExcel ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              <span>Exportar Excel (.xlsx)</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!selectedMachine || exportingPdf}
              className="h-10 px-3.5 rounded-xl bg-[#0E2A47] hover:bg-[#153B63] dark:bg-[#2E75B6] dark:hover:bg-[#3886CE] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
            >
              {exportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>Exportar PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          {/* Mandatory Machine Selector */}
          <div className="lg:col-span-5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              Máquina (Obligatorio)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {sortedMachines.map((m) => {
                const active = m.id === selectedMachineId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMachineId(m.id)}
                    className={`h-9 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#0E2A47] text-white border-[#0E2A47] dark:bg-[#92C020] dark:text-slate-950 dark:border-[#92C020]'
                        : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    {m.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mandatory Period Mode Selector */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              Periodo (Obligatorio)
            </label>
            <div className="grid grid-cols-3 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
              {(['diario', 'semanal', 'mensual'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPeriodMode(mode)}
                  className={`h-8 rounded-lg text-xs font-bold capitalize transition-all cursor-pointer ${
                    periodMode === mode
                      ? 'bg-white dark:bg-[#0E2A47] text-[#0E2A47] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mode === 'diario' ? 'Diario' : mode === 'semanal' ? 'Semanal' : 'Mensual'}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Period Picker */}
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              {periodMode === 'diario'
                ? 'Fecha seleccionada'
                : periodMode === 'semanal'
                  ? 'Semana (Lunes – Domingo)'
                  : 'Mes y Año'}
            </label>

            {periodMode === 'diario' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDate((d) => addDaysYmd(d, -1))}
                  className="w-9 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Día anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                  className="flex-1 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setSelectedDate((d) => addDaysYmd(d, 1))}
                  className="w-9 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Día siguiente"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {periodMode === 'semanal' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedWeekMonday((w) => addDaysYmd(w, -7))}
                  className="w-9 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Semana anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex-1 relative">
                  <input
                    type="date"
                    value={selectedWeekMonday}
                    onChange={(e) =>
                      e.target.value && setSelectedWeekMonday(getMondayOfWeekYmd(e.target.value))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedWeekMonday((w) => addDaysYmd(w, 7))}
                  className="w-9 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Semana siguiente"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {periodMode === 'mensual' && (
              <div className="grid grid-cols-5 gap-2">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="col-span-3 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white"
                >
                  {SPANISH_MONTH_NAMES.map((name, idx) => (
                    <option key={name} value={idx + 1}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="col-span-2 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-slate-900 dark:text-white"
                >
                  {yearsOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* PERIOD KPI SUMMARY STRIP */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Turnos Capturados
          </p>
          <p className="font-mono text-2xl font-black text-slate-900 dark:text-white mt-1">
            {periodSummary.shiftsCaptured}
          </p>
        </div>

        <div
          className={`rounded-xl border p-3.5 ${
            periodSummary.totalSafetyIncidents === 0
              ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60'
              : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-700'
          }`}
        >
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            S · Incidentes (Meta 0)
          </p>
          <p
            className={`font-mono text-2xl font-black mt-1 ${
              periodSummary.totalSafetyIncidents === 0
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {periodSummary.totalSafetyIncidents}
          </p>
        </div>

        <div
          className={`rounded-xl border p-3.5 ${
            periodSummary.weightedFpyPct === null
              ? 'bg-white dark:bg-[#0F1928] border-slate-200/90 dark:border-slate-800'
              : periodSummary.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
                ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60'
                : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-700'
          }`}
        >
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Q · FPY (Meta 98%)
          </p>
          <p
            className={`font-mono text-2xl font-black mt-1 ${
              periodSummary.weightedFpyPct === null
                ? 'text-slate-400'
                : periodSummary.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {formatSqdcpFpy(periodSummary.weightedFpyPct)}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            D · Piezas Totales
          </p>
          <p className="font-mono text-2xl font-black text-slate-900 dark:text-white mt-1">
            {periodSummary.totalPieces}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            C · SCRAP Total
          </p>
          <p
            className={`font-mono text-2xl font-black mt-1 ${
              periodSummary.totalScrap > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {periodSummary.totalScrap}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-3.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            C · Tiempo Muerto
          </p>
          <p className="font-mono text-xl font-black text-amber-700 dark:text-amber-300 mt-1.5">
            {formatSqdcpDowntime(periodSummary.totalDowntimeMinutes)}
          </p>
        </div>
      </section>

      {/* OFFICIAL TABLE PREVIEW */}
      {!selectedMachine ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
          Selecciona una máquina para visualizar el Tablero SQDCP.
        </div>
      ) : periodMode === 'diario' ? (
        <SqdcpMatrixTable
          machine={selectedMachine}
          titleBadge={`Vista Diaria · ${formatLongDateEs(selectedDate)}`}
          days={dailyColumns}
          logLookup={logLookup}
          onEditSlot={onEditSlot}
        />
      ) : periodMode === 'semanal' ? (
        <SqdcpMatrixTable
          machine={selectedMachine}
          titleBadge={`Vista Semanal · Lunes ${formatShortDateDm(weeklyColumns[0].date)} al Domingo ${formatShortDateDm(weeklyColumns[6].date)}`}
          days={weeklyColumns}
          logLookup={logLookup}
          onEditSlot={onEditSlot}
        />
      ) : (
        <div className="space-y-5">
          {/* Monthly Weekly Summary Block */}
          <div className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-[#0E2A47] text-white flex items-center justify-between border-b-2 border-[#92C020]">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#92C020]" />
                <h3 className="text-sm font-bold">
                  Resumen Mensual — {SPANISH_MONTH_NAMES[selectedMonth - 1]} {selectedYear} ({selectedMachine.name})
                </h3>
              </div>
              <span className="text-xs font-mono text-sky-200">
                Promedio FPY por turno: {formatSqdcpFpy(periodSummary.averageShiftFpyPct)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs min-w-[680px]">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                    <th className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-left font-bold">
                      Semana
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      Turnos
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      S · Inc.
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      D · Pallet 1
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      D · Pallet 2
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      C · SCRAP
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      Q · FPY
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      C · Tiempo Muerto
                    </th>
                    <th className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-bold">
                      P · Asist.
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {monthWeekBlocks.map((wb) => {
                    const wLogs: SqdcpLog[] = [];
                    for (const day of wb.days) {
                      if (!day.inSelectedMonth) continue;
                      const dLog = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, day.date, 'Día'));
                      const nLog = logLookup.get(buildSqdcpSlotKey(selectedMachine.id, day.date, 'Noche'));
                      if (dLog) wLogs.push(dLog);
                      if (nLog) wLogs.push(nLog);
                    }
                    const ws = computeSqdcpPeriodSummary(wLogs);
                    return (
                      <tr key={wb.mondayYmd} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="border border-slate-200 dark:border-slate-800 px-3 py-2 font-semibold text-slate-800 dark:text-slate-200">
                          {wb.label}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {ws.shiftsCaptured}
                        </td>
                        <td
                          className={`border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono font-bold ${
                            ws.shiftsCaptured === 0
                              ? 'text-slate-400'
                              : ws.totalSafetyIncidents === 0
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {ws.totalSafetyIncidents}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {ws.totalPallet1Pieces}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {ws.hasPallet2Data ? ws.totalPallet2Pieces : '-'}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {ws.totalScrap}
                        </td>
                        <td
                          className={`border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono font-bold ${
                            ws.weightedFpyPct === null
                              ? 'text-slate-400'
                              : ws.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {formatSqdcpFpy(ws.weightedFpyPct)}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {formatSqdcpDowntime(ws.totalDowntimeMinutes)}
                        </td>
                        <td className="border border-slate-200 dark:border-slate-800 px-2 py-2 text-center font-mono">
                          {ws.attendanceCount}/{ws.shiftsCaptured}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-100 dark:bg-slate-900/90 font-bold">
                    <td className="border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-slate-900 dark:text-white">
                      TOTAL / PROMEDIO {SPANISH_MONTH_NAMES[selectedMonth - 1].toUpperCase()}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.shiftsCaptured}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.totalSafetyIncidents}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.totalPallet1Pieces}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.hasPallet2Data ? periodSummary.totalPallet2Pieces : '-'}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.totalScrap}
                    </td>
                    <td
                      className={`border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono ${
                        periodSummary.weightedFpyPct === null
                          ? 'text-slate-400'
                          : periodSummary.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
                            ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                            : 'bg-rose-100 dark:bg-rose-500/25 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {formatSqdcpFpy(periodSummary.weightedFpyPct)}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {formatSqdcpDowntime(periodSummary.totalDowntimeMinutes)}
                    </td>
                    <td className="border border-slate-200 dark:border-slate-800 px-2 py-2.5 text-center font-mono">
                      {periodSummary.attendanceCount}/{periodSummary.shiftsCaptured}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Individual Week Boards for the Selected Month */}
          {monthWeekBlocks.map((wb) => (
            <SqdcpMatrixTable
              key={wb.mondayYmd}
              machine={selectedMachine}
              titleBadge={`${SPANISH_MONTH_NAMES[selectedMonth - 1]} ${selectedYear} · ${wb.label}`}
              days={wb.days}
              logLookup={logLookup}
              onEditSlot={onEditSlot}
            />
          ))}
        </div>
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardEdit,
  CloudOff,
  LayoutGrid,
  Table2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import { SqdcpCaptureForm } from '../components/SqdcpCaptureForm';
import { SqdcpSupervisionView } from '../components/SqdcpSupervisionView';
import {
  SQDCP_FPY_TARGET_PCT,
  formatSqdcpDowntime,
  formatSqdcpFpy,
  normalizeSqdcpEmployeeTag,
  type SqdcpShift,
} from '../types/database';
import { sortSqdcpMachines } from '../utils/sqdcpUtils';

type SqdcpTab = 'captura' | 'tablero';

export const SqdcpBoard: React.FC = () => {
  const { user, isSupervisor, isSuperAdmin, activeDepartment } = useAuth();
  const { assets, sqdcpLogs, pendingSqdcpLogsCount } = useGemba();

  const [activeTab, setActiveTab] = useState<SqdcpTab>(() =>
    isSupervisor ? 'tablero' : 'captura'
  );
  const [editTarget, setEditTarget] = useState<{
    machineId?: string;
    workDate?: string;
    shift?: SqdcpShift;
  }>({});

  const targetDepartment = isSuperAdmin ? activeDepartment : user?.department ?? 'Maquinado';

  const scopedMachines = useMemo(() => {
    const deptMachines = assets.filter(
      (a) => a.isActive !== false && (a.department ?? 'Maquinado') === targetDepartment
    );
    // Fallback to Maquinado machines if super_admin is viewing a department without machines yet
    const list =
      deptMachines.length > 0
        ? deptMachines
        : assets.filter((a) => a.isActive !== false && (a.department ?? 'Maquinado') === 'Maquinado');
    return sortSqdcpMachines(list);
  }, [assets, targetDepartment]);

  const machineNameById = useMemo(
    () => new Map(assets.map((a) => [a.id, a.name])),
    [assets]
  );

  // Recent submissions by this operator (for quick visual peace-of-mind on shop floor)
  const myRecentLogs = useMemo(() => {
    if (!user) return [];
    const myTag = normalizeSqdcpEmployeeTag(user.employeeNumber).toLowerCase();
    return sqdcpLogs
      .filter((l) => l.employeeNumber.toLowerCase() === myTag)
      .slice(0, 6);
  }, [sqdcpLogs, user]);

  const handleEditSlotFromBoard = (
    machineId: string,
    workDate: string,
    shift: SqdcpShift
  ) => {
    setEditTarget({ machineId, workDate, shift });
    setActiveTab('captura');
  };

  return (
    <div className="space-y-5">
      {/* Top Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#0E2A47]/10 dark:bg-[#92C020]/15 text-[#0E2A47] dark:text-[#92C020] text-[11px] font-bold uppercase tracking-wider">
              <Table2 className="w-3.5 h-3.5" />
              Gestión Diaria · {targetDepartment}
            </span>
            {pendingSqdcpLogsCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 text-[11px] font-bold">
                <CloudOff className="w-3 h-3" />
                {pendingSqdcpLogsCount} pendiente(s) de sync
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1">
            Tablero de Gestión Diaria — SQDCP
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Seguridad · Calidad (FPY ≥ 98%) · Entrega · Costo (Scrap / TM) · Gente
          </p>
        </div>

        {/* Role-based View Switcher: Supervisors & Management see BOTH Tablero & Captura */}
        {isSupervisor && (
          <div className="inline-flex rounded-xl bg-white dark:bg-[#0F1928] p-1 border border-slate-200/90 dark:border-slate-800 shadow-sm self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setActiveTab('tablero')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'tablero'
                  ? 'bg-[#0E2A47] text-white dark:bg-[#92C020] dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span>Tablero Consolidado</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('captura')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'captura'
                  ? 'bg-[#0E2A47] text-white dark:bg-[#92C020] dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ClipboardEdit className="w-4 h-4" />
              <span>Captura de Turno</span>
            </button>
          </div>
        )}
      </div>

      {/* Main View */}
      {isSupervisor && activeTab === 'tablero' ? (
        <SqdcpSupervisionView
          machines={scopedMachines}
          onEditSlot={handleEditSlotFromBoard}
        />
      ) : (
        <div className="space-y-6">
          <SqdcpCaptureForm
            key={`${editTarget.machineId ?? ''}-${editTarget.workDate ?? ''}-${editTarget.shift ?? ''}`}
            machines={scopedMachines}
            initialMachineId={editTarget.machineId}
            initialWorkDate={editTarget.workDate}
            initialShift={editTarget.shift}
          />

          {/* Compact Recent Submissions Card for Operator Confirmation */}
          {myRecentLogs.length > 0 && (
            <section className="rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-sm">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                Tus capturas SQDCP recientes
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {myRecentLogs.map((log) => {
                  const mName = machineNameById.get(log.machineId) ?? log.machineId;
                  const totalPzs = log.pallet1Pieces + (log.pallet2Pieces ?? 0);
                  const totalScrap = log.pallet1Scrap + (log.pallet2Scrap ?? 0);
                  const totalDt = log.pallet1DowntimeMinutes + (log.pallet2DowntimeMinutes ?? 0);
                  const fpyOk =
                    log.fpyQualityPct !== null && log.fpyQualityPct >= SQDCP_FPY_TARGET_PCT;
                  return (
                    <button
                      key={log.slotKey}
                      type="button"
                      onClick={() =>
                        setEditTarget({
                          machineId: log.machineId,
                          workDate: log.workDate,
                          shift: log.shift,
                        })
                      }
                      className="text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-[#0E2A47] dark:hover:border-[#92C020] p-3.5 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {mName} · Turno {log.shift}
                        </span>
                        {log.synced ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <CloudOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {log.workDate}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold">
                          {totalPzs} pzs
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                          {totalScrap} scrap
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold ${
                            log.fpyQualityPct === null
                              ? 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              : fpyOk
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                                : 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                          }`}
                        >
                          FPY {formatSqdcpFpy(log.fpyQualityPct)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          TM: {formatSqdcpDowntime(totalDt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

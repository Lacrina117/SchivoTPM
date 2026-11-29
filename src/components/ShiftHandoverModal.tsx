import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  MapPin,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  acknowledgeShiftHandover,
  evaluatePreviousShiftHandover,
  filterAssetsAndRunsByHandoverScope,
  getUserHandoverScope,
  hasNextShiftEntered,
  markNextShiftEntered,
  shouldShowHandoverAlert,
} from '../utils/shiftHandoverCheck';

export const ShiftHandoverModal: React.FC = () => {
  const navigate = useNavigate();
  const { user, isSupervisor } = useAuth();
  const { isReady, assets, auditRuns, templates } = useGemba();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showCompliantToast, setShowCompliantToast] = useState(false);
  const [clockTick, setClockTick] = useState(() => Math.floor(Date.now() / 60000));

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Math.floor(Date.now() / 60000)), 60000);
    return () => window.clearInterval(id);
  }, []);

  const handoverScope = useMemo(() => getUserHandoverScope(user), [user]);

  const scopedData = useMemo(() => {
    if (!isReady || !user) return null;
    return filterAssetsAndRunsByHandoverScope(assets, auditRuns, handoverScope);
  }, [isReady, user, assets, auditRuns, handoverScope]);

  const report = useMemo(() => {
    if (!scopedData) return null;
    return evaluatePreviousShiftHandover(
      scopedData.scopedAssets,
      scopedData.scopedRuns,
      new Date(clockTick * 60000),
      templates
    );
  }, [scopedData, clockTick, templates]);

  // Register check-in scoped to the user's own (department, area)
  const nextShiftActive = useMemo(() => {
    if (!report || !user || !scopedData) return false;
    return hasNextShiftEntered(report.windowInfo, scopedData.scopedRuns, user, handoverScope);
  }, [report, user, scopedData, handoverScope]);

  useEffect(() => {
    if (!report || !user) return;
    if (user.shift === report.windowInfo.currentShift) {
      markNextShiftEntered(report.windowInfo, user, handoverScope);
    }
  }, [report, user, handoverScope]);

  useEffect(() => {
    if (!report || !user) return;

    // Alerts ONLY trigger once someone from the incoming/next shift in the SAME area has logged into the app
    if (!nextShiftActive) {
      setIsModalOpen(false);
      return;
    }

    // Regular outgoing-shift operators/supervisors should not be interrupted if their own shift hasn't transitioned
    const isIncomingShiftUser = user.shift === report.windowInfo.currentShift;
    if (!isIncomingShiftUser && !isSupervisor) {
      return;
    }

    if (!shouldShowHandoverAlert(report, user.employeeNumber, handoverScope)) return;

    if (report.omissions.length > 0) {
      setIsModalOpen(true);
      setShowCompliantToast(false);
    } else if (report.isFullyCompliant && isSupervisor) {
      acknowledgeShiftHandover(report, user.employeeNumber, handoverScope);
      setIsModalOpen(false);
      setShowCompliantToast(true);
      const timer = window.setTimeout(() => setShowCompliantToast(false), 6500);
      return () => window.clearTimeout(timer);
    }
  }, [report, user, isSupervisor, nextShiftActive, handoverScope]);

  if (!user || !report || !nextShiftActive) return null;

  const scopeBadgeLabel = handoverScope.area
    ? `${handoverScope.department ?? user.department} · Área ${handoverScope.area}`
    : handoverScope.department
      ? `Depto: ${handoverScope.department}`
      : 'Toda la Planta';

  const handleAcknowledgeAndClose = () => {
    acknowledgeShiftHandover(report, user.employeeNumber, handoverScope);
    setIsModalOpen(false);
  };

  const handlePrimaryAction = () => {
    acknowledgeShiftHandover(report, user.employeeNumber, handoverScope);
    setIsModalOpen(false);
    if (isSupervisor) {
      const params = new URLSearchParams({
        shift: report.windowInfo.previousShift,
        onlyMissed: '1',
      });
      if (handoverScope.area) {
        params.set('area', handoverScope.area);
      }
      navigate(`/supervision?${params.toString()}`);
    } else {
      navigate('/scan');
    }
  };

  return (
    <>
      {/* 100% Compliant Discreet Green Toast */}
      {showCompliantToast && isSupervisor && (
        <div className="fixed bottom-20 md:bottom-5 right-4 z-50 max-w-sm rounded-xl bg-emerald-600 text-white px-4 py-3 shadow-lg border border-emerald-500/50 flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <div className="text-xs sm:text-[13px] font-semibold leading-snug">
            Entrega de turno anterior ({scopeBadgeLabel}) completada al 100% (TPM y 5S)
          </div>
          <button
            type="button"
            onClick={() => setShowCompliantToast(false)}
            className="p-1 rounded-md bg-white/15 hover:bg-white/25 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Critical Shift Handover Non-Compliance Modal */}
      {isModalOpen && report.omissions.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="handover-alert-title"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
        >
          <div className="w-full max-w-2xl max-h-[90vh] rounded-xl bg-white dark:bg-[#0F1928] border border-rose-300 dark:border-rose-500/40 shadow-2xl overflow-hidden flex flex-col">
            {/* Red Alert Header */}
            <div className="px-5 py-4 sm:px-6 bg-rose-600 text-white flex items-start gap-3.5 shrink-0">
              <div className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
                <BellRing className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/15 text-white text-[11px] font-semibold">
                    <MapPin className="w-3 h-3" />
                    {scopeBadgeLabel}
                  </span>
                </div>
                <h2
                  id="handover-alert-title"
                  className="text-base sm:text-lg font-bold tracking-tight leading-snug"
                >
                  Alerta de Entrega de Turno — TPM no realizado
                </h2>
                <p className="text-xs sm:text-[13px] text-white/90 mt-0.5">
                  Ingreso de <strong>{report.windowInfo.currentShift}</strong>: omisiones detectadas del{' '}
                  <strong>{report.windowInfo.previousShiftLabel}</strong> ({report.omissions.length} de{' '}
                  {report.totalAssetsEvaluated} máquina
                  {report.totalAssetsEvaluated === 1 ? '' : 's'})
                </p>
              </div>
            </div>

            {/* Scrollable List of Omitted Machines */}
            <div className="p-4 sm:p-5 space-y-2.5 overflow-y-auto flex-1 bg-slate-50 dark:bg-slate-950/60">
              {report.omissions.map((item) => (
                <div
                  key={item.assetId}
                  className="rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-semibold text-[#0E2A47] dark:text-sky-400">
                        {item.assetCode}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                        <MapPin className="w-3 h-3" />
                        {item.area}
                      </span>
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight">
                      {item.assetName}
                    </h3>

                    <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        Responsable turno anterior:{' '}
                        <strong className="font-semibold text-slate-900 dark:text-white">
                          {item.responsibleName}
                          {item.employeeNumber ? ` (#${item.employeeNumber})` : ''}
                        </strong>
                      </span>
                    </p>
                  </div>

                  {/* Missing TPM / 5S Badges */}
                  <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0">
                    {item.missingTpm && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Falta TPM
                      </span>
                    )}
                    {item.missing5s && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px] font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Falta 5S
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer Action Buttons */}
            <div className="p-4 sm:p-5 bg-white dark:bg-[#0F1928] border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handlePrimaryAction}
                className="h-11 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{isSupervisor ? 'Ir al Panel de Supervisión' : 'Ir a Realizar TPM Ahora'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleAcknowledgeAndClose}
                className="h-11 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Enterado / Cerrar Alerta</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

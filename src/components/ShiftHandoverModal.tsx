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
  hasNextShiftEntered,
  markNextShiftEntered,
  shouldShowHandoverAlert,
} from '../utils/shiftHandoverCheck';

export const ShiftHandoverModal: React.FC = () => {
  const navigate = useNavigate();
  const { user, isSupervisor, isSuperAdmin } = useAuth();
  const { isReady, assets, auditRuns } = useGemba();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showCompliantToast, setShowCompliantToast] = useState(false);

  const scopedData = useMemo(() => {
    if (!isReady || !user) return null;
    const scopedAssets = isSuperAdmin
      ? assets
      : assets.filter((a) => (a.department ?? 'Maquinado') === (user.department ?? 'Maquinado'));
    const scopedRuns = isSuperAdmin
      ? auditRuns
      : auditRuns.filter((r) => (r.department ?? 'Maquinado') === (user.department ?? 'Maquinado'));
    return { scopedAssets, scopedRuns };
  }, [isReady, isSuperAdmin, user, assets, auditRuns]);

  const report = useMemo(() => {
    if (!scopedData) return null;
    return evaluatePreviousShiftHandover(scopedData.scopedAssets, scopedData.scopedRuns);
  }, [scopedData]);

  // Register check-in whenever ANY user (operator, supervisor, or admin) from the incoming/next shift enters
  const nextShiftActive = useMemo(() => {
    if (!report || !user || !scopedData) return false;
    return hasNextShiftEntered(report.windowInfo, scopedData.scopedRuns, user);
  }, [report, user, scopedData]);

  useEffect(() => {
    if (!report || !user) return;
    if (user.shift === report.windowInfo.currentShift) {
      markNextShiftEntered(report.windowInfo, user);
    }
  }, [report, user]);

  useEffect(() => {
    if (!report || !user) return;

    // Alerts ONLY trigger once someone from the incoming/next shift has logged into the app!
    // Outgoing-shift users wrapping up late TPMs near/after exit time will NOT see false alerts.
    if (!nextShiftActive) {
      setIsModalOpen(false);
      return;
    }

    // Regular outgoing-shift operators/supervisors should not be interrupted if their own shift hasn't transitioned
    const isIncomingShiftUser = user.shift === report.windowInfo.currentShift;
    if (!isIncomingShiftUser && !isSupervisor) {
      return;
    }

    if (!shouldShowHandoverAlert(report, user.employeeNumber)) return;

    if (report.omissions.length > 0) {
      setIsModalOpen(true);
      setShowCompliantToast(false);
    } else if (report.isFullyCompliant && isSupervisor) {
      acknowledgeShiftHandover(report, user.employeeNumber);
      setIsModalOpen(false);
      setShowCompliantToast(true);
      const timer = window.setTimeout(() => setShowCompliantToast(false), 6500);
      return () => window.clearTimeout(timer);
    }
  }, [report, user, isSupervisor, nextShiftActive]);

  if (!user || !report || !nextShiftActive) return null;

  const handleAcknowledgeAndClose = () => {
    acknowledgeShiftHandover(report, user.employeeNumber);
    setIsModalOpen(false);
  };

  const handlePrimaryAction = () => {
    acknowledgeShiftHandover(report, user.employeeNumber);
    setIsModalOpen(false);
    if (isSupervisor) {
      const params = new URLSearchParams({
        shift: report.windowInfo.previousShift,
        onlyMissed: '1',
      });
      navigate(`/supervision?${params.toString()}`);
    } else {
      navigate('/scan');
    }
  };

  return (
    <>
      {/* 100% Compliant Discreet Green Toast (Supervisors/Admins only, bottom-right) */}
      {showCompliantToast && isSupervisor && (
        <div className="fixed bottom-20 md:bottom-5 right-4 z-50 max-w-sm rounded-2xl bg-[#74B85B] text-white px-4 py-3 shadow-xl border border-white/25 flex items-center gap-3">
          <CheckCircle2 className="w-6 h-6 shrink-0" />
          <div className="text-xs sm:text-sm font-extrabold leading-snug">
            Entrega de turno anterior completada al 100% (TPM y 5S)
          </div>
          <button
            type="button"
            onClick={() => setShowCompliantToast(false)}
            className="p-1 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Critical Shift Handover Non-Compliance Modal (Triggered for ANY incoming-shift user) */}
      {isModalOpen && report.omissions.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="handover-alert-title"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
        >
          <div className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#E05252] shadow-2xl overflow-hidden flex flex-col">
            {/* Red Alert Header (#E05252) */}
            <div className="px-5 py-4 sm:px-6 sm:py-5 bg-[#E05252] text-white flex items-start gap-3.5 shrink-0">
              <div className="w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
                <BellRing className="w-7 h-7 animate-bounce" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="handover-alert-title"
                  className="text-base sm:text-lg font-black uppercase tracking-wide leading-tight"
                >
                  ALERTA DE ENTREGA DE TURNO — TPM NO REALIZADO
                </h2>
                <p className="text-xs sm:text-sm text-white/95 font-semibold mt-1">
                  Ingreso de <strong>{report.windowInfo.currentShift}</strong>: omisiones detectadas del{' '}
                  <strong>{report.windowInfo.previousShiftLabel}</strong> ({report.omissions.length} de{' '}
                  {report.totalAssetsEvaluated} máquina
                  {report.totalAssetsEvaluated === 1 ? '' : 's'})
                </p>
              </div>
            </div>

            {/* Scrollable List of Omitted Machines */}
            <div className="p-4 sm:p-6 space-y-3 overflow-y-auto flex-1 bg-[#ECEFF1] dark:bg-slate-950">
              {report.omissions.map((item) => (
                <div
                  key={item.assetId}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-[#E05252]/40 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black text-[#2E75B6] dark:text-cyan-400">
                        {item.assetCode}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                        <MapPin className="w-3.5 h-3.5 text-[#2E75B6]" />
                        {item.area}
                      </span>
                    </div>

                    <h3 className="text-base sm:text-lg font-black text-[#0E2A47] dark:text-white leading-tight">
                      {item.assetName}
                    </h3>

                    <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-[#4F7CAC] shrink-0" />
                      <span>
                        Responsable turno anterior:{' '}
                        <strong className="text-[#0E2A47] dark:text-white">
                          {item.responsibleName}
                          {item.employeeNumber ? ` (#${item.employeeNumber})` : ''}
                        </strong>
                      </span>
                    </p>
                  </div>

                  {/* Missing TPM / 5S Red Badges */}
                  <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0">
                    {item.missingTpm && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E05252] text-white text-xs font-black uppercase tracking-wide shadow-xs">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Falta TPM
                      </span>
                    )}
                    {item.missing5s && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E05252]/15 border border-[#E05252] text-[#b52b2b] dark:text-red-300 text-xs font-black uppercase tracking-wide">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Falta 5S
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer Tactile Action Buttons */}
            <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
              <button
                type="button"
                onClick={handlePrimaryAction}
                className="min-h-14 px-5 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#2E75B6] dark:hover:bg-[#235d94] text-white font-black text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{isSupervisor ? 'Ir al Panel de Supervisión' : 'Ir a Realizar TPM Ahora'}</span>
                <ArrowRight className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={handleAcknowledgeAndClose}
                className="min-h-14 px-5 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer"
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

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  CloudOff,
  FileCheck2,
  FileDown,
  OctagonAlert,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { CURRENT_OPERATOR } from '../data/mockData';
import type { AnswerStatus, AuditAnswer, AuditRun, Finding, Severity } from '../types';
import { VoiceInput } from '../components/VoiceInput';
import { PhotoCapture } from '../components/PhotoCapture';
import { exportAuditRunToPdf } from '../utils/reportExporter';

function formatElapsed(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const SEVERITY_OPTIONS: {
  value: Severity;
  title: string;
  subtitle: string;
  activeClass: string;
}[] = [
  {
    value: 'Leve',
    title: 'Leve',
    subtitle: 'Seguimiento',
    activeClass: 'bg-[#4F7CAC] border-[#4F7CAC] text-white',
  },
  {
    value: 'Media',
    title: 'Media',
    subtitle: 'Requiere Mantenimiento',
    activeClass: 'bg-[#F59E0B] border-[#F59E0B] text-[#0E2A47]',
  },
  {
    value: 'Critica',
    title: 'Crítica',
    subtitle: 'Detiene Máquina',
    activeClass: 'bg-[#E05252] border-[#E05252] text-white',
  },
];

export const AuditExecution: React.FC = () => {
  const { assetId, templateId } = useParams<{ assetId: string; templateId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { assets, templates, recordAuditRun, isOnline } = useGemba();

  const asset = useMemo(
    () => (assetId ? assets.find((a) => a.id === assetId) ?? null : null),
    [assets, assetId]
  );
  const template = useMemo(() => {
    if (templateId) {
      const exact = templates.find((t) => t.id === templateId);
      if (exact) return exact;
    }
    if (asset?.defaultTemplateId) {
      const byAssetDefault = templates.find((t) => t.id === asset.defaultTemplateId);
      if (byAssetDefault) return byAssetDefault;
    }
    if (asset) {
      const generalForArea = templates.find(
        (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(asset.area)
      );
      if (generalForArea) return generalForArea;
    }
    return null;
  }, [templates, templateId, asset]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answersMap, setAnswersMap] = useState<Record<string, AuditAnswer>>({});
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [startedAtLabel, setStartedAtLabel] = useState(() => {
    const now = new Date();
    return `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [completedSummary, setCompletedSummary] = useState<{
    run: AuditRun;
    createdFindings: Finding[];
  } | null>(null);

  const draftStorageKey = `schivo_audit_draft_v1_${assetId ?? 'none'}_${templateId ?? 'default'}`;

  // Restore any in-progress draft when navigating/reloading so operator answers are never lost
  useEffect(() => {
    const now = new Date();
    const defaultStart = `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setValidationError(null);
    setCompletedSummary(null);
    try {
      const raw = localStorage.getItem(draftStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          currentIndex?: number;
          answersMap?: Record<string, AuditAnswer>;
          startedAtLabel?: string;
          savedAt?: number;
        };
        // Only restore drafts saved within the last 12 hours
        if (parsed && parsed.savedAt && Date.now() - parsed.savedAt < 12 * 60 * 60 * 1000) {
          setCurrentIndex(typeof parsed.currentIndex === 'number' ? parsed.currentIndex : 0);
          setAnswersMap(parsed.answersMap ?? {});
          setStartedAtLabel(parsed.startedAtLabel || defaultStart);
          setElapsedSeconds(0);
          return;
        }
      }
    } catch {
      // Ignore corrupt draft storage
    }
    setCurrentIndex(0);
    setAnswersMap({});
    setElapsedSeconds(0);
    setStartedAtLabel(defaultStart);
  }, [draftStorageKey]);

  // Auto-save in-progress answers so a sudden browser reload or camera backgrounding never loses work
  useEffect(() => {
    if (completedSummary) return;
    if (Object.keys(answersMap).length === 0) return;
    try {
      localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          currentIndex,
          answersMap,
          startedAtLabel,
          savedAt: Date.now(),
        })
      );
    } catch {
      // Ignore quota errors (e.g. if many large photos in draft)
    }
  }, [draftStorageKey, currentIndex, answersMap, startedAtLabel, completedSummary]);

  useEffect(() => {
    if (completedSummary) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [completedSummary]);

  const items = template?.items ?? [];
  const totalItems = items.length;
  const currentItem = items[currentIndex];
  const currentAnswer = currentItem ? answersMap[currentItem.id] : undefined;

  const answeredCount = Object.keys(answersMap).length;
  const progressPercent = totalItems > 0 ? Math.round(((currentIndex + 1) / totalItems) * 100) : 0;

  const topStripColor =
    !template || template.category === 'TPM' || template.category === '5S'
      ? 'bg-[#92C020]'
      : template.category === 'LPA'
        ? 'bg-[#2E75B6]'
        : 'bg-[#F59E0B]';

  const selectStatus = (status: AnswerStatus) => {
    if (!currentItem) return;
    setValidationError(null);

    setAnswersMap((prev) => {
      const existing = prev[currentItem.id];
      const next: AuditAnswer = {
        itemId: currentItem.id,
        status,
        comment: status === 'NO_CUMPLE' ? existing?.comment ?? '' : undefined,
        severity:
          status === 'NO_CUMPLE'
            ? existing?.severity ?? (currentItem.criticalSafety ? 'Critica' : 'Media')
            : undefined,
        photoDataUrl: status === 'NO_CUMPLE' ? existing?.photoDataUrl : undefined,
        answeredAt: new Date().toISOString(),
      };
      return { ...prev, [currentItem.id]: next };
    });
  };

  const updateCurrentFailureField = (
    patch: Partial<Pick<AuditAnswer, 'comment' | 'severity' | 'photoDataUrl'>>
  ) => {
    if (!currentItem) return;
    setValidationError(null);
    setAnswersMap((prev) => {
      const existing = prev[currentItem.id] ?? {
        itemId: currentItem.id,
        status: 'NO_CUMPLE' as const,
        severity: 'Media' as const,
        answeredAt: new Date().toISOString(),
      };
      return {
        ...prev,
        [currentItem.id]: {
          ...existing,
          ...patch,
          status: 'NO_CUMPLE',
        },
      };
    });
  };

  const getAnswerValidationError = (answer?: AuditAnswer): string | null => {
    if (!answer) {
      return 'Selecciona CUMPLE, NO CUMPLE o N/A antes de continuar.';
    }
    if (answer.status === 'NO_CUMPLE') {
      if (!answer.comment || answer.comment.trim().length < 5) {
        return 'Describe o dicta la falla (mínimo 5 caracteres) para generar el ticket.';
      }
      if (!answer.severity) {
        return 'Selecciona la severidad de la falla.';
      }
      if (!answer.photoDataUrl) {
        return 'La fotografía de evidencia es obligatoria cuando se marca NO CUMPLE.';
      }
    }
    return null;
  };

  const validateCurrentStep = (): boolean => {
    const err = getAnswerValidationError(currentAnswer);
    if (err) {
      setValidationError(err);
      return false;
    }
    setValidationError(null);
    return true;
  };

  const handleNext = () => {
    if (!validateCurrentStep()) return;
    if (currentIndex < totalItems - 1) {
      setCurrentIndex((prev) => prev + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      void handleFinishAudit();
    }
  };

  const handlePrevious = () => {
    setValidationError(null);
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleFinishAudit = async () => {
    if (isSaving || !validateCurrentStep()) return;

    // Validate ALL items (guards against jumping past incomplete NO_CUMPLE steps via step pills)
    for (let idx = 0; idx < items.length; idx += 1) {
      const ans = answersMap[items[idx].id];
      const err = getAnswerValidationError(ans);
      if (err) {
        setCurrentIndex(idx);
        setValidationError(`Punto ${idx + 1} de ${totalItems}: ${err}`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }

    const orderedAnswers = items.map((it) => answersMap[it.id]);
    const cumpleCount = orderedAnswers.filter((a) => a.status === 'CUMPLE').length;
    const noCumpleCount = orderedAnswers.filter((a) => a.status === 'NO_CUMPLE').length;
    const naCount = orderedAnswers.filter((a) => a.status === 'NA').length;
    const evaluable = cumpleCount + noCumpleCount;
    const score = evaluable > 0 ? Math.round((cumpleCount / evaluable) * 100) : 100;

    const now = new Date();
    const completedAt = `Hoy ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    if (!asset || !template) return;

    setIsSaving(true);
    try {
      const { savedRun, createdFindings } = await recordAuditRun({
        assetId: asset.id,
        assetCode: asset.code,
        assetName: asset.name,
        area: asset.area,
        department: asset.department ?? user?.department ?? 'Maquinado',
        templateId: template.id,
        templateName: template.name,
        category: template.category,
        operatorName: user?.name ?? CURRENT_OPERATOR.name,
        operatorEmployeeNumber: user?.employeeNumber ?? '1001',
        shift: user?.shiftHours ?? CURRENT_OPERATOR.shift,
        startedAt: startedAtLabel,
        completedAt,
        durationSeconds: elapsedSeconds,
        score,
        cumpleCount,
        noCumpleCount,
        naCount,
        answers: orderedAnswers,
      });

      try {
        localStorage.removeItem(draftStorageKey);
      } catch {
        // Ignore storage cleanup errors
      }
      setCompletedSummary({ run: savedRun, createdFindings });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setIsSaving(false);
    }
  };

  if (!asset || !template || items.length === 0) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-8 text-center space-y-4">
        <AlertTriangle className="w-12 h-12 text-[#F59E0B] mx-auto" />
        <h1 className="text-xl font-black text-[#0E2A47] dark:text-white">
          {!asset
            ? 'Máquina no encontrada'
            : `${asset.name} aún no tiene pasos TPM configurados`}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          El Supervisor / Líder debe configurar los puntos a revisar (TPM / 5S) de esta máquina desde el apartado de Administración.
        </p>
        <div className="flex flex-wrap justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => navigate('/scan')}
            className="min-h-12 px-5 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm cursor-pointer"
          >
            Volver a Seleccionar Máquina
          </button>
        </div>
      </div>
    );
  }

  if (completedSummary) {
    const { run, createdFindings } = completedSummary;
    const hasCriticalStop = createdFindings.some((f) => f.severity === 'Critica');
    const scoreColor =
      run.score >= 92
        ? 'text-[#3f7c2a] dark:text-[#74B85B]'
        : run.score >= 80
          ? 'text-[#b45309] dark:text-[#F59E0B]'
          : 'text-[#E05252]';

    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className={`h-2 ${hasCriticalStop ? 'bg-[#E05252]' : 'bg-[#92C020]'}`} />
          <div className="p-6 sm:p-8 text-center space-y-4">
            <div
              className={`w-16 h-16 mx-auto rounded-2xl border flex items-center justify-center ${
                hasCriticalStop
                  ? 'bg-[#E05252]/15 border-[#E05252]/40 text-[#E05252]'
                  : 'bg-[#74B85B]/15 border-[#74B85B]/40 text-[#3f7c2a] dark:text-[#74B85B]'
              }`}
            >
              {hasCriticalStop ? (
                <OctagonAlert className="w-9 h-9" />
              ) : (
                <FileCheck2 className="w-9 h-9" />
              )}
            </div>

            <div>
              <p className="text-xs font-extrabold uppercase tracking-widest text-[#2E75B6] dark:text-cyan-400">
                TPM Enviado y Registrado · {run.id}
              </p>
              <h1 className="text-2xl sm:text-3xl font-black text-[#0E2A47] dark:text-white mt-1">
                {asset.code} — {asset.name}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{template.name}</p>
              <p className="text-xs font-bold text-[#2b6318] dark:text-[#98db7f] mt-1.5">
                Realizado por: {run.operatorName}{' '}
                {run.operatorEmployeeNumber ? `(#${run.operatorEmployeeNumber})` : ''} · {run.completedAt}
              </p>
            </div>

            <div className="py-3">
              <span className={`text-6xl font-black tracking-tight ${scoreColor}`}>
                {run.score}%
              </span>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Calificación de Cumplimiento · Tiempo total:{' '}
                <strong className="text-[#0E2A47] dark:text-slate-200 font-mono">
                  {formatElapsed(run.durationSeconds)}
                </strong>
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 max-w-md mx-auto">
              <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B]/40 p-3">
                <p className="text-2xl font-black text-[#336b20] dark:text-[#74B85B]">
                  {run.cumpleCount}
                </p>
                <p className="text-xs font-bold text-[#336b20] dark:text-[#98db7f]">Cumple</p>
              </div>
              <div className="rounded-xl bg-[#E05252]/15 border border-[#E05252]/40 p-3">
                <p className="text-2xl font-black text-[#b52b2b] dark:text-[#E05252]">
                  {run.noCumpleCount}
                </p>
                <p className="text-xs font-bold text-[#b52b2b] dark:text-red-300">No Cumple</p>
              </div>
              <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-800 border border-slate-300 dark:border-slate-700 p-3">
                <p className="text-2xl font-black text-[#0E2A47] dark:text-slate-200">
                  {run.naCount}
                </p>
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">N/A</p>
              </div>
            </div>

            <div className="pt-2 flex justify-center">
              {run.synced ? (
                <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#74B85B]/15 border border-[#74B85B]/40 text-[#2b6318] dark:text-[#98db7f] text-xs sm:text-sm font-extrabold">
                  <CheckCircle2 className="w-4 h-4" />
                  Resultado sincronizado correctamente
                </span>
              ) : (
                <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300 text-xs sm:text-sm font-extrabold">
                  <CloudOff className="w-4 h-4" />
                  Guardado en IndexedDB (Pendiente de sincronizar al recuperar señal)
                </span>
              )}
            </div>
          </div>
        </div>

        {createdFindings.length > 0 && (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-[#0E2A47] dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#E05252]" />
                Tarjetas Rojas Generadas ({createdFindings.length})
              </h2>
              {hasCriticalStop && (
                <span className="px-2.5 py-1 rounded-lg bg-[#E05252] text-white text-xs font-black">
                  MÁQUINA EN PARO
                </span>
              )}
            </div>
            <div className="space-y-2.5">
              {createdFindings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                        {f.id}
                      </span>
                      <span className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
                        {f.itemTitle}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                      {f.description}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold shrink-0 text-white ${
                      f.severity === 'Critica'
                        ? 'bg-[#E05252]'
                        : f.severity === 'Media'
                          ? 'bg-[#F59E0B] text-[#0E2A47]'
                          : 'bg-[#4F7CAC]'
                    }`}
                  >
                    {f.severity}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => void exportAuditRunToPdf(run, template)}
            className="min-h-14 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FileDown className="w-5 h-5" />
            <span>Exportar PDF</span>
          </button>
          <button
            type="button"
            onClick={() => navigate(createdFindings.length > 0 ? '/tickets' : '/scan')}
            className="min-h-14 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm sm:text-base cursor-pointer transition-colors"
          >
            {createdFindings.length > 0 ? 'Ver Tickets Creados' : 'Escanear Otra Máquina'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="min-h-14 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-white font-extrabold text-sm sm:text-base cursor-pointer transition-colors"
          >
            Volver al Inicio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Top Checklist Header: Asset + Progress + Stopwatch */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className={`h-2 ${topStripColor}`} />
        <div className="p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => navigate('/scan')}
                  className="inline-flex items-center gap-1 text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Cambiar equipo
                </button>
                <span className="text-slate-400">•</span>
                <span className="font-mono text-xs font-extrabold text-[#0E2A47] dark:text-white">
                  {asset.code}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#C2D6E2] dark:bg-slate-800 text-[11px] font-extrabold text-[#0E2A47] dark:text-slate-200">
                  {template.category}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-black text-[#0E2A47] dark:text-white mt-1">
                {asset.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {template.name}
              </p>
            </div>

            <div className="flex flex-col items-end shrink-0">
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-200 font-mono text-sm font-extrabold">
                <Clock className="w-4 h-4 text-[#2E75B6]" />
                <span>{formatElapsed(elapsedSeconds)}</span>
              </div>
              {!isOnline && (
                <span className="text-[11px] font-bold text-[#b45309] dark:text-amber-400 mt-1">
                  Guardado offline
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs sm:text-sm font-extrabold">
              <span className="text-[#2E75B6] dark:text-cyan-400">
                Punto {currentIndex + 1} de {totalItems}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {answeredCount}/{totalItems} respondidos ({progressPercent}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#2E75B6] rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto py-1">
              {items.map((item, idx) => {
                const ans = answersMap[item.id];
                const isActive = idx === currentIndex;
                let colorClass =
                  'bg-[#ECEFF1] text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
                if (ans?.status === 'CUMPLE') {
                  colorClass = 'bg-[#74B85B] text-white border-[#74B85B]';
                } else if (ans?.status === 'NO_CUMPLE') {
                  colorClass = 'bg-[#E05252] text-white border-[#E05252]';
                } else if (ans?.status === 'NA') {
                  colorClass = 'bg-slate-500 text-white border-slate-500';
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setValidationError(null);
                      setCurrentIndex(idx);
                    }}
                    className={`min-w-10 h-10 rounded-xl border text-sm font-extrabold transition-all shrink-0 cursor-pointer ${colorClass} ${
                      isActive
                        ? 'ring-2 ring-[#2E75B6] ring-offset-1 ring-offset-white dark:ring-offset-slate-900'
                        : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Active Question Card */}
      {currentItem && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="px-3 py-1 rounded-lg bg-[#C2D6E2] dark:bg-slate-800 text-[#0E2A47] dark:text-cyan-300 text-xs font-extrabold uppercase tracking-wider">
              {currentItem.categoryTag}
            </span>
            {currentItem.criticalSafety && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#E05252]/15 border border-[#E05252]/40 text-[#b52b2b] dark:text-red-300 text-xs font-black">
                <ShieldAlert className="w-4 h-4" />
                PUNTO CRÍTICO DE SEGURIDAD
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            <h2 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-white leading-snug">
              {currentItem.order}. {currentItem.title}
            </h2>
            <p className="text-base sm:text-lg text-slate-700 dark:text-slate-200 leading-relaxed">
              {currentItem.question}
            </p>
          </div>

          <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#2E75B6] dark:text-cyan-400">
              Criterio de Aceptación (Estándar Técnico / Visual)
            </p>
            <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
              {currentItem.acceptanceCriteria}
            </p>
          </div>

          {/* 3 Giant Tablet-First Tactile Action Buttons (Side-by-side on Tablet so zero scrolling needed) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <button
              type="button"
              onClick={() => selectStatus('CUMPLE')}
              className={`w-full min-h-16 md:min-h-20 px-5 rounded-xl border-2 font-black text-base sm:text-lg flex items-center justify-center gap-3 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'CUMPLE'
                  ? 'bg-[#74B85B] border-[#5f9e48] text-white shadow-md'
                  : 'bg-[#74B85B]/12 border-[#74B85B]/50 text-[#2b6318] dark:text-[#74B85B] hover:bg-[#74B85B]/20'
              }`}
            >
              <Check className="w-6 h-6 stroke-[3]" />
              <span>CUMPLE</span>
            </button>

            <button
              type="button"
              onClick={() => selectStatus('NO_CUMPLE')}
              className={`w-full min-h-16 md:min-h-20 px-5 rounded-xl border-2 font-black text-base sm:text-lg flex items-center justify-center gap-3 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'NO_CUMPLE'
                  ? 'bg-[#E05252] border-[#c43d3d] text-white shadow-md'
                  : 'bg-[#E05252]/12 border-[#E05252]/50 text-[#b52b2b] dark:text-red-300 hover:bg-[#E05252]/20'
              }`}
            >
              <X className="w-6 h-6 stroke-[3]" />
              <span>NO CUMPLE</span>
            </button>

            <button
              type="button"
              onClick={() => selectStatus('NA')}
              className={`w-full min-h-14 md:min-h-20 px-5 rounded-xl border-2 font-extrabold text-base flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'NA'
                  ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-slate-200 dark:text-slate-950'
                  : 'bg-[#ECEFF1] border-slate-300 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/70 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <Ban className="w-5 h-5" />
              <span>N/A</span>
            </button>
          </div>

          {/* Smart NO CUMPLE Panel */}
          {currentAnswer?.status === 'NO_CUMPLE' && (
            <div className="mt-4 rounded-xl bg-[#ECEFF1]/70 dark:bg-slate-950 border-2 border-[#E05252]/60 p-4 sm:p-5 space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-300 dark:border-slate-800 pb-3">
                <AlertTriangle className="w-5 h-5 text-[#E05252] shrink-0" />
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#0E2A47] dark:text-white">
                    Registro de Tarjeta Roja y Evidencia Obligatoria
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Dicta la falla por voz y adjunta foto comprimida (&lt;150 KB).
                  </p>
                </div>
              </div>

              <VoiceInput
                key={`voice-${currentItem.id}`}
                value={currentAnswer.comment ?? ''}
                onChange={(text) => updateCurrentFailureField({ comment: text })}
              />

              <div className="space-y-2.5">
                <span className="text-sm font-extrabold text-[#0E2A47] dark:text-slate-200 block">
                  Nivel de Severidad <span className="text-[#E05252]">*</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {SEVERITY_OPTIONS.map((opt) => {
                    const selected = currentAnswer.severity === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateCurrentFailureField({ severity: opt.value })}
                        className={`min-h-14 px-3.5 py-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                          selected
                            ? opt.activeClass
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-[#0E2A47] dark:text-slate-300'
                        }`}
                      >
                        <p className="font-extrabold text-sm">{opt.title}</p>
                        <p className="text-xs opacity-85">{opt.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <PhotoCapture
                key={`photo-${currentItem.id}`}
                photoDataUrl={currentAnswer.photoDataUrl}
                onChange={(url) => updateCurrentFailureField({ photoDataUrl: url })}
                assetCode={asset.code}
                itemTitle={currentItem.title}
              />
            </div>
          )}

          {validationError && (
            <div className="rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/50 px-4 py-3 text-sm font-bold text-[#92400e] dark:text-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={handlePrevious}
              disabled={currentIndex === 0}
              className="min-h-14 px-5 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-white disabled:opacity-40 disabled:cursor-not-allowed font-extrabold text-sm sm:text-base flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
              <span>Anterior</span>
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={isSaving}
              className="min-h-14 flex-1 sm:flex-none sm:min-w-56 px-6 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-extrabold text-base flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>
                {isSaving
                  ? 'Enviando TPM...'
                  : currentIndex === totalItems - 1
                    ? 'Enviar TPM'
                    : 'Siguiente Punto'}
              </span>
              {currentIndex === totalItems - 1 ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <ArrowRight className="w-5 h-5" />
              )}
            </button>
          </div>
        </section>
      )}
    </div>
  );
};

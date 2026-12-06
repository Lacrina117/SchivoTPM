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
  Eye,
  FileCheck2,
  FileDown,
  Image as ImageIcon,
  OctagonAlert,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { CURRENT_OPERATOR } from '../data/mockData';
import {
  formatTemplateRevision,
  getAssetActiveFaultText,
  isAssetInWarmup,
  isAssetPlantStopped,
  isAssetStopped,
  resolveAssetTemplateId,
  type AnswerStatus,
  type AuditAnswer,
  type AuditRun,
  type Finding,
  type Severity,
} from '../types';
import { MachineWarmupStatusCard } from '../components/MachineWarmupStatusCard';
import { VoiceInput } from '../components/VoiceInput';
import { safeLogger } from '../utils/safeLogger';
import { PhotoCapture } from '../components/PhotoCapture';
import { ReferenceImageModal } from '../components/ReferenceImageModal';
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
  const { user, isSuperAdmin } = useAuth();
  const { assets, templates, findings, recordAuditRun, isOnline } = useGemba();

  const asset = useMemo(() => {
    if (!assetId) return null;
    const found = assets.find((a) => a.id === assetId) ?? null;
    if (!found) return null;
    if (!isSuperAdmin && user?.department && (found.department ?? 'Maquinado') !== user.department) {
      return null;
    }
    return found;
  }, [assets, assetId, isSuperAdmin, user?.department]);
  const template = useMemo(() => {
    const assetTplId = resolveAssetTemplateId(asset);
    if (templateId) {
      const exact = templates.find((t) => t.id === templateId);
      if (exact) return exact;
    }
    if (assetTplId) {
      const byAssetDefault = templates.find((t) => t.id === assetTplId);
      if (byAssetDefault) return byAssetDefault;
    }
    if (asset) {
      const generalForArea = templates.find(
        (t) =>
          !t.id.startsWith('machine-tpl-') &&
          (t.department ?? 'Maquinado') === (asset.department ?? 'Maquinado') &&
          t.applicableAreas.includes(asset.area)
      );
      if (generalForArea) return generalForArea;
    }
    return null;
  }, [templates, templateId, asset]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answersMap, setAnswersMap] = useState<Record<string, AuditAnswer>>({});
  const [showReferenceModal, setShowReferenceModal] = useState(false);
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

  const draftStorageKey = `schivo_audit_draft_v1_${user?.employeeNumber ?? 'anon'}_${assetId ?? 'none'}_${templateId ?? 'default'}`;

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

  const items = useMemo(
    () =>
      [...(template?.items ?? [])].sort(
        (a, b) => (a.orderIndex ?? a.order) - (b.orderIndex ?? b.order)
      ),
    [template]
  );
  const totalItems = items.length;
  const safeIndex = totalItems > 0 ? Math.min(Math.max(0, currentIndex), totalItems - 1) : 0;

  useEffect(() => {
    if (safeIndex !== currentIndex) {
      setCurrentIndex(safeIndex);
    }
  }, [safeIndex, currentIndex]);

  const currentItem = items[safeIndex];
  const currentAnswer = currentItem ? answersMap[currentItem.id] : undefined;

  const answeredCount = items.filter((it) => Boolean(answersMap[it.id])).length;
  const progressPercent = totalItems > 0 ? Math.round((answeredCount / totalItems) * 100) : 0;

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
    if (items.length > 0 && evaluable === 0) {
      setValidationError(
        'Debes evaluar al menos 1 punto como CUMPLE o NO CUMPLE (no se puede emitir 100% si todos son N/A).'
      );
      return;
    }
    const score = evaluable > 0 ? Math.round((cumpleCount / evaluable) * 100) : 0;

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
        documentCode: template.documentCode ?? 'FOR-TPM-01',
        templateVersion: template.version ?? 1,
        templateSnapshot: items.map((it, idx) => ({
          id: it.id,
          order: it.order ?? it.orderIndex ?? idx + 1,
          title: it.title,
          question: it.question,
          acceptanceCriteria: it.acceptanceCriteria ?? it.description ?? '',
          categoryTag: it.categoryTag,
          criticalSafety: Boolean(it.criticalSafety),
        })),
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
    } catch (err) {
      safeLogger.error('[Schivo 360 AuditExecution save error]', err);
      const isQuota =
        err instanceof Error && /quota|storage|disk/i.test(err.name + ' ' + err.message);
      setValidationError(
        isQuota
          ? 'Memoria local llena en este dispositivo. Libera espacio o intenta finalizar con menos fotos adjuntas; tu borrador sigue guardado.'
          : 'No se pudo guardar la auditoría en este momento. Tu progreso sigue intacto; presiona Finalizar nuevamente.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (asset && (isAssetPlantStopped(asset) || isAssetInWarmup(asset))) {
    return (
      <div className="max-w-xl mx-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200 dark:border-slate-800 shadow-lg p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-1">
          <p className="font-mono text-xs font-bold text-[#2E75B6] dark:text-sky-400">
            {asset.code} · {asset.area}
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {asset.name}
          </h1>
        </div>

        <MachineWarmupStatusCard asset={asset} />

        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => navigate(isSuperAdmin ? '/supervision' : '/scan')}
            className="h-11 px-5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
          >
            {isSuperAdmin ? 'Volver a Supervisión' : 'Volver al Escáner'}
          </button>
        </div>
      </div>
    );
  }

  if (asset && isAssetStopped(asset)) {
    const openForMachine = findings.filter(
      (f) =>
        f.assetId === asset.id &&
        f.status !== 'Resuelto' &&
        (f.status as string) !== 'Cerrado'
    );
    const faultDescription = getAssetActiveFaultText(asset, openForMachine);
    return (
      <div className="max-w-xl mx-auto rounded-xl bg-white dark:bg-[#0F1928] border-2 border-rose-400 dark:border-rose-500/60 shadow-lg p-7 sm:p-8 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-rose-600 text-white flex items-center justify-center mx-auto shadow-md">
          <OctagonAlert className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-extrabold uppercase tracking-wider">
            Fuera de servicio · Exenta de TPM
          </span>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {asset.code} — {asset.name}
          </h1>
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/35 p-4 text-left">
            <p className="text-xs font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300 mb-1">
              Máquina detenida por falla
            </p>
            <p className="text-sm sm:text-base font-bold text-rose-950 dark:text-white leading-snug">
              Máquina detenida por falla: {faultDescription}
            </p>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
            Esta máquina está exenta de realizar checklist TPM y no genera omisiones mientras
            permanezca detenida. Se habilitará automáticamente cuando el hallazgo sea cerrado y
            firmado electrónicamente.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => navigate('/tickets')}
            className="h-11 px-5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm cursor-pointer transition-colors"
          >
            Ver Hallazgo en Mantenimiento
          </button>
          <button
            type="button"
            onClick={() => navigate(isSuperAdmin ? '/supervision' : '/scan')}
            className="h-11 px-5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
          >
            {isSuperAdmin ? 'Volver a Supervisión' : 'Volver al Escáner'}
          </button>
        </div>
      </div>
    );
  }

  if (!asset || !template || items.length === 0) {
    return (
      <div className="max-w-lg mx-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-400" />
        </div>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
          {!asset
            ? 'Máquina no encontrada'
            : `${asset.name} aún no tiene pasos TPM configurados`}
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          El Supervisor / Líder debe configurar los puntos a revisar (TPM / 5S) de esta máquina desde el apartado de Administración.
        </p>
        <div className="flex flex-wrap justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => navigate(isSuperAdmin ? '/supervision' : '/scan')}
            className="h-10 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm cursor-pointer transition-colors"
          >
            {isSuperAdmin ? 'Volver a Supervisión' : 'Volver a Seleccionar Máquina'}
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
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-6 sm:p-8 text-center space-y-5">
          <div
            className={`w-14 h-14 mx-auto rounded-xl border flex items-center justify-center ${
              hasCriticalStop
                ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400'
                : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {hasCriticalStop ? (
              <OctagonAlert className="w-7 h-7" />
            ) : (
              <FileCheck2 className="w-7 h-7" />
            )}
          </div>

          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              TPM Registrado · {run.id} · {run.documentCode ?? template.documentCode ?? 'FOR-TPM-01'}{' '}
              ({formatTemplateRevision(run.templateVersion ?? template.version)})
            </p>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight mt-1">
              {asset.code} — {asset.name}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{template.name}</p>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1.5">
              Realizado por: {run.operatorName}{' '}
              {run.operatorEmployeeNumber ? `(#${run.operatorEmployeeNumber})` : ''} · {run.completedAt}
            </p>
          </div>

          <div className="py-2">
            <span className={`font-mono text-5xl sm:text-6xl font-bold tracking-tight tabular-nums ${scoreColor}`}>
              {run.score}%
            </span>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1.5">
              Calificación de cumplimiento · Duración:{' '}
              <strong className="text-slate-900 dark:text-slate-200 font-mono">
                {formatElapsed(run.durationSeconds)}
              </strong>
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 max-w-md mx-auto">
            <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 p-3">
              <p className="font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                {run.cumpleCount}
              </p>
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Cumple</p>
            </div>
            <div className="rounded-lg bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-500/25 p-3">
              <p className="font-mono text-2xl font-bold text-rose-700 dark:text-rose-400">
                {run.noCumpleCount}
              </p>
              <p className="text-xs font-medium text-rose-700 dark:text-rose-300">No Cumple</p>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
              <p className="font-mono text-2xl font-bold text-slate-700 dark:text-slate-200">
                {run.naCount}
              </p>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">N/A</p>
            </div>
          </div>

          <div className="pt-1 flex justify-center">
            {run.synced ? (
              <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                Resultado sincronizado correctamente
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                <CloudOff className="w-4 h-4" />
                Guardado localmente (pendiente de sincronizar)
              </span>
            )}
          </div>
        </div>

        {createdFindings.length > 0 && (
          <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                Tarjetas Rojas Generadas ({createdFindings.length})
              </h2>
              {hasCriticalStop && (
                <span className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold">
                  MÁQUINA EN PARO
                </span>
              )}
            </div>
            <div className="space-y-2">
              {createdFindings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0E2A47] dark:text-sky-400">
                        {f.id}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {f.itemTitle}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {f.description}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-semibold shrink-0 ${
                      f.severity === 'Critica'
                        ? 'bg-rose-600 text-white'
                        : f.severity === 'Media'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {f.severity}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => void exportAuditRunToPdf(run, template)}
            className="h-11 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FileDown className="w-4 h-4" />
            <span>Exportar PDF</span>
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(createdFindings.length > 0 ? '/tickets' : isSuperAdmin ? '/supervision' : '/scan')
            }
            className="h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm cursor-pointer transition-colors"
          >
            {createdFindings.length > 0
              ? 'Ver Tickets Creados'
              : isSuperAdmin
                ? 'Ir a Supervisión'
                : 'Escanear Otra Máquina'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="h-11 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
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
      <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => navigate(isSuperAdmin ? '/supervision' : '/scan')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E2A47] dark:text-sky-400 hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {isSuperAdmin ? 'Volver a Supervisión' : 'Cambiar equipo'}
                </button>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {asset.code}
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  <span className={`w-1.5 h-1.5 rounded-full ${topStripColor}`} />
                  {template.category}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 text-[#0E2A47] dark:text-sky-300 font-mono text-[11px] font-bold">
                  {template.documentCode ?? 'FOR-TPM-01'} · {formatTemplateRevision(template.version)}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight mt-1">
                {asset.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {template.name}
              </p>
            </div>

            <div className="flex flex-col items-end shrink-0">
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 text-slate-900 dark:text-slate-200 font-mono text-sm font-semibold tabular-nums">
                <Clock className="w-4 h-4 text-slate-400" />
                <span>{formatElapsed(elapsedSeconds)}</span>
              </div>
              {!isOnline && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-1">
                  Guardado offline
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-900 dark:text-white">
                Punto {currentIndex + 1} de {totalItems}
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {answeredCount}/{totalItems} ({progressPercent}%)
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#0E2A47] dark:bg-[#92C020] rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto py-1">
              {items.map((item, idx) => {
                const ans = answersMap[item.id];
                const isActive = idx === currentIndex;
                let colorClass =
                  'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800';
                if (ans?.status === 'CUMPLE') {
                  colorClass = 'bg-emerald-600 text-white border-emerald-600';
                } else if (ans?.status === 'NO_CUMPLE') {
                  colorClass = 'bg-rose-600 text-white border-rose-600';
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
                    className={`min-w-9 h-9 rounded-lg border font-mono text-xs font-semibold transition-all shrink-0 cursor-pointer ${colorClass} ${
                      isActive
                        ? 'ring-2 ring-[#0E2A47] dark:ring-[#92C020] ring-offset-1 ring-offset-white dark:ring-offset-[#0F1928]'
                        : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
      </section>

      {/* Active Question Card */}
      {currentItem && (
        <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold uppercase tracking-wider">
              {currentItem.categoryTag}
            </span>
            {currentItem.criticalSafety && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                <ShieldAlert className="w-3.5 h-3.5" />
                Punto Crítico de Seguridad
              </span>
            )}
          </div>

          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight leading-snug">
              <span className="font-mono text-slate-400 mr-1.5">
                {currentItem.orderIndex ?? currentItem.order}.
              </span>
              {currentItem.title}
            </h2>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {currentItem.question}
            </p>
          </div>

          {/* Reference Image Card (Thumbnail + Prominent "Ver referencia" Button) */}
          {currentItem.referenceImageUrl && (
            <div className="rounded-xl bg-[#0E2A47]/[0.04] dark:bg-[#2E75B6]/10 border border-[#0E2A47]/20 dark:border-[#2E75B6]/35 p-3.5 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
              <button
                type="button"
                onClick={() => setShowReferenceModal(true)}
                aria-label={`Ampliar imagen de referencia para ${currentItem.title}`}
                className="group relative w-full sm:w-40 h-32 sm:h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 shrink-0 cursor-pointer shadow-xs"
              >
                <img
                  src={currentItem.referenceImageUrl}
                  alt={`Referencia visual: ${currentItem.title}`}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                />
                <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-slate-950/80 text-white text-[10px] font-semibold inline-flex items-center gap-1">
                  <ImageIcon className="w-3 h-3 text-[#92C020]" />
                  Referencia
                </span>
              </button>

              <div className="flex-1 min-w-0 space-y-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#0E2A47] dark:text-sky-400">
                    Guía Visual Disponible
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 line-clamp-2 mt-0.5">
                    {currentItem.description || currentItem.acceptanceCriteria}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowReferenceModal(true)}
                  className="w-full sm:w-auto min-h-11 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] active:scale-[0.98] text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-xs"
                >
                  <Eye className="w-4 h-4 text-[#92C020] dark:text-white" />
                  <span>Ver referencia</span>
                </button>
              </div>
            </div>
          )}

          <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Criterio de Aceptación / Qué Revisar
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {currentItem.description || currentItem.acceptanceCriteria}
            </p>
          </div>

          {/* 3 Large Glove/Tablet-Friendly Action Buttons */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <button
              type="button"
              onClick={() => selectStatus('CUMPLE')}
              className={`w-full min-h-16 md:min-h-20 px-5 rounded-xl border-2 font-bold text-base flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'CUMPLE'
                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                  : 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20'
              }`}
            >
              <Check className="w-5 h-5 stroke-[2.5]" />
              <span>CUMPLE</span>
            </button>

            <button
              type="button"
              onClick={() => selectStatus('NO_CUMPLE')}
              className={`w-full min-h-16 md:min-h-20 px-5 rounded-xl border-2 font-bold text-base flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'NO_CUMPLE'
                  ? 'bg-rose-600 border-rose-600 text-white shadow-sm'
                  : 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-300 hover:bg-rose-100/80 dark:hover:bg-rose-500/20'
              }`}
            >
              <X className="w-5 h-5 stroke-[2.5]" />
              <span>NO CUMPLE</span>
            </button>

            <button
              type="button"
              onClick={() => selectStatus('NA')}
              className={`w-full min-h-14 md:min-h-20 px-5 rounded-xl border-2 font-semibold text-base flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer ${
                currentAnswer?.status === 'NA'
                  ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-slate-200 dark:border-slate-200 dark:text-slate-950'
                  : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Ban className="w-5 h-5" />
              <span>N/A</span>
            </button>
          </div>

          {/* Smart NO CUMPLE Panel */}
          {currentAnswer?.status === 'NO_CUMPLE' && (
            <div className="mt-4 rounded-xl bg-slate-50/90 dark:bg-slate-900/60 border border-rose-200 dark:border-rose-500/35 p-4 sm:p-5 space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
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

              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Nivel de Severidad <span className="text-rose-600">*</span>
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {SEVERITY_OPTIONS.map((opt) => {
                    const selected = currentAnswer.severity === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateCurrentFailureField({ severity: opt.value })}
                        className={`min-h-14 px-3.5 py-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                          selected
                            ? opt.activeClass
                            : 'bg-white dark:bg-[#0F1928] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <p className="font-semibold text-sm">{opt.title}</p>
                        <p className="text-xs opacity-80">{opt.subtitle}</p>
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
            <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}
        </section>
      )}

      {/* Sticky Glove / Tablet-Friendly Bottom Navigation Bar (Always accessible without scrolling) */}
      {currentItem && (
        <div className="sticky bottom-16 md:bottom-3 z-20 rounded-xl bg-white/95 dark:bg-[#0F1928]/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 shadow-lg p-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handlePrevious}
            disabled={currentIndex === 0}
            className="min-h-12 px-4 sm:px-5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:pointer-events-none font-semibold text-sm flex items-center gap-2 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Anterior</span>
          </button>

          <span className="hidden sm:inline-flex items-center font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
            {currentIndex + 1} / {totalItems}
          </span>

          <button
            type="button"
            onClick={handleNext}
            disabled={isSaving}
            className="min-h-12 flex-1 sm:flex-none sm:min-w-52 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>
              {isSaving
                ? 'Enviando TPM...'
                : currentIndex === totalItems - 1
                  ? 'Enviar TPM'
                  : 'Siguiente Punto'}
            </span>
            {currentIndex === totalItems - 1 ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <ArrowRight className="w-4 h-4" />
            )}
          </button>
        </div>
      )}
      {/* Full-Screen Reference Image Modal (preserves checklist state & timer) */}
      <ReferenceImageModal
        isOpen={showReferenceModal && Boolean(currentItem?.referenceImageUrl)}
        onClose={() => setShowReferenceModal(false)}
        imageUrl={currentItem?.referenceImageUrl}
        title={currentItem?.title ?? ''}
        instruction={currentItem?.description || currentItem?.acceptanceCriteria}
        orderNumber={currentItem?.orderIndex ?? currentItem?.order}
        categoryTag={currentItem?.categoryTag}
      />
    </div>
  );
};

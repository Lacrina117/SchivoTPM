import React, { useMemo, useState } from 'react';
import {
  Archive,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  FileSpreadsheet,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGemba } from '../context/GembaContext';
import {
  computeMonthlyArchiveSummary,
  estimateGlobalStorageMetrics,
  exportMonthlyArchiveZip,
  exportWeeklyCsvBackupZip,
  formatBytesHuman,
  getClosedMonthOptions,
} from '../utils/archiveExporter';
import { ElectronicSignatureModal } from './ElectronicSignatureModal';

interface ArchiveBackupPanelProps {
  onNotify?: (message: string) => void;
}

export const ArchiveBackupPanel: React.FC<ArchiveBackupPanelProps> = ({ onNotify }) => {
  const { user, isSuperAdmin } = useAuth();
  const {
    auditRuns,
    findings,
    plantIncidents,
    tpmTemplates,
    auditLogs,
    electronicSignatures,
    purgeArchivedPeriodMedia,
  } = useGemba();

  const closedMonthOptions = useMemo(() => getClosedMonthOptions(new Date(), 24), []);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>(
    closedMonthOptions[0]?.key ?? '2026-11'
  );

  const [downloadedPeriods, setDownloadedPeriods] = useState<Record<string, string>>({});
  const [isGeneratingWeekly, setIsGeneratingWeekly] = useState(false);
  const [isGeneratingMonthly, setIsGeneratingMonthly] = useState(false);
  const [zipProgress, setZipProgress] = useState<{ percent: number; message: string } | null>(null);

  const [showSignatureModal, setShowSignatureModal] = useState(false);
  const [isPurging, setIsPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [panelFeedback, setPanelFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const selectedOption = useMemo(
    () =>
      closedMonthOptions.find((opt) => opt.key === selectedPeriodKey) ??
      closedMonthOptions[0],
    [closedMonthOptions, selectedPeriodKey]
  );

  const storageMetrics = useMemo(
    () =>
      estimateGlobalStorageMetrics({
        auditRuns,
        findings,
        plantIncidents,
        tpmTemplates,
      }),
    [auditRuns, findings, plantIncidents, tpmTemplates]
  );

  const monthlySummary = useMemo(
    () =>
      computeMonthlyArchiveSummary({
        year: selectedOption.year,
        month: selectedOption.month,
        auditRuns,
        findings,
        plantIncidents,
        auditLogs,
        electronicSignatures,
      }),
    [
      selectedOption.year,
      selectedOption.month,
      auditRuns,
      findings,
      plantIncidents,
      auditLogs,
      electronicSignatures,
    ]
  );

  const hasDownloadedCurrentPeriod = Boolean(downloadedPeriods[monthlySummary.periodKey]);
  const canReleasePeriodMedia =
    hasDownloadedCurrentPeriod && monthlySummary.eligiblePurgeEvidenceItems.length > 0;

  const actorLabel = user ? `${user.name} (#${user.employeeNumber})` : 'Admin Principal';

  const handleWeeklyCsvBackup = async () => {
    if (isGeneratingWeekly) return;
    setIsGeneratingWeekly(true);
    setPanelFeedback(null);
    try {
      const res = await exportWeeklyCsvBackupZip({
        exportedBy: actorLabel,
        auditRuns,
        findings,
        plantIncidents,
        auditLogs,
        electronicSignatures,
      });
      const msg = `Respaldo rápido semanal "${res.filename}" descargado (${res.totalRows} registros en CSV, sin eliminar evidencias).`;
      setPanelFeedback({ type: 'success', message: msg });
      onNotify?.(msg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo generar el respaldo semanal CSV.';
      setPanelFeedback({ type: 'error', message: msg });
    } finally {
      setIsGeneratingWeekly(false);
    }
  };

  const handleDownloadMonthlyZip = async () => {
    if (isGeneratingMonthly) return;
    setIsGeneratingMonthly(true);
    setPanelFeedback(null);
    setZipProgress({ percent: 5, message: 'Preparando paquete mensual...' });
    try {
      const res = await exportMonthlyArchiveZip({
        summary: monthlySummary,
        exportedBy: actorLabel,
        onProgress: (percent, message) => setZipProgress({ percent, message }),
      });

      if (res.failedEligiblePhotosCount > 0) {
        // CRITICAL ISO SAFEGUARD: Never unlock Storage purge if ANY eligible evidence photo failed to download!
        setDownloadedPeriods((prev) => {
          const next = { ...prev };
          delete next[monthlySummary.periodKey];
          return next;
        });
        const warnMsg = `Atención: "${res.filename}" se descargó con ${res.downloadedPhotosCount} foto(s), pero ${res.failedEligiblePhotosCount} evidencia(s) elegible(s) NO pudieron descargarse por red. Por seguridad ISO 13485, el Paso 2 permanece BLOQUEADO hasta completar una descarga al 100% sin fallos.`;
        setPanelFeedback({ type: 'error', message: warnMsg });
        onNotify?.(warnMsg);
        return;
      }

      setDownloadedPeriods((prev) => ({
        ...prev,
        [monthlySummary.periodKey]: res.filename,
      }));

      const msg = `Paquete mensual "${res.filename}" descargado completo (${res.downloadedPhotosCount} foto(s) incluidas${
        res.failedPhotosCount > 0 ? `, ${res.failedPhotosCount} de tickets abiertos no accesible(s)` : ''
      }). Ya puedes autorizar el Paso 2 cuando resguardes el archivo.`;
      setPanelFeedback({ type: 'success', message: msg });
      onNotify?.(msg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Error al empaquetar el archivo mensual .zip.';
      setPanelFeedback({ type: 'error', message: msg });
    } finally {
      setIsGeneratingMonthly(false);
      window.setTimeout(() => setZipProgress(null), 2500);
    }
  };

  const handleConfirmPurgeWithSignature = async (payload: {
    archiveReference: string;
    password: string;
  }) => {
    if (isPurging) return;
    setIsPurging(true);
    setPurgeError(null);
    try {
      const res = await purgeArchivedPeriodMedia({
        year: monthlySummary.year,
        month: monthlySummary.month,
        archiveReference: payload.archiveReference,
        password: payload.password,
      });
      if (!res.ok) {
        setPurgeError(res.error ?? 'No se pudo completar la liberación controlada.');
        return;
      }
      setShowSignatureModal(false);
      const msg = `Liberación completada (${monthlySummary.periodLabel}): ${res.purgedPhotosCount} foto(s) eliminadas de Storage en ${res.updatedRecordsCount} registro(s), firma electrónica ${res.signatureId} y evento ARCHIVE_PURGE_MEDIA registrados.`;
      setPanelFeedback({ type: 'success', message: msg });
      onNotify?.(msg);
    } finally {
      setIsPurging(false);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/30">
        <Lock className="mx-auto mb-2 h-8 w-8 text-rose-500" />
        <p className="text-sm font-bold text-rose-900 dark:text-rose-200">
          Acceso exclusivo de Gerencia / Administrador Principal (super_admin).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1928] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0E2A47] text-[#92C020] shadow-sm">
            <Archive className="h-6 w-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Respaldo y Archivado Mensual
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                ISO 9001 / ISO 13485 · 21 CFR Part 11
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Exporta paquetes oficiales en <code>.zip</code> con datos CSV + evidencias fotográficas
              y libera espacio en Supabase Storage bajo firma electrónica verificada contra{' '}
              <code>bcrypt</code>.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isGeneratingWeekly}
          onClick={() => void handleWeeklyCsvBackup()}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-xs font-extrabold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950 cursor-pointer"
        >
          <FileSpreadsheet className="h-4 w-4" />
          <span>
            {isGeneratingWeekly
              ? 'Generando CSV...'
              : 'Respaldo Rápido Semanal (CSV)'}
          </span>
        </button>
      </div>

      {panelFeedback && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium ${
            panelFeedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{panelFeedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F1928]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Evidencias Activas en Storage
            </span>
            <ImageIcon className="h-4 w-4 text-[#2E75B6]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-slate-900 dark:text-white">
            {storageMetrics.activeEvidencePhotosCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {storageMetrics.cloudEvidencePhotosCount} en Supabase Storage ·{' '}
            {storageMetrics.localInlinePhotosCount} locales ·{' '}
            {storageMetrics.openProtectedTicketsPhotosCount} en tickets abiertos (protegidas)
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F1928]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Peso Aproximado Acumulado
            </span>
            <HardDrive className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-slate-900 dark:text-white">
            {formatBytesHuman(storageMetrics.estimatedBytes)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Estimación basada en evidencias comprimidas JPEG (≤800px) ·{' '}
            {storageMetrics.archivedRecordsCount} registro(s) ya archivados
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-xs dark:border-emerald-900/60 dark:bg-emerald-950/20">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              Fotos de Referencia TPM Protegidas
            </span>
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-extrabold text-emerald-800 dark:text-emerald-300">
            {storageMetrics.protectedReferencePhotosCount}
          </p>
          <p className="mt-1 text-xs text-emerald-700/90 dark:text-emerald-300/80 break-words">
            <code className="break-all">tpm_template_items.reference_image_url</code> — Blindadas
            permanentemente (nunca se eliminan).
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5 dark:border-slate-800 dark:bg-[#0F1928]">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 dark:border-slate-800 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <FileArchive className="h-4 w-4 text-[#2E75B6]" />
              Generador de Paquete Mensual Oficial (<code>.zip</code>)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Selecciona un <strong>mes cerrado</strong> para descargar sus datos CSV + evidencias y
              posteriormente liberar espacio de Storage de forma controlada.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Calendar className="h-4 w-4 text-slate-400" />
            <label htmlFor="archive-period-select" className="sr-only">
              Seleccionar mes y año cerrado
            </label>
            <select
              id="archive-period-select"
              value={selectedPeriodKey}
              onChange={(e) => {
                setSelectedPeriodKey(e.target.value);
                setPanelFeedback(null);
                setPurgeError(null);
              }}
              className="h-10 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs sm:text-sm font-bold text-slate-900 focus:border-[#2E75B6] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {closedMonthOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label} ({opt.key})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Auditorías
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-slate-900 dark:text-white">
              {monthlySummary.audits.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Tickets Resueltos
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-emerald-700 dark:text-emerald-400">
              {monthlySummary.resolvedTickets.length}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              Tickets Abiertos (Prot.)
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-amber-800 dark:text-amber-300">
              {monthlySummary.openProtectedTickets.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Incidencias Planta
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-slate-900 dark:text-white">
              {monthlySummary.plantIncidents.length}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Bitácora / Firmas
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-slate-900 dark:text-white">
              {monthlySummary.auditLogs.length} / {monthlySummary.electronicSignatures.length}
            </p>
          </div>
          <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 dark:border-blue-900/50 dark:bg-blue-950/20">
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-800 dark:text-sky-300">
              Fotos Elegibles
            </p>
            <p className="mt-1 font-mono text-lg font-extrabold text-[#0E2A47] dark:text-sky-300">
              {monthlySummary.eligiblePurgeEvidenceItems.length}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              ~{formatBytesHuman(monthlySummary.estimatedEligibleBytes)}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
          <p className="font-bold text-slate-800 dark:text-slate-100">
            Contenido del paquete{' '}
            <code className="font-mono text-[#0E2A47] dark:text-sky-400">
              Schivo360_Archivo_{monthlySummary.periodKey}.zip
            </code>
            :
          </p>
          <ul className="mt-1.5 grid grid-cols-1 gap-1 sm:grid-cols-3 font-mono text-[11px]">
            <li>📁 /datos/ (5 tablas CSV)</li>
            <li>
              📁 /evidencias/ ({monthlySummary.allEvidenceItems.length} foto(s) del mes)
            </li>
            <li>📄 resumen_respaldo.txt</li>
          </ul>
        </div>

        {zipProgress && (
          <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
            <div className="flex items-center justify-between text-xs font-bold text-[#0E2A47] dark:text-sky-300">
              <span>{zipProgress.message}</span>
              <span className="font-mono">{zipProgress.percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-[#2E75B6] transition-all duration-300"
                style={{ width: `${zipProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
          <button
            type="button"
            disabled={isGeneratingMonthly}
            onClick={() => void handleDownloadMonthlyZip()}
            className="flex h-12 items-center justify-center gap-2 rounded-xl bg-[#0E2A47] px-5 text-xs sm:text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-[#163B63] disabled:opacity-50 dark:bg-[#2E75B6] dark:hover:bg-[#24629B] cursor-pointer"
          >
            <Download className="h-4 w-4 text-[#92C020] dark:text-white" />
            <span>
              {isGeneratingMonthly
                ? 'Empaquetando .zip...'
                : `1. Descargar Paquete Mensual (.zip) — ${monthlySummary.periodLabel}`}
            </span>
          </button>

          <button
            type="button"
            disabled={!canReleasePeriodMedia || isPurging}
            onClick={() => {
              setPurgeError(null);
              setShowSignatureModal(true);
            }}
            title={
              !hasDownloadedCurrentPeriod
                ? 'Primero debes ejecutar el Paso 1 y descargar el paquete .zip de este mes.'
                : monthlySummary.eligiblePurgeEvidenceItems.length === 0
                  ? 'No existen fotografías cerradas elegibles por liberar en este periodo.'
                  : 'Liberar archivos binarios del periodo bajo Firma Electrónica'
            }
            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-600 px-5 text-xs sm:text-sm font-extrabold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 dark:disabled:border-slate-800 dark:disabled:bg-slate-900 dark:disabled:text-slate-500 cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
            <span>2. Liberar fotos del periodo archivado</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {!hasDownloadedCurrentPeriod ? (
            <>
              🔒 El botón <strong>Paso 2</strong> se habilitará automáticamente en cuanto descargues{' '}
              <code>Schivo360_Archivo_{monthlySummary.periodKey}.zip</code> en el Paso 1.
            </>
          ) : monthlySummary.eligiblePurgeEvidenceItems.length === 0 ? (
            <>
              ✅ Paquete descargado. No quedan fotografías cerradas pendientes de depuración en{' '}
              <strong>{monthlySummary.periodLabel}</strong>.
            </>
          ) : (
            <>
              🔓 Paquete <code>{downloadedPeriods[monthlySummary.periodKey]}</code> descargado.
              Listo para liberar{' '}
              <strong>{monthlySummary.eligiblePurgeEvidenceItems.length} foto(s)</strong> mediante
              Firma Electrónica (21 CFR Part 11).
            </>
          )}
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 dark:border-slate-800 dark:bg-[#0F1928]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#2E75B6]" />
            Historial de Firmas Electrónicas y Liberaciones ({electronicSignatures.length})
          </h3>
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <Database className="h-3 w-3" />
            electronic_signatures
          </span>
        </div>

        {electronicSignatures.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Aún no se han ejecutado liberaciones de evidencias con firma electrónica.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {electronicSignatures.slice(0, 15).map((sig) => (
              <div
                key={sig.id}
                className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-[#0E2A47] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#92C020]">
                      {sig.id}
                    </code>
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {sig.meaning}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Firmado por: <strong>{sig.signerName}</strong> (#{sig.signerEmployeeNumber} ·{' '}
                    {sig.signerRole}) · Método: <code>{sig.verificationMethod}</code>
                  </p>
                  {sig.archiveReference && (
                    <p className="text-[11px] font-medium text-[#2E75B6] dark:text-sky-400">
                      Ubicación oficial: {sig.archiveReference}
                    </p>
                  )}
                </div>
                <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                  {new Date(sig.signedAt).toLocaleString('es-MX')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <ElectronicSignatureModal
        isOpen={showSignatureModal}
        periodLabel={monthlySummary.periodLabel}
        periodKey={monthlySummary.periodKey}
        eligiblePhotosCount={monthlySummary.eligiblePurgeEvidenceItems.length}
        eligibleRecordsCount={
          new Set(monthlySummary.eligiblePurgeEvidenceItems.map((i) => `${i.recordType}:${i.recordId}`))
            .size
        }
        protectedOpenTicketsCount={monthlySummary.openProtectedTickets.length}
        protectedReferencePhotosCount={storageMetrics.protectedReferencePhotosCount}
        defaultArchiveSuggestion={`Servidor Planta / Respaldos / Schivo360_Archivo_${monthlySummary.periodKey}.zip`}
        isSubmitting={isPurging}
        externalError={purgeError}
        onCancel={() => {
          if (!isPurging) {
            setShowSignatureModal(false);
            setPurgeError(null);
          }
        }}
        onConfirm={handleConfirmPurgeWithSignature}
      />
    </div>
  );
};

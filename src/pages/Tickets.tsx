import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  CloudOff,
  FileDown,
  FileSpreadsheet,
  Image as ImageIcon,
  MapPin,
  ShieldCheck,
  Tag,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { ArchivedEvidenceCard } from '../components/ArchivedEvidenceCard';
import { ChangeReasonModal } from '../components/ChangeReasonModal';
import { PhotoCapture } from '../components/PhotoCapture';
import { VoiceInput } from '../components/VoiceInput';
import {
  exportTicketsSummaryToPdf,
  exportTicketsToCsv,
  exportTicketToPdf,
} from '../utils/reportExporter';
import { PLANT_AREAS, type Finding, type FindingStatus, type PlantArea, type Severity } from '../types';

export const Tickets: React.FC = () => {
  const { user, isSuperAdmin, isSupervisor } = useAuth();
  const {
    findings: allFindings,
    assets,
    updateFindingStatus,
    resolveFinding,
    cancelFinding,
  } = useGemba();
  const activeActorLabel = user ? `${user.name} (#${user.employeeNumber})` : 'Mantenimiento';
  const canCancelTickets = isSuperAdmin || isSupervisor;

  // Non-super_admin users only see findings from their own department; super_admin sees all plant findings
  const findings = useMemo(
    () =>
      isSuperAdmin
        ? allFindings
        : allFindings.filter(
            (f) => (f.department ?? 'Maquinado') === (user?.department ?? 'Maquinado')
          ),
    [allFindings, isSuperAdmin, user?.department]
  );

  const availableAreas = useMemo<('Todas' | PlantArea)[]>(() => {
    const scopedAreas = [
      ...PLANT_AREAS,
      ...assets
        .filter((a) => isSuperAdmin || (a.department ?? 'Maquinado') === (user?.department ?? 'Maquinado'))
        .map((a) => a.area),
      ...findings.map((f) => f.area),
    ];
    return ['Todas', ...Array.from(new Set<PlantArea>(scopedAreas))];
  }, [assets, findings, isSuperAdmin, user?.department]);

  const [statusFilter, setStatusFilter] = useState<'Todos' | FindingStatus>('Todos');
  const [severityFilter, setSeverityFilter] = useState<'Todas' | Severity>('Todas');
  const [areaFilter, setAreaFilter] = useState<'Todas' | PlantArea>('Todas');

  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [rootCauseDraft, setRootCauseDraft] = useState('');
  const [afterPhotoDraft, setAfterPhotoDraft] = useState<string | undefined>(undefined);
  const [closureError, setClosureError] = useState<string | null>(null);
  const [isSubmittingClosure, setIsSubmittingClosure] = useState(false);
  const [bannerToast, setBannerToast] = useState<string | null>(null);

  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const [pendingTicketAction, setPendingTicketAction] = useState<
    | { type: 'in_progress'; ticket: Finding }
    | { type: 'cancel'; ticket: Finding }
    | null
  >(null);
  const [isExecutingTicketAction, setIsExecutingTicketAction] = useState(false);

  const activeTicket: Finding | null = useMemo(
    () => findings.find((f) => f.id === activeTicketId) ?? null,
    [findings, activeTicketId]
  );

  const filteredFindings = useMemo(() => {
    return findings.filter((f) => {
      const okStatus = statusFilter === 'Todos' || f.status === statusFilter;
      const okSeverity = severityFilter === 'Todas' || f.severity === severityFilter;
      const okArea = areaFilter === 'Todas' || f.area === areaFilter;
      return okStatus && okSeverity && okArea;
    });
  }, [findings, statusFilter, severityFilter, areaFilter]);

  const openCount = findings.filter((f) => f.status === 'Abierto').length;
  const inProgressCount = findings.filter((f) => f.status === 'En Proceso').length;
  const resolvedCount = findings.filter((f) => f.status === 'Resuelto').length;

  const openClosureModal = (ticket: Finding) => {
    setActiveTicketId(ticket.id);
    setRootCauseDraft(ticket.rootCause ?? '');
    setAfterPhotoDraft(ticket.afterPhotoDataUrl);
    setClosureError(null);
  };

  const closeClosureModal = () => {
    setActiveTicketId(null);
    setClosureError(null);
  };

  const handleMoveToInProgress = (ticket: Finding) => {
    setPendingTicketAction({ type: 'in_progress', ticket });
  };

  const handleConfirmTicketAction = async (reason: string) => {
    if (!pendingTicketAction || isExecutingTicketAction) return;
    setIsExecutingTicketAction(true);
    try {
      if (pendingTicketAction.type === 'in_progress') {
        const { ticket } = pendingTicketAction;
        await updateFindingStatus(ticket.id, 'En Proceso', activeActorLabel, reason);
        setBannerToast(
          `Ticket ${ticket.id} asignado a ${activeActorLabel} (En Proceso) y registrado en Bitácora.`
        );
      } else if (pendingTicketAction.type === 'cancel') {
        const { ticket } = pendingTicketAction;
        const res = await cancelFinding(ticket.id, reason);
        if (!res.ok) {
          setBannerToast(res.error ?? `No se pudo cancelar el ticket ${ticket.id}.`);
        } else {
          if (activeTicketId === ticket.id) closeClosureModal();
          setBannerToast(
            `Ticket ${ticket.id} cancelado (Soft Delete) y registrado en Bitácora de Auditoría.`
          );
        }
      }
      setPendingTicketAction(null);
    } finally {
      setIsExecutingTicketAction(false);
    }
  };

  const handleResolveTicket = async () => {
    if (!activeTicket) return;
    if (rootCauseDraft.trim().length < 6) {
      setClosureError(
        'Documenta la causa raíz y acción correctiva (mínimo 6 caracteres) antes de cerrar.'
      );
      return;
    }
    if (!afterPhotoDraft) {
      setClosureError(
        'La fotografía del "Después" es obligatoria para validar el cierre Antes/Después.'
      );
      return;
    }

    setIsSubmittingClosure(true);
    setClosureError(null);
    try {
      const { assetRestoredToOperational } = await resolveFinding(activeTicket.id, {
        rootCause: rootCauseDraft,
        afterPhotoDataUrl: afterPhotoDraft,
        resolvedBy: activeActorLabel,
      });

      setBannerToast(
        assetRestoredToOperational
          ? `Ticket ${activeTicket.id} RESUELTO — Máquina ${activeTicket.assetCode} regresó automáticamente a estatus OPERATIVA.`
          : `Ticket ${activeTicket.id} marcado como RESUELTO con evidencia Antes/Después.`
      );
      closeClosureModal();
    } finally {
      setIsSubmittingClosure(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
            <Tag className="w-3.5 h-3.5" />
            <span>Tarjetas Rojas &amp; Mantenimiento</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-[-0.025em]">
            Hallazgos y Cierre Antes / Después
          </h1>
          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
            Documenta la causa raíz y evidencia fotográfica del Después para liberar el equipo a estado Operativo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredFindings.length === 0}
            onClick={() => exportTicketsSummaryToPdf(filteredFindings, user?.shiftHours)}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Exportar PDF</span>
          </button>

          <button
            type="button"
            disabled={filteredFindings.length === 0}
            onClick={() => exportTicketsToCsv(filteredFindings)}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none border border-slate-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </section>

      {/* Compact Inline Summary Strip */}
      <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600 dark:text-slate-400">
        <span className="inline-flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-rose-500" />
          <strong className="font-mono font-semibold text-slate-900 dark:text-white">{openCount}</strong> Abiertos
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          <strong className="font-mono font-semibold text-slate-900 dark:text-white">{inProgressCount}</strong> En Proceso
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <strong className="font-mono font-semibold text-slate-900 dark:text-white">{resolvedCount}</strong> Resueltos
        </span>
      </div>

      {bannerToast && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            {bannerToast}
          </span>
          <button
            type="button"
            onClick={() => setBannerToast(null)}
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Unified Filter Toolbar — Consistent Single Active Color System */}
      <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-x-auto">
            {(['Todos', 'Abierto', 'En Proceso', 'Resuelto'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`h-8 px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            <span className="text-[11px] font-medium text-slate-400 mr-1 shrink-0">Prioridad:</span>
            {(['Todas', 'Critica', 'Media', 'Leve'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                  severityFilter === sev
                    ? sev === 'Critica'
                      ? 'bg-rose-600 border-rose-600 text-white font-semibold'
                      : sev === 'Media'
                        ? 'bg-amber-500 border-amber-500 text-slate-950 font-semibold'
                        : 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {sev === 'Critica' ? 'Crítica' : sev}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pt-3 border-t border-slate-100 dark:border-slate-800/80">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1 shrink-0 mr-1">
            <MapPin className="w-3.5 h-3.5 text-slate-400" />
            Área:
          </span>
          {availableAreas.map((area) => (
            <button
              key={area}
              type="button"
              onClick={() => setAreaFilter(area)}
              className={`h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                areaFilter === area
                  ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {area}
            </button>
          ))}
        </div>
      </section>

      {/* Tickets Grid */}
      {filteredFindings.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 p-10 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto stroke-[1.75]" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Sin tickets en esta vista
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Ajusta los filtros de estatus, prioridad o área para ver otros registros.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredFindings.map((ticket) => {
            const machine = assets.find((a) => a.id === ticket.assetId);

            const sevStyle =
              ticket.severity === 'Critica'
                ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30'
                : ticket.severity === 'Media'
                  ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';

            const statusStyle =
              ticket.status === 'Resuelto'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                : ticket.status === 'En Proceso'
                  ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300';

            return (
              <article
                key={ticket.id}
                className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-semibold text-[#0E2A47] dark:text-sky-400">
                        {ticket.id}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200">
                        {ticket.assetCode}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {ticket.area}
                      </span>
                      {!ticket.synced && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                          <CloudOff className="w-3 h-3" />
                          Local
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${sevStyle}`}>
                        {ticket.severity === 'Critica' ? 'Crítica · Paro' : ticket.severity}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusStyle}`}>
                        {ticket.status}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                      {ticket.assetName} — {ticket.itemTitle}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {ticket.description}
                    </p>
                  </div>

                  {ticket.rootCause && (
                    <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 p-3 space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Causa Raíz / Acción Correctiva ({ticket.resolvedAt ?? 'Resuelto'})
                      </p>
                      <p className="text-xs sm:text-sm text-slate-800 dark:text-emerald-100">
                        {ticket.rootCause}
                      </p>
                    </div>
                  )}

                  {ticket.evidenceArchived ? (
                    <ArchivedEvidenceCard archiveReference={ticket.archiveReference} />
                  ) : (
                    (ticket.photoDataUrl || ticket.afterPhotoDataUrl) && (
                      <div
                        className={`grid gap-2.5 ${
                          ticket.photoDataUrl && ticket.afterPhotoDataUrl
                            ? 'grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                      >
                        {ticket.photoDataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage({
                                src: ticket.photoDataUrl!,
                                title: `ANTES · ${ticket.id} (${ticket.assetCode})`,
                              })
                            }
                            className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-slate-400 transition-colors relative cursor-pointer"
                          >
                            <img
                              src={ticket.photoDataUrl}
                              alt={`Evidencia Antes ${ticket.id}`}
                              className="w-full h-36 object-cover"
                            />
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-rose-600 text-[10px] font-semibold text-white">
                              ANTES
                            </span>
                            <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-slate-950/80 text-[10px] font-medium text-white inline-flex items-center gap-1">
                              <ImageIcon className="w-3 h-3" />
                              Ampliar
                            </span>
                          </button>
                        )}

                        {ticket.afterPhotoDataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage({
                                src: ticket.afterPhotoDataUrl!,
                                title: `DESPUÉS · ${ticket.id} (${ticket.assetCode})`,
                              })
                            }
                            className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-slate-400 transition-colors relative cursor-pointer"
                          >
                            <img
                              src={ticket.afterPhotoDataUrl}
                              alt={`Evidencia Después ${ticket.id}`}
                              className="w-full h-36 object-cover"
                            />
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-600 text-[10px] font-semibold text-white">
                              DESPUÉS
                            </span>
                            <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-slate-950/80 text-[10px] font-medium text-white inline-flex items-center gap-1">
                              <ImageIcon className="w-3 h-3" />
                              Ampliar
                            </span>
                          </button>
                        )}
                      </div>
                    )
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {ticket.createdAt}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Reportó: {ticket.reportedBy}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5" />
                      {ticket.assignedTo ?? 'Sin asignar'}
                    </span>
                    {machine && (
                      <span>
                        Equipo:{' '}
                        <strong className="text-slate-900 dark:text-slate-200 font-semibold">
                          {machine.status}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  {ticket.status !== 'Resuelto' ? (
                    <button
                      type="button"
                      onClick={() => openClosureModal(ticket)}
                      className="h-10 flex-1 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Wrench className="w-4 h-4" />
                      <span>Atender / Cerrar (Antes-Después)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openClosureModal(ticket)}
                      className="h-10 flex-1 px-4 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Ver Cierre Antes/Después</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      void exportTicketToPdf(ticket).catch(() => {
                        setBannerToast('No se pudo generar el PDF del ticket. Intenta de nuevo.');
                      });
                    }}
                    className="h-10 px-3.5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <FileDown className="w-4 h-4" />
                    <span>PDF</span>
                  </button>

                  {canCancelTickets && ticket.status !== 'Resuelto' && (
                    <button
                      type="button"
                      onClick={() => setPendingTicketAction({ type: 'cancel', ticket })}
                      title="Cancelar ticket (Soft Delete)"
                      className="h-10 px-3 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Cancelar</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* MAINTENANCE BEFORE/AFTER CLOSURE MODAL */}
      {activeTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={closeClosureModal}
        >
          <div
            className="max-w-2xl w-full my-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-semibold text-[#92C020]">
                    {activeTicket.id}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-xs font-medium">
                    {activeTicket.assetCode}
                  </span>
                  <span className="text-xs text-slate-400">{activeTicket.area}</span>
                </div>
                <h2 className="text-base sm:text-lg font-bold tracking-tight mt-1">
                  Cierre Antes / Después — {activeTicket.assetName}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeClosureModal}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-rose-200/80 dark:border-rose-500/30 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-semibold uppercase">
                    ANTES · Hallazgo Reportado
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {activeTicket.reportedBy} · {activeTicket.createdAt}
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {activeTicket.itemTitle}
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activeTicket.description}
                </p>
                {activeTicket.evidenceArchived ? (
                  <ArchivedEvidenceCard archiveReference={activeTicket.archiveReference} />
                ) : (
                  activeTicket.photoDataUrl && (
                    <img
                      src={activeTicket.photoDataUrl}
                      alt="Foto Antes"
                      className="w-full max-h-48 object-cover rounded-lg border border-slate-200 dark:border-slate-800"
                    />
                  )
                )}
              </div>

              {activeTicket.status === 'Abierto' && (
                <button
                  type="button"
                  onClick={() => handleMoveToInProgress(activeTicket)}
                  className="w-full h-11 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Wrench className="w-4 h-4" />
                  <span>Cambiar a &ldquo;En Proceso&rdquo; (Iniciar Reparación)</span>
                </button>
              )}

              {activeTicket.status === 'Resuelto' ? (
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-semibold uppercase">
                      DESPUÉS · Resuelto ({activeTicket.resolvedAt})
                    </span>
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {activeTicket.resolvedBy}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800 dark:text-white">
                    {activeTicket.rootCause}
                  </p>
                  {activeTicket.evidenceArchived ? (
                    <ArchivedEvidenceCard archiveReference={activeTicket.archiveReference} />
                  ) : (
                    activeTicket.afterPhotoDataUrl && (
                      <img
                        src={activeTicket.afterPhotoDataUrl}
                        alt="Foto Después"
                        className="w-full max-h-56 object-cover rounded-lg border border-emerald-200 dark:border-emerald-500/30"
                      />
                    )
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-semibold uppercase">
                      DESPUÉS · Documentación de Cierre
                    </span>
                    {activeTicket.severity === 'Critica' && (
                      <span className="text-xs font-medium text-[#0E2A47] dark:text-sky-400">
                        Al resolver liberará {activeTicket.assetCode}
                      </span>
                    )}
                  </div>

                  <VoiceInput
                    key={`voice-${activeTicket.id}`}
                    value={rootCauseDraft}
                    onChange={setRootCauseDraft}
                    placeholder="Describe la causa raíz y la acción correctiva aplicada (o usa dictado por voz)..."
                  />

                  <PhotoCapture
                    key={`photo-${activeTicket.id}`}
                    photoDataUrl={afterPhotoDraft}
                    onChange={setAfterPhotoDraft}
                    assetCode={activeTicket.assetCode}
                    itemTitle={`DESPUÉS - ${activeTicket.itemTitle}`}
                  />

                  {closureError && (
                    <p className="text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3.5 py-2.5">
                      {closureError}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={isSubmittingClosure}
                    onClick={() => void handleResolveTicket()}
                    className="w-full h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {isSubmittingClosure
                        ? 'Guardando cierre...'
                        : 'Marcar como Resuelto y Liberar Equipo'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-3xl w-full rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/20 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#091626] text-white flex items-center justify-between gap-2">
              <p className="text-sm font-semibold truncate">{lightboxImage.title}</p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="w-full max-h-[75vh] object-contain bg-slate-950"
            />
          </div>
        </div>
      )}

      {/* ISO 9001 / 13485 Mandatory Change Reason Modal for Ticket Status / Cancel */}
      <ChangeReasonModal
        isOpen={Boolean(pendingTicketAction)}
        title={
          pendingTicketAction?.type === 'cancel'
            ? 'Cancelar Ticket de Hallazgo (Soft Delete)'
            : 'Cambiar Estatus de Ticket a "En Proceso"'
        }
        subtitle={
          pendingTicketAction?.type === 'cancel'
            ? `Se cancelará el ticket ${pendingTicketAction.ticket.id} (${pendingTicketAction.ticket.assetCode} — ${pendingTicketAction.ticket.itemTitle}) preservando su registro en base de datos.`
            : pendingTicketAction
              ? `Se iniciará la atención del ticket ${pendingTicketAction.ticket.id} (${pendingTicketAction.ticket.assetCode}) asignado a ${activeActorLabel}.`
              : undefined
        }
        badge={
          pendingTicketAction?.type === 'cancel'
            ? `${pendingTicketAction.ticket.id} · Cancelación (Soft Delete)`
            : pendingTicketAction
              ? `${pendingTicketAction.ticket.id} · Abierto → En Proceso`
              : undefined
        }
        confirmLabel={
          pendingTicketAction?.type === 'cancel' ? 'Confirmar Cancelación' : 'Iniciar Atención'
        }
        variant={pendingTicketAction?.type === 'cancel' ? 'danger' : 'primary'}
        suggestedReasons={
          pendingTicketAction?.type === 'cancel'
            ? [
                'Ticket duplicado de un hallazgo ya abierto',
                'Falso reporte verificado en piso con supervisión',
                'Reclasificado bajo otra orden de mantenimiento',
              ]
            : [
                'Técnico de mantenimiento inicia diagnóstico en equipo',
                'Refacción recibida; inicia reparación correctiva',
                'Atención prioritaria solicitada por líder de turno',
              ]
        }
        isSubmitting={isExecutingTicketAction}
        onCancel={() => setPendingTicketAction(null)}
        onConfirm={(reason) => handleConfirmTicketAction(reason)}
      />
    </div>
  );
};

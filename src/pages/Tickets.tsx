import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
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
import { PhotoCapture } from '../components/PhotoCapture';
import { VoiceInput } from '../components/VoiceInput';
import {
  exportTicketsSummaryToPdf,
  exportTicketsToCsv,
  exportTicketToPdf,
} from '../utils/reportExporter';
import type { Finding, FindingStatus, PlantArea, Severity } from '../types';

const AREAS: ('Todas' | PlantArea)[] = ['Todas', 'GROB 350', 'Nakamura-Tome'];

export const Tickets: React.FC = () => {
  const { user, isSuperAdmin } = useAuth();
  const { findings: allFindings, assets, updateFindingStatus, resolveFinding } = useGemba();
  const activeActorLabel = user ? `${user.name} (#${user.employeeNumber})` : 'Mantenimiento';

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

  const handleMoveToInProgress = async (ticket: Finding) => {
    await updateFindingStatus(ticket.id, 'En Proceso', activeActorLabel);
    setBannerToast(`Ticket ${ticket.id} asignado a ${activeActorLabel} (En Proceso).`);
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
      {/* Steel-Blue Corporate Sub-Header */}
      <section className="-mx-3.5 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-4 bg-[#C2D6E2] dark:bg-slate-800 border-b border-slate-300/80 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#E05252] text-white text-[11px] font-black uppercase tracking-wider mb-1.5">
            <Tag className="w-3 h-3" />
            Tarjetas Rojas &amp; Mantenimiento
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-white tracking-tight">
            Hallazgos y Cierre Antes / Después
          </h1>
          <p className="text-xs sm:text-sm font-bold text-[#0E2A47]/80 dark:text-slate-300">
            Resuelve tickets con causa raíz y foto del Después para regresar la máquina a estado Operativa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredFindings.length === 0}
            onClick={() => exportTicketsSummaryToPdf(filteredFindings, user?.shiftHours)}
            className="min-h-12 px-4 rounded-xl bg-[#0E2A47] hover:bg-[#173d66] dark:bg-[#2E75B6] dark:hover:bg-[#235d94] disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
          >
            <FileDown className="w-4 h-4" />
            <span>Exportar PDF</span>
          </button>

          <button
            type="button"
            disabled={filteredFindings.length === 0}
            onClick={() => exportTicketsToCsv(filteredFindings)}
            className="min-h-12 px-4 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-[#0E2A47] dark:text-emerald-300 font-extrabold text-xs sm:text-sm flex items-center gap-2 cursor-pointer transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#74B85B]" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </section>

      {/* Status Counters */}
      <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
        <span className="px-3 py-1.5 rounded-lg bg-[#E05252]/15 border border-[#E05252]/40 text-[#b52b2b] dark:text-red-300">
          {openCount} Abiertos
        </span>
        <span className="px-3 py-1.5 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300">
          {inProgressCount} En Proceso
        </span>
        <span className="px-3 py-1.5 rounded-lg bg-[#74B85B]/15 border border-[#74B85B]/40 text-[#2b6318] dark:text-[#74B85B]">
          {resolvedCount} Resueltos
        </span>
      </div>

      {bannerToast && (
        <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B] px-4 py-3 text-sm font-bold text-[#2b6318] dark:text-[#98db7f] flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#74B85B] shrink-0" />
            {bannerToast}
          </span>
          <button
            type="button"
            onClick={() => setBannerToast(null)}
            className="cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
            {(['Todos', 'Abierto', 'En Proceso', 'Resuelto'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-12 px-4 rounded-xl text-sm font-extrabold whitespace-nowrap border transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#2E75B6] border-[#2E75B6] text-white'
                    : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
            {(['Todas', 'Critica', 'Media', 'Leve'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`min-h-12 px-3.5 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap border transition-colors cursor-pointer ${
                  severityFilter === sev
                    ? sev === 'Critica'
                      ? 'bg-[#E05252] border-[#E05252] text-white'
                      : sev === 'Media'
                        ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0E2A47]'
                        : 'bg-[#4F7CAC] border-[#4F7CAC] text-white'
                    : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]'
                }`}
              >
                {sev === 'Critica' ? 'Crítica' : sev}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pt-2 border-t border-slate-200 dark:border-slate-800">
          <span className="text-xs font-extrabold text-slate-500 dark:text-slate-400 flex items-center gap-1 shrink-0 mr-1">
            <MapPin className="w-3.5 h-3.5 text-[#2E75B6]" />
            Área:
          </span>
          {AREAS.map((area) => (
            <button
              key={area}
              type="button"
              onClick={() => setAreaFilter(area)}
              className={`min-h-10 px-3.5 rounded-lg text-xs font-extrabold whitespace-nowrap border transition-colors cursor-pointer ${
                areaFilter === area
                  ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                  : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400'
              }`}
            >
              {area}
            </button>
          ))}
        </div>
      </section>

      {/* Tickets Grid */}
      {filteredFindings.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-10 text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-[#74B85B] mx-auto" />
          <h3 className="text-lg font-extrabold text-[#0E2A47] dark:text-white">
            Sin tickets en esta vista
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Ajusta los filtros de estatus, prioridad o área para ver otros registros.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredFindings.map((ticket) => {
            const machine = assets.find((a) => a.id === ticket.assetId);
            const topStrip =
              ticket.status === 'Resuelto'
                ? 'bg-[#74B85B]'
                : ticket.severity === 'Critica'
                  ? 'bg-[#E05252]'
                  : ticket.severity === 'Media'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#2E75B6]';

            const sevStyle =
              ticket.severity === 'Critica'
                ? 'bg-[#E05252] text-white'
                : ticket.severity === 'Media'
                  ? 'bg-[#F59E0B] text-[#0E2A47]'
                  : 'bg-[#4F7CAC] text-white';

            const statusStyle =
              ticket.status === 'Resuelto'
                ? 'bg-[#74B85B]/15 border-[#74B85B]/40 text-[#2b6318] dark:text-[#74B85B]'
                : ticket.status === 'En Proceso'
                  ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300'
                  : 'bg-[#E05252]/15 border-[#E05252]/40 text-[#b52b2b] dark:text-red-300';

            return (
              <article
                key={ticket.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between"
              >
                <div className={`h-1.5 ${topStrip}`} />
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                          {ticket.id}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#ECEFF1] dark:bg-slate-800 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200">
                          {ticket.assetCode}
                        </span>
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {ticket.area}
                        </span>
                        {!ticket.synced && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F59E0B]/20 text-[#92400e] dark:text-amber-300 text-[11px] font-bold">
                            <CloudOff className="w-3 h-3" />
                            Local
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className={`px-2.5 py-1 rounded-lg text-xs font-extrabold ${sevStyle}`}>
                          {ticket.severity === 'Critica' ? 'Crítica · Paro' : ticket.severity}
                        </span>
                        <span className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold ${statusStyle}`}>
                          {ticket.status}
                        </span>
                      </div>
                    </div>

                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
                        {ticket.assetName} — {ticket.itemTitle}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                        {ticket.description}
                      </p>
                    </div>

                    {ticket.rootCause && (
                      <div className="rounded-xl bg-[#74B85B]/12 border border-[#74B85B]/40 p-3 space-y-1">
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2b6318] dark:text-[#74B85B]">
                          Causa Raíz / Acción Correctiva ({ticket.resolvedAt ?? 'Resuelto'})
                        </p>
                        <p className="text-xs sm:text-sm text-[#0E2A47] dark:text-emerald-100">
                          {ticket.rootCause}
                        </p>
                      </div>
                    )}

                    {(ticket.photoDataUrl || ticket.afterPhotoDataUrl) && (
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
                            className="rounded-xl overflow-hidden border border-[#E05252]/50 hover:border-[#2E75B6] transition-colors relative cursor-pointer"
                          >
                            <img
                              src={ticket.photoDataUrl}
                              alt={`Evidencia Antes ${ticket.id}`}
                              className="w-full h-36 object-cover"
                            />
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#E05252] text-[10px] font-black text-white">
                              ANTES
                            </span>
                            <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-[#0E2A47]/85 text-[10px] font-bold text-white inline-flex items-center gap-1">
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
                            className="rounded-xl overflow-hidden border border-[#74B85B]/60 hover:border-[#2E75B6] transition-colors relative cursor-pointer"
                          >
                            <img
                              src={ticket.afterPhotoDataUrl}
                              alt={`Evidencia Después ${ticket.id}`}
                              className="w-full h-36 object-cover"
                            />
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#74B85B] text-[10px] font-black text-white">
                              DESPUÉS
                            </span>
                            <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-[#0E2A47]/85 text-[10px] font-bold text-white inline-flex items-center gap-1">
                              <ImageIcon className="w-3 h-3" />
                              Ampliar
                            </span>
                          </button>
                        )}
                      </div>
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
                          <strong className="text-[#0E2A47] dark:text-slate-200">
                            {machine.status}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    {ticket.status !== 'Resuelto' ? (
                      <button
                        type="button"
                        onClick={() => openClosureModal(ticket)}
                        className="min-h-12 flex-1 px-4 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Wrench className="w-4 h-4" />
                        <span>Atender / Cerrar (Antes-Después)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openClosureModal(ticket)}
                        className="min-h-12 flex-1 px-4 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#2b6318] dark:text-[#74B85B]" />
                        <span>Ver Cierre Antes/Después</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void exportTicketToPdf(ticket)}
                      className="min-h-12 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <FileDown className="w-4 h-4" />
                      <span>PDF</span>
                    </button>
                  </div>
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
            className="max-w-2xl w-full my-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-extrabold text-[#92C020]">
                    {activeTicket.id}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white/15 text-xs font-bold">
                    {activeTicket.assetCode}
                  </span>
                  <span className="text-xs text-[#C2D6E2]">{activeTicket.area}</span>
                </div>
                <h2 className="text-lg font-extrabold mt-1">
                  Flujo de Cierre Antes / Después — {activeTicket.assetName}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeClosureModal}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
              <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-[#E05252]/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-md bg-[#E05252] text-white text-xs font-black uppercase">
                    ANTES · Hallazgo Reportado
                  </span>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {activeTicket.reportedBy} · {activeTicket.createdAt}
                  </span>
                </div>
                <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
                  {activeTicket.itemTitle}
                </p>
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  {activeTicket.description}
                </p>
                {activeTicket.photoDataUrl && (
                  <img
                    src={activeTicket.photoDataUrl}
                    alt="Foto Antes"
                    className="w-full max-h-48 object-cover rounded-xl border border-slate-300 dark:border-slate-800"
                  />
                )}
              </div>

              {activeTicket.status === 'Abierto' && (
                <button
                  type="button"
                  onClick={() => void handleMoveToInProgress(activeTicket)}
                  className="w-full min-h-14 rounded-xl bg-[#F59E0B] hover:brightness-95 text-[#0E2A47] font-black text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  <Wrench className="w-5 h-5" />
                  <span>Cambiar a "En Proceso" (Iniciar Reparación)</span>
                </button>
              )}

              {activeTicket.status === 'Resuelto' ? (
                <div className="rounded-xl bg-[#74B85B]/15 border border-[#74B85B]/50 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-1 rounded-md bg-[#74B85B] text-white text-xs font-black uppercase">
                      DESPUÉS · Resuelto ({activeTicket.resolvedAt})
                    </span>
                    <span className="text-xs font-bold text-[#2b6318] dark:text-[#98db7f]">
                      {activeTicket.resolvedBy}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[#0E2A47] dark:text-white">
                    {activeTicket.rootCause}
                  </p>
                  {activeTicket.afterPhotoDataUrl && (
                    <img
                      src={activeTicket.afterPhotoDataUrl}
                      alt="Foto Después"
                      className="w-full max-h-56 object-cover rounded-xl border border-[#74B85B]/40"
                    />
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-[#ECEFF1]/65 dark:bg-slate-950 border border-[#74B85B]/60 p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-300 dark:border-slate-800 pb-3">
                    <span className="px-2.5 py-1 rounded-md bg-[#74B85B] text-white text-xs font-black uppercase">
                      DESPUÉS · Documentación de Cierre Mantenimiento
                    </span>
                    {activeTicket.severity === 'Critica' && (
                      <span className="text-[11px] font-extrabold text-[#2E75B6] dark:text-cyan-300">
                        Al resolver liberará {activeTicket.assetCode}
                      </span>
                    )}
                  </div>

                  <VoiceInput
                    value={rootCauseDraft}
                    onChange={setRootCauseDraft}
                    placeholder="Describe la causa raíz y la acción correctiva aplicada (o usa dictado por voz)..."
                  />

                  <PhotoCapture
                    photoDataUrl={afterPhotoDraft}
                    onChange={setAfterPhotoDraft}
                    assetCode={activeTicket.assetCode}
                    itemTitle={`DESPUÉS - ${activeTicket.itemTitle}`}
                  />

                  {closureError && (
                    <p className="text-xs sm:text-sm font-bold text-[#92400e] dark:text-amber-200 bg-[#F59E0B]/15 border border-[#F59E0B]/50 rounded-xl px-3.5 py-2.5">
                      {closureError}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={isSubmittingClosure}
                    onClick={() => void handleResolveTicket()}
                    className="w-full min-h-14 rounded-xl bg-[#74B85B] hover:bg-[#62a14c] disabled:opacity-60 text-white font-black text-base flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <CheckCircle2 className="w-5 h-5" />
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
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-3xl w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0E2A47] text-white flex items-center justify-between gap-2">
              <p className="text-sm font-extrabold truncate">{lightboxImage.title}</p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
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
    </div>
  );
};

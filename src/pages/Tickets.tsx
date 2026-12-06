import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  CloudOff,
  Eye,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  Image as ImageIcon,
  KeyRound,
  Lock,
  MapPin,
  OctagonAlert,
  Plus,
  ShieldCheck,
  Siren,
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
import {
  PLANT_AREAS,
  getAssetStatusDisplay,
  isAssetMechanicalFault,
  isAssetStopped,
  type Finding,
  type PlantArea,
  type Severity,
} from '../types';

export const Tickets: React.FC = () => {
  const navigate = useNavigate();
  const { user, isSuperAdmin, isSupervisor, canReportPlantIncidents } = useAuth();
  const {
    findings: allFindings,
    assets,
    createQuickTicket,
    resolveFinding,
    cancelFinding,
  } = useGemba();
  const activeActorLabel = user ? `${user.name} (#${user.employeeNumber})` : 'Mantenimiento';
  const canCancelTickets = isSuperAdmin || isSupervisor;
  const canBrowseAllDepts = isSuperAdmin || user?.department === 'Mantenimiento';

  const scopedAssets = useMemo(
    () =>
      (canBrowseAllDepts
        ? assets
        : assets.filter(
            (a) => (a.department ?? 'Maquinado') === (user?.department ?? 'Maquinado')
          )
      ).sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true })),
    [assets, canBrowseAllDepts, user?.department]
  );

  // Non-super_admin users only see findings from their own department; super_admin & Mantenimiento see all plant findings
  const findings = useMemo(
    () =>
      canBrowseAllDepts
        ? allFindings
        : allFindings.filter(
            (f) => (f.department ?? 'Maquinado') === (user?.department ?? 'Maquinado')
          ),
    [allFindings, canBrowseAllDepts, user?.department]
  );

  const availableAreas = useMemo<('Todas' | PlantArea)[]>(() => {
    const scopedAreas = [
      ...PLANT_AREAS,
      ...scopedAssets.map((a) => a.area),
      ...findings.map((f) => f.area),
    ];
    return ['Todas', ...Array.from(new Set<PlantArea>(scopedAreas))];
  }, [scopedAssets, findings]);

  const [statusFilter, setStatusFilter] = useState<'Todos' | 'Abierto' | 'Resuelto'>('Todos');
  const [severityFilter, setSeverityFilter] = useState<'Todas' | Severity>('Todas');
  const [areaFilter, setAreaFilter] = useState<'Todas' | PlantArea>('Todas');

  // --- CENTRALIZED "+ NUEVO HALLAZGO / REPORTAR FALLA" MODAL STATE ---
  const [showNewFindingModal, setShowNewFindingModal] = useState(false);
  const [newAssetId, setNewAssetId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newSeverity, setNewSeverity] = useState<Severity>('Media');
  const [newStopMachine, setNewStopMachine] = useState(false);
  const [newPhotoDataUrl, setNewPhotoDataUrl] = useState<string | undefined>(undefined);
  const [newFindingError, setNewFindingError] = useState<string | null>(null);
  const [isCreatingFinding, setIsCreatingFinding] = useState(false);

  // --- CLOSURE & ELECTRONIC SIGNATURE STATE ---
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [rootCauseDraft, setRootCauseDraft] = useState('');
  const [afterPhotoDraft, setAfterPhotoDraft] = useState<string | undefined>(undefined);
  const [signaturePassword, setSignaturePassword] = useState('');
  const [showSignaturePassword, setShowSignaturePassword] = useState(false);
  const [closureError, setClosureError] = useState<string | null>(null);
  const [isSubmittingClosure, setIsSubmittingClosure] = useState(false);
  const [bannerToast, setBannerToast] = useState<string | null>(null);

  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const [pendingCancelTicket, setPendingCancelTicket] = useState<Finding | null>(null);
  const [isExecutingTicketAction, setIsExecutingTicketAction] = useState(false);

  const activeTicket: Finding | null = useMemo(
    () => findings.find((f) => f.id === activeTicketId) ?? null,
    [findings, activeTicketId]
  );

  const activeTicketWillReleaseMachine = useMemo(() => {
    if (!activeTicket || activeTicket.status === 'Resuelto') return false;
    const machine = assets.find((a) => a.id === activeTicket.assetId);
    if (!machine || !isAssetMechanicalFault(machine)) return false;
    const otherStoppingTickets = allFindings.filter(
      (f) =>
        f.assetId === activeTicket.assetId &&
        f.id !== activeTicket.id &&
        f.status !== 'Resuelto' &&
        (f.status as string) !== 'Cerrado' &&
        (Boolean(f.stoppedMachine) || f.severity === 'Critica')
    );
    return otherStoppingTickets.length === 0;
  }, [activeTicket, assets, allFindings]);

  const selectedNewAsset = useMemo(
    () => scopedAssets.find((a) => a.id === newAssetId) ?? null,
    [scopedAssets, newAssetId]
  );

  const openNewFindingModal = () => {
    setNewAssetId(scopedAssets[0]?.id ?? '');
    setNewTitle('');
    setNewDescription('');
    setNewSeverity('Media');
    setNewStopMachine(false);
    setNewPhotoDataUrl(undefined);
    setNewFindingError(null);
    setShowNewFindingModal(true);
  };

  const handleSelectNewSeverity = (sev: Severity) => {
    setNewSeverity(sev);
    if (sev === 'Critica') {
      setNewStopMachine(true);
    }
  };

  const handleCreateNewFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewFindingError(null);
    if (!newAssetId) {
      setNewFindingError('Selecciona la máquina donde se detectó la falla o hallazgo.');
      return;
    }
    if (newDescription.trim().length < 5) {
      setNewFindingError('Describe o dicta el fallo detectado (mínimo 5 caracteres).');
      return;
    }

    setIsCreatingFinding(true);
    try {
      const created = await createQuickTicket({
        assetId: newAssetId,
        category: 'TPM',
        itemTitle: newTitle.trim() || 'Reporte de Falla / Hallazgo',
        description: newDescription.trim(),
        severity: newSeverity,
        photoDataUrl: newPhotoDataUrl,
        stopMachine: newStopMachine,
      });

      if (!created) {
        setNewFindingError('No se encontró la máquina seleccionada. Intenta de nuevo.');
        return;
      }

      setShowNewFindingModal(false);
      setBannerToast(
        newStopMachine
          ? `Hallazgo ${created.id} registrado. Máquina ${created.assetCode} marcada como DETENIDA / CON FALLA (exenta de TPM hasta su alta operativa).`
          : `Hallazgo ${created.id} registrado correctamente para ${created.assetCode}.`
      );
    } finally {
      setIsCreatingFinding(false);
    }
  };

  const filteredFindings = useMemo(() => {
    return findings.filter((f) => {
      const okStatus =
        statusFilter === 'Todos'
          ? true
          : statusFilter === 'Abierto'
            ? f.status !== 'Resuelto'
            : f.status === 'Resuelto';
      const okSeverity = severityFilter === 'Todas' || f.severity === severityFilter;
      const okArea = areaFilter === 'Todas' || f.area === areaFilter;
      return okStatus && okSeverity && okArea;
    });
  }, [findings, statusFilter, severityFilter, areaFilter]);

  const openCount = findings.filter((f) => f.status !== 'Resuelto').length;
  const resolvedCount = findings.filter((f) => f.status === 'Resuelto').length;

  const openClosureModal = (ticket: Finding) => {
    setActiveTicketId(ticket.id);
    setRootCauseDraft(ticket.rootCause ?? '');
    setAfterPhotoDraft(ticket.afterPhotoDataUrl);
    setSignaturePassword('');
    setShowSignaturePassword(false);
    setClosureError(null);
  };

  const closeClosureModal = () => {
    setActiveTicketId(null);
    setSignaturePassword('');
    setShowSignaturePassword(false);
    setClosureError(null);
  };

  const handleConfirmCancelTicket = async (reason: string) => {
    if (!pendingCancelTicket || isExecutingTicketAction) return;
    setIsExecutingTicketAction(true);
    try {
      const ticket = pendingCancelTicket;
      const res = await cancelFinding(ticket.id, reason);
      if (!res.ok) {
        setBannerToast(res.error ?? `No se pudo cancelar el ticket ${ticket.id}.`);
      } else {
        if (activeTicketId === ticket.id) closeClosureModal();
        setBannerToast(
          `Ticket ${ticket.id} cancelado (Soft Delete) y registrado en Bitácora de Auditoría.`
        );
      }
      setPendingCancelTicket(null);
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

    if (activeTicketWillReleaseMachine && signaturePassword.trim().length < 4) {
      setClosureError(
        'Ingresa tu contraseña personal para completar la firma electrónica y regresar la máquina a estado Operativa.'
      );
      return;
    }

    setIsSubmittingClosure(true);
    setClosureError(null);
    try {
      const res = await resolveFinding(activeTicket.id, {
        rootCause: rootCauseDraft,
        afterPhotoDataUrl: afterPhotoDraft,
        resolvedBy: activeActorLabel,
        signaturePassword: activeTicketWillReleaseMachine ? signaturePassword : undefined,
      });

      if (!res.ok) {
        setClosureError(res.error ?? 'No se pudo cerrar el hallazgo. Verifica tu firma electrónica.');
        return;
      }

      setBannerToast(
        res.assetRestoredToOperational
          ? `Hallazgo ${activeTicket.id} RESUELTO${res.signatureId ? ` (Firma ${res.signatureId})` : ''} — Máquina ${activeTicket.assetCode} regresó a estado OPERATIVA y se reincorporó a la rutina TPM.`
          : `Hallazgo ${activeTicket.id} marcado como RESUELTO con evidencia Antes/Después.`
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
            onClick={openNewFindingModal}
            className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>+ Nuevo Hallazgo / Reportar Falla</span>
          </button>

          {canReportPlantIncidents && (
            <button
              type="button"
              onClick={() => navigate('/incidencias-planta')}
              title="Reportar apagón, falta de agua, combustible de montacargas o falta de químico"
              className="h-10 px-4 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
            >
              <Siren className="w-4 h-4 shrink-0" />
              <span>Reportar Incidencia de Planta</span>
            </button>
          )}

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
            {(['Todos', 'Abierto', 'Resuelto'] as const).map((st) => (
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

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(ticket.stoppedMachine || ticket.severity === 'Critica') && ticket.status !== 'Resuelto' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold">
                          <OctagonAlert className="w-3 h-3" />
                          Máquina Detenida
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${sevStyle}`}>
                        {ticket.severity === 'Critica' ? 'Crítica' : ticket.severity}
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
                        <strong
                          className={`font-semibold ${
                            isAssetStopped(machine)
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-900 dark:text-slate-200'
                          }`}
                        >
                          {getAssetStatusDisplay(machine.status)}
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
                      <span>Resolver / Dar de Alta</span>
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
                      onClick={() => setPendingCancelTicket(ticket)}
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
                    {activeTicketWillReleaseMachine && (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        <KeyRound className="w-3.5 h-3.5" />
                        Requiere firma electrónica para liberar {activeTicket.assetCode}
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

                  {activeTicketWillReleaseMachine && (
                    <div className="rounded-xl border border-[#0E2A47]/25 dark:border-sky-500/35 bg-white dark:bg-slate-950/70 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                          <KeyRound className="w-4 h-4 text-[#0E2A47] dark:text-[#92C020]" />
                          Firma Electrónica de Alta de Máquina (21 CFR Part 11)
                        </span>
                        <span className="rounded-full bg-[#0E2A47] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#92C020]">
                          {user?.name ?? 'Usuario'} (#{user?.employeeNumber ?? '—'})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        Al confirmar tu contraseña certificas que la falla fue corregida, el equipo{' '}
                        <strong>{activeTicket.assetCode}</strong> regresa a estado{' '}
                        <strong>Operativa</strong>, se detiene el tiempo muerto y se reincorpora a la
                        rutina TPM.
                      </p>
                      <div className="space-y-1">
                        <label
                          htmlFor="ticket-release-esig-pwd"
                          className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300"
                        >
                          <Lock className="w-3.5 h-3.5 text-slate-400" />
                          Contraseña personal para firmar <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <input
                            id="ticket-release-esig-pwd"
                            type={showSignaturePassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            value={signaturePassword}
                            onChange={(e) => {
                              setSignaturePassword(e.target.value);
                              setClosureError(null);
                            }}
                            placeholder="Ingresa tu contraseña de acceso"
                            className="w-full h-10 pl-3.5 pr-10 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignaturePassword((prev) => !prev)}
                            aria-label={showSignaturePassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {showSignaturePassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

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
                        ? 'Verificando y guardando cierre...'
                        : activeTicketWillReleaseMachine
                          ? 'Firmar, Resolver y Liberar Máquina a Operativa'
                          : 'Marcar como Resuelto'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CENTRALIZED "+ NUEVO HALLAZGO / REPORTAR FALLA" MODAL */}
      {showNewFindingModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-finding-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => !isCreatingFinding && setShowNewFindingModal(false)}
        >
          <div
            className="max-w-xl w-full my-auto rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091626] text-white flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#92C020]">
                  Reporte Centralizado de Fallas · Hallazgos
                </p>
                <h2 id="new-finding-modal-title" className="text-base sm:text-lg font-bold tracking-tight mt-0.5">
                  Nuevo Hallazgo / Reportar Falla
                </h2>
              </div>
              <button
                type="button"
                disabled={isCreatingFinding}
                onClick={() => setShowNewFindingModal(false)}
                aria-label="Cerrar"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateNewFinding} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              {/* Machine Selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="new-finding-machine"
                  className="text-xs font-bold text-slate-700 dark:text-slate-200 block"
                >
                  Máquina / Estación <span className="text-rose-500">*</span>
                </label>
                {scopedAssets.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2">
                    No hay máquinas registradas en tu departamento. Solicita a Administración darlas de alta.
                  </p>
                ) : (
                  <select
                    id="new-finding-machine"
                    required
                    value={newAssetId}
                    onChange={(e) => {
                      setNewAssetId(e.target.value);
                      setNewFindingError(null);
                    }}
                    className="w-full h-11 px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm font-semibold text-slate-900 dark:text-white outline-none"
                  >
                    <option value="">Selecciona una máquina...</option>
                    {scopedAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name} ({a.area}) · {getAssetStatusDisplay(a.status)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Short Fault Title */}
              <div className="space-y-1.5">
                <label
                  htmlFor="new-finding-title"
                  className="text-xs font-bold text-slate-700 dark:text-slate-200 block"
                >
                  Título o Componente Afectado (opcional)
                </label>
                <input
                  id="new-finding-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Ej. Fuga de coolant, Alarma de spindle, Sensor de puerta..."
                  className="w-full h-10 px-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
                />
              </div>

              {/* Fault Description with Voice Dictation */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  Descripción del Fallo (texto o dictado por voz) <span className="text-rose-500">*</span>
                </span>
                <VoiceInput
                  value={newDescription}
                  onChange={(val) => {
                    setNewDescription(val);
                    setNewFindingError(null);
                  }}
                  placeholder="Describe o dicta exactamente el fallo detectado en la máquina..."
                />
              </div>

              {/* Severity Selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  Severidad <span className="text-rose-500">*</span>
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        value: 'Leve',
                        label: 'Leve',
                        sub: 'Seguimiento',
                        active:
                          'bg-[#0E2A47] dark:bg-[#2E75B6] text-white border-[#0E2A47] dark:border-[#2E75B6]',
                      },
                      {
                        value: 'Media',
                        label: 'Media',
                        sub: 'Atención Manto.',
                        active: 'bg-amber-500 text-slate-950 border-amber-500',
                      },
                      {
                        value: 'Critica',
                        label: 'Crítica',
                        sub: 'Falla grave',
                        active: 'bg-rose-600 text-white border-rose-600',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectNewSeverity(opt.value)}
                      className={`py-2 px-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                        newSeverity === opt.value
                          ? opt.active
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="block text-xs font-bold">{opt.label}</span>
                      <span className="block text-[10px] opacity-80">{opt.sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* PROMINENT TOGGLE: STOP MACHINE / OUT OF SERVICE (EXEMPT FROM TPM) */}
              <div
                className={`rounded-xl border-2 p-4 transition-colors ${
                  newStopMachine
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-500 dark:border-rose-500/70'
                    : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
                }`}
              >
                <label className="flex items-start justify-between gap-3 cursor-pointer select-none">
                  <div className="space-y-1 min-w-0">
                    <span
                      className={`flex items-center gap-1.5 text-sm font-extrabold ${
                        newStopMachine
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      <OctagonAlert
                        className={`w-4 h-4 shrink-0 ${
                          newStopMachine ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                        }`}
                      />
                      Detener máquina por esta falla (Fuera de servicio)
                    </span>
                    <p
                      className={`text-xs leading-relaxed ${
                        newStopMachine
                          ? 'text-rose-700/90 dark:text-rose-200/85'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {newStopMachine
                        ? 'La máquina pasará a "Detenida / Con Falla", iniciará su cronómetro de tiempo muerto en el Tablero en Vivo y quedará EXENTA de TPM (sin omisiones) hasta su cierre y firma electrónica.'
                        : 'Actívalo si esta falla impide operar el equipo. Se activa automáticamente en severidad Crítica, pero puedes activarlo en cualquier hallazgo.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={newStopMachine}
                    onClick={() => setNewStopMachine((prev) => !prev)}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer mt-0.5 ${
                      newStopMachine ? 'bg-rose-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                        newStopMachine ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </label>
              </div>

              {/* Optional Compressed Photo */}
              <PhotoCapture
                photoDataUrl={newPhotoDataUrl}
                onChange={setNewPhotoDataUrl}
                assetCode={selectedNewAsset?.code ?? 'EQUIPO'}
                itemTitle={newTitle.trim() || 'Hallazgo'}
                optional
              />

              {newFindingError && (
                <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3.5 py-2.5">
                  {newFindingError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isCreatingFinding}
                  onClick={() => setShowNewFindingModal(false)}
                  className="h-11 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingFinding || scopedAssets.length === 0}
                  className={`h-11 px-5 rounded-lg disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                    newStopMachine
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B]'
                  }`}
                >
                  {newStopMachine ? <OctagonAlert className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>
                    {isCreatingFinding
                      ? 'Guardando hallazgo...'
                      : newStopMachine
                        ? 'Guardar y Detener Máquina'
                        : 'Guardar Hallazgo'}
                  </span>
                </button>
              </div>
            </form>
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

      {/* ISO 9001 / 13485 Mandatory Change Reason Modal for Ticket Cancel */}
      <ChangeReasonModal
        isOpen={Boolean(pendingCancelTicket)}
        title="Cancelar Ticket de Hallazgo (Soft Delete)"
        subtitle={
          pendingCancelTicket
            ? `Se cancelará el ticket ${pendingCancelTicket.id} (${pendingCancelTicket.assetCode} — ${pendingCancelTicket.itemTitle}) preservando su registro en base de datos.`
            : undefined
        }
        badge={
          pendingCancelTicket
            ? `${pendingCancelTicket.id} · Cancelación (Soft Delete)`
            : undefined
        }
        confirmLabel="Confirmar Cancelación"
        variant="danger"
        suggestedReasons={[
          'Ticket duplicado de un hallazgo ya abierto',
          'Falso reporte verificado en piso con supervisión',
          'Reclasificado bajo otra orden de mantenimiento',
        ]}
        isSubmitting={isExecutingTicketAction}
        onCancel={() => setPendingCancelTicket(null)}
        onConfirm={(reason) => handleConfirmCancelTicket(reason)}
      />
    </div>
  );
};

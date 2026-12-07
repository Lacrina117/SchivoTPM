import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Lock,
  Search,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { DEPARTMENTS, type AuditActionType, type AuditEntityType, type Department } from '../types';
import { exportAuditLogsToCsv, exportAuditLogsToPdf } from '../utils/reportExporter';
import { formatAuditChangePair, translateRole } from '../utils/reportFormatter';

interface AuditLogsPanelProps {
  initialDepartment?: Department | 'ALL';
}

const ACTION_META: Record<
  AuditActionType,
  { label: string; badgeClass: string }
> = {
  CREATE: {
    label: 'ALTA',
    badgeClass:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
  UPDATE: {
    label: 'EDICIÓN',
    badgeClass:
      'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  },
  SOFT_DELETE: {
    label: 'SOFT DELETE',
    badgeClass:
      'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
  },
  STATUS_CHANGE: {
    label: 'CAMBIO ESTADO',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  ARCHIVE_PURGE_MEDIA: {
    label: 'DEPURACIÓN ARCHIVO',
    badgeClass:
      'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800',
  },
};

const ENTITY_META: Record<AuditEntityType, string> = {
  user: 'Usuario',
  machine: 'Máquina / Registro',
  tpm_template: 'Plantilla TPM',
  ticket: 'Ticket / Hallazgo',
  plant_incident: 'Incidencia Planta',
  archive: 'Archivo Mensual',
  electronic_signature: 'Firma Electrónica',
  sqdcp_log: 'Tablero SQDCP',
};

type QuickDateRange = 'today' | '7d' | '30d' | 'all' | 'custom';

function toLocalDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const AuditLogsPanel: React.FC<AuditLogsPanelProps> = ({ initialDepartment = 'ALL' }) => {
  const { auditLogs } = useGemba();
  const { user, isSuperAdmin } = useAuth();

  const [quickRange, setQuickRange] = useState<QuickDateRange>('30d');
  const [dateFrom, setDateFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return toLocalDateInput(d);
  });
  const [dateTo, setDateTo] = useState<string>(() => toLocalDateInput(new Date()));
  const [departmentFilter, setDepartmentFilter] = useState<Department | 'ALL'>(initialDepartment);
  const [entityFilter, setEntityFilter] = useState<AuditEntityType | 'ALL'>('ALL');
  const [actionFilter, setActionFilter] = useState<AuditActionType | 'ALL'>('ALL');
  const [actorFilter, setActorFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const applyQuickRange = (range: QuickDateRange) => {
    setQuickRange(range);
    const today = new Date();
    if (range === 'today') {
      const str = toLocalDateInput(today);
      setDateFrom(str);
      setDateTo(str);
    } else if (range === '7d') {
      const from = new Date();
      from.setDate(from.getDate() - 7);
      setDateFrom(toLocalDateInput(from));
      setDateTo(toLocalDateInput(today));
    } else if (range === '30d') {
      const from = new Date();
      from.setDate(from.getDate() - 30);
      setDateFrom(toLocalDateInput(from));
      setDateTo(toLocalDateInput(today));
    } else if (range === 'all') {
      setDateFrom('');
      setDateTo('');
    }
  };

  const uniqueActors = useMemo(() => {
    const map = new Map<string, string>();
    for (const log of auditLogs) {
      if (!map.has(log.actorId)) {
        map.set(log.actorId, `${log.actorName} (#${log.actorId})`);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return auditLogs.filter((log) => {
      if (departmentFilter !== 'ALL' && log.department !== departmentFilter) return false;
      if (entityFilter !== 'ALL' && log.entityType !== entityFilter) return false;
      if (actionFilter !== 'ALL' && log.actionType !== actionFilter) return false;
      if (actorFilter !== 'ALL' && log.actorId !== actorFilter) return false;

      const ts = Date.parse(log.serverTimestamp);
      if (fromMs !== null && !Number.isNaN(ts) && ts < fromMs) return false;
      if (toMs !== null && !Number.isNaN(ts) && ts > toMs) return false;

      if (q) {
        const haystack = [
          log.id,
          log.actorId,
          log.actorName,
          log.actorRole,
          log.department,
          log.entityId,
          ENTITY_META[log.entityType] ?? log.entityType,
          ACTION_META[log.actionType]?.label ?? log.actionType,
          log.reason,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [auditLogs, departmentFilter, entityFilter, actionFilter, actorFilter, dateFrom, dateTo, searchQuery]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    parts.push(departmentFilter === 'ALL' ? 'Todos los Deptos.' : departmentFilter);
    if (entityFilter !== 'ALL') parts.push(ENTITY_META[entityFilter]);
    if (actionFilter !== 'ALL') parts.push(ACTION_META[actionFilter].label);
    if (actorFilter !== 'ALL') parts.push(`Actor #${actorFilter}`);
    if (dateFrom || dateTo) parts.push(`${dateFrom || 'Inicio'} a ${dateTo || 'Hoy'}`);
    return parts.join(' · ');
  }, [departmentFilter, entityFilter, actionFilter, actorFilter, dateFrom, dateTo]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center dark:border-red-900/60 dark:bg-red-950/30">
        <Lock className="mx-auto mb-2 h-8 w-8 text-red-500" />
        <p className="text-sm font-bold text-red-900 dark:text-red-200">
          Acceso restringido exclusivamente al Administrador Principal (super_admin).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compliance Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0E2A47] text-[#92C020] shadow-sm">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Bitácora Inmutable de Auditoría
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                <Lock className="h-3 w-3" />
                ISO 9001 / ISO 13485 · Solo Lectura
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Registro protegido contra edición o borrado (<code className="font-mono text-[11px]">audit_logs</code>).
              Incluye marca de tiempo del servidor, actor, motivo obligatorio y estado antes/después.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportAuditLogsToCsv(filteredLogs, filterSummary)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() =>
              exportAuditLogsToPdf(
                filteredLogs,
                filterSummary,
                user ? `${user.name} (#${user.employeeNumber})` : 'Admin Principal'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E2A47] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition-colors hover:bg-[#163a61] dark:bg-[#2E75B6] dark:hover:bg-[#3b84c7]"
          >
            <Download className="h-4 w-4" />
            Exportar PDF
          </button>
        </div>
      </div>

      {/* Filters Card */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <Filter className="h-3.5 w-3.5 text-[#2E75B6]" />
            Filtros de Auditoría
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hoy' },
                { id: '7d', label: '7 días' },
                { id: '30d', label: '30 días' },
                { id: 'all', label: 'Todo el historial' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => applyQuickRange(pill.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  quickRange === pill.id
                    ? 'bg-[#0E2A47] text-white dark:bg-[#2E75B6]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por motivo, ID, actor..."
              className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#2E75B6] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value as Department | 'ALL')}
              aria-label="Filtrar por departamento"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#2E75B6] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="ALL">Todos los Deptos.</option>
              {DEPARTMENTS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value as AuditEntityType | 'ALL')}
              aria-label="Filtrar por tipo de entidad"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#2E75B6] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="ALL">Todas las Entidades</option>
              <option value="tpm_template">Plantillas TPM</option>
              <option value="user">Usuarios / Roles</option>
              <option value="machine">Máquinas / Registros</option>
              <option value="ticket">Tickets / Hallazgos</option>
              <option value="plant_incident">Incidencias Planta</option>
              <option value="archive">Archivo Mensual</option>
              <option value="electronic_signature">Firma Electrónica</option>
            </select>
          </div>

          <div>
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value as AuditActionType | 'ALL')}
              aria-label="Filtrar por acción"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#2E75B6] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="ALL">Todas las Acciones</option>
              <option value="CREATE">Alta (CREATE)</option>
              <option value="UPDATE">Edición (UPDATE)</option>
              <option value="STATUS_CHANGE">Cambio de Estado</option>
              <option value="SOFT_DELETE">Desactivación (SOFT DELETE)</option>
              <option value="ARCHIVE_PURGE_MEDIA">Depuración de Evidencias (ARCHIVE)</option>
            </select>
          </div>

          <div>
            <select
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              aria-label="Filtrar por usuario"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-[#2E75B6] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="ALL">Todos los Usuarios</option>
              {uniqueActors.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Date inputs row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Desde:
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setQuickRange('custom');
                  setDateFrom(e.target.value);
                }}
                className="ml-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
            </label>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Hasta:
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setQuickRange('custom');
                  setDateTo(e.target.value);
                }}
                className="ml-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
            </label>
          </div>
          <span className="font-bold text-slate-600 dark:text-slate-300">
            Mostrando <span className="text-[#2E75B6]">{filteredLogs.length}</span> de{' '}
            {auditLogs.length} evento(s)
          </span>
        </div>
      </div>

      {/* Immutable Audit Log List */}
      {filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <FileText className="mx-auto mb-2.5 h-9 w-9 text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
            No hay eventos de auditoría para los filtros seleccionados
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Cada alta, edición de plantilla TPM, cambio de rol/estado o desactivación quedará
            registrada aquí automáticamente.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredLogs.map((log) => {
            const actionStyle = ACTION_META[log.actionType] ?? ACTION_META.UPDATE;
            const isExpanded = Boolean(expandedIds[log.id]);
            const { before: formattedBefore, after: formattedAfter } = formatAuditChangePair(log);
            const formattedTs = new Date(log.serverTimestamp).toLocaleString('es-MX', {
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });

            return (
              <div
                key={log.id}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${actionStyle.badgeClass}`}
                      >
                        {actionStyle.label}
                      </span>
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {ENTITY_META[log.entityType] ?? log.entityType}
                      </span>
                      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#0E2A47] dark:bg-slate-800 dark:text-sky-300">
                        {log.entityId}
                      </code>
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                        {log.department}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <Clock className="h-3.5 w-3.5" />
                      <span className="font-mono font-semibold">{formattedTs}</span>
                      {log.synced === false && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Pendiente sync
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Reason Highlight */}
                  <div className="mt-2.5 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/70">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Motivo registrado:
                    </span>
                    <p className="mt-0.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {log.reason}
                    </p>
                  </div>

                  {/* Actor + Expand button */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                      <span className="font-bold">{log.actorName}</span>
                      <span className="font-mono text-[11px] text-slate-400">#{log.actorId}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {translateRole(log.actorRole)}
                      </span>
                      <span className="text-[10px] text-slate-400">· Folio {log.id}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExpand(log.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-[#2E75B6] transition-colors hover:bg-blue-50 dark:border-slate-700 dark:text-sky-400 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {isExpanded ? (
                        <>
                          Ocultar detalle
                          <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          Ver antes / después
                          <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable Human-Readable Before vs After Diff (ZERO raw JSON) */}
                {isExpanded && (
                  <div className="grid grid-cols-1 gap-3 border-t border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-950/60 md:grid-cols-2">
                    <div>
                      <p className="mb-1 text-[10px] font-extrabold uppercase tracking-wider text-red-600 dark:text-red-400">
                        Antes
                      </p>
                      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-medium leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                        {formattedBefore}
                      </div>
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        Después
                      </p>
                      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-medium leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                        {formattedAfter}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

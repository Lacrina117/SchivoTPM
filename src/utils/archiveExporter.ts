import JSZip from 'jszip';
import type {
  AuditLogEntry,
  AuditRun,
  ElectronicSignatureEntry,
  Finding,
  PlantIncident,
  TpmTemplate,
} from '../types/database';
import { PLANT_INCIDENT_CATEGORIES, formatTemplateRevision } from '../types/database';

const AVG_CLOUD_EVIDENCE_KB = 92; // Compressed JPEG (<=800px, q=0.70) averages ~92 KB

const SPANISH_MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export interface ClosedMonthOption {
  year: number;
  month: number; // 1..12
  key: string; // YYYY-MM
  label: string; // e.g. "Noviembre 2026"
}

export interface GlobalStorageMetrics {
  activeEvidencePhotosCount: number;
  cloudEvidencePhotosCount: number;
  localInlinePhotosCount: number;
  estimatedBytes: number;
  protectedReferencePhotosCount: number;
  archivedRecordsCount: number;
  openProtectedTicketsPhotosCount: number;
}

export interface PeriodEvidenceItem {
  filename: string;
  sourceUrl: string;
  recordType: 'audit' | 'ticket_before' | 'ticket_after' | 'plant_incident';
  recordId: string;
  isEligibleForPurge: boolean;
}

export interface MonthlyArchiveSummary {
  year: number;
  month: number;
  periodKey: string; // YYYY-MM
  periodLabel: string;
  audits: AuditRun[];
  tickets: Finding[];
  resolvedTickets: Finding[];
  openProtectedTickets: Finding[];
  plantIncidents: PlantIncident[];
  resolvedPlantIncidents: PlantIncident[];
  auditLogs: AuditLogEntry[];
  electronicSignatures: ElectronicSignatureEntry[];
  allEvidenceItems: PeriodEvidenceItem[];
  eligiblePurgeEvidenceItems: PeriodEvidenceItem[];
  protectedOpenTicketPhotosCount: number;
  alreadyArchivedRecordsCount: number;
  estimatedEligibleBytes: number;
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function formatBytesHuman(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function estimateImageBytes(url?: string): number {
  if (!url) return 0;
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx !== -1) {
      const base64Len = url.length - commaIdx - 1;
      return Math.round((base64Len * 3) / 4);
    }
  }
  return AVG_CLOUD_EVIDENCE_KB * 1024;
}

export function getRecordIsoDate(
  iso?: string,
  fallbackAnswers?: { answeredAt?: string }[]
): Date | null {
  const candidate = iso ?? fallbackAnswers?.[0]?.answeredAt;
  if (!candidate) return null;
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function formatPeriodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function formatPeriodLabel(year: number, month: number): string {
  const name = SPANISH_MONTHS[month - 1] ?? `Mes ${month}`;
  return `${name} ${year}`;
}

export function isDateInClosedPeriod(date: Date | null, year: number, month: number): boolean {
  if (!date) return false;
  return date.getFullYear() === year && date.getMonth() + 1 === month;
}

/**
 * Returns the list of closed (completed) months available for archival.
 * Strictly excludes the current open month and future months.
 */
export function getClosedMonthOptions(now = new Date(), count = 24): ClosedMonthOption[] {
  const options: ClosedMonthOption[] = [];
  const cursor = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  for (let i = 0; i < count; i += 1) {
    const y = cursor.getFullYear();
    const m = cursor.getMonth() + 1;
    options.push({
      year: y,
      month: m,
      key: formatPeriodKey(y, m),
      label: formatPeriodLabel(y, m),
    });
    cursor.setMonth(cursor.getMonth() - 1);
  }
  return options;
}

export function isPeriodClosed(year: number, month: number, now = new Date()): boolean {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return year < currentYear || (year === currentYear && month < currentMonth);
}

/**
 * Estimates total active operational evidence photos vs protected TPM reference photos.
 */
export function estimateGlobalStorageMetrics(params: {
  auditRuns: AuditRun[];
  findings: Finding[];
  plantIncidents: PlantIncident[];
  tpmTemplates: TpmTemplate[];
}): GlobalStorageMetrics {
  let activeEvidencePhotosCount = 0;
  let cloudEvidencePhotosCount = 0;
  let localInlinePhotosCount = 0;
  let estimatedBytes = 0;
  let archivedRecordsCount = 0;
  let openProtectedTicketsPhotosCount = 0;

  const trackPhoto = (url?: string, isOpenTicket = false) => {
    if (!url) return;
    activeEvidencePhotosCount += 1;
    if (url.startsWith('http://') || url.startsWith('https://')) {
      cloudEvidencePhotosCount += 1;
    } else {
      localInlinePhotosCount += 1;
    }
    estimatedBytes += estimateImageBytes(url);
    if (isOpenTicket) {
      openProtectedTicketsPhotosCount += 1;
    }
  };

  for (const run of params.auditRuns) {
    if (run.evidenceArchived) archivedRecordsCount += 1;
    for (const ans of run.answers ?? []) {
      trackPhoto(ans.photoDataUrl);
    }
  }

  for (const t of params.findings) {
    if (t.evidenceArchived) archivedRecordsCount += 1;
    const isOpen = t.status !== 'Resuelto' && (t.status as string) !== 'Cerrado';
    trackPhoto(t.photoDataUrl, isOpen);
    trackPhoto(t.afterPhotoDataUrl, isOpen);
  }

  for (const inc of params.plantIncidents) {
    if (inc.evidenceArchived) archivedRecordsCount += 1;
    trackPhoto(inc.photoDataUrl);
  }

  let protectedReferencePhotosCount = 0;
  for (const tpl of params.tpmTemplates) {
    if (tpl.isActive === false) continue;
    for (const item of tpl.items ?? []) {
      if (item.referenceImageUrl) {
        protectedReferencePhotosCount += 1;
      }
    }
  }

  return {
    activeEvidencePhotosCount,
    cloudEvidencePhotosCount,
    localInlinePhotosCount,
    estimatedBytes,
    protectedReferencePhotosCount,
    archivedRecordsCount,
    openProtectedTicketsPhotosCount,
  };
}

function sanitizeFolio(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'SIN_FOLIO';
}

function formatYmd(date: Date | null, fallbackKey: string): string {
  if (!date) return `${fallbackKey}-01`;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeMonthlyArchiveSummary(params: {
  year: number;
  month: number;
  auditRuns: AuditRun[];
  findings: Finding[];
  plantIncidents: PlantIncident[];
  auditLogs: AuditLogEntry[];
  electronicSignatures: ElectronicSignatureEntry[];
}): MonthlyArchiveSummary {
  const { year, month } = params;
  const periodKey = formatPeriodKey(year, month);
  const periodLabel = formatPeriodLabel(year, month);

  const audits = params.auditRuns.filter((r) =>
    isDateInClosedPeriod(getRecordIsoDate(r.createdAtIso, r.answers), year, month)
  );
  const tickets = params.findings.filter((t) =>
    isDateInClosedPeriod(getRecordIsoDate(t.createdAtIso), year, month)
  );
  const resolvedTickets = tickets.filter(
    (t) => t.status === 'Resuelto' || (t.status as string) === 'Cerrado'
  );
  const openProtectedTickets = tickets.filter(
    (t) => t.status !== 'Resuelto' && (t.status as string) !== 'Cerrado'
  );
  const plantIncidents = params.plantIncidents.filter((inc) =>
    isDateInClosedPeriod(getRecordIsoDate(inc.createdAtIso), year, month)
  );
  const resolvedPlantIncidents = plantIncidents.filter((inc) => inc.status === 'Resuelto');
  const auditLogs = params.auditLogs.filter((l) =>
    isDateInClosedPeriod(getRecordIsoDate(l.serverTimestamp), year, month)
  );
  const electronicSignatures = params.electronicSignatures.filter((s) =>
    isDateInClosedPeriod(getRecordIsoDate(s.signedAt), year, month)
  );

  const allEvidenceItems: PeriodEvidenceItem[] = [];
  const usedNames = new Set<string>();
  const uniqueName = (base: string, ext = 'jpg'): string => {
    let candidate = `${base}.${ext}`;
    let counter = 2;
    while (usedNames.has(candidate)) {
      candidate = `${base}_${counter}.${ext}`;
      counter += 1;
    }
    usedNames.add(candidate);
    return candidate;
  };

  let protectedOpenTicketPhotosCount = 0;
  let alreadyArchivedRecordsCount = 0;

  for (const t of tickets) {
    if (t.evidenceArchived) alreadyArchivedRecordsCount += 1;
    const isResolved = t.status === 'Resuelto' || (t.status as string) === 'Cerrado';
    const folio = sanitizeFolio(t.id);
    if (t.photoDataUrl) {
      if (!isResolved) protectedOpenTicketPhotosCount += 1;
      allEvidenceItems.push({
        filename: uniqueName(`Ticket_${folio}_Antes`),
        sourceUrl: t.photoDataUrl,
        recordType: 'ticket_before',
        recordId: t.id,
        isEligibleForPurge: isResolved && !t.evidenceArchived,
      });
    }
    if (t.afterPhotoDataUrl) {
      if (!isResolved) protectedOpenTicketPhotosCount += 1;
      allEvidenceItems.push({
        filename: uniqueName(`Ticket_${folio}_Despues`),
        sourceUrl: t.afterPhotoDataUrl,
        recordType: 'ticket_after',
        recordId: t.id,
        isEligibleForPurge: isResolved && !t.evidenceArchived,
      });
    }
  }

  for (const run of audits) {
    if (run.evidenceArchived) alreadyArchivedRecordsCount += 1;
    const runDate = getRecordIsoDate(run.createdAtIso, run.answers);
    const ymd = formatYmd(runDate, periodKey);
    const folio = sanitizeFolio(run.id);
    const answersWithPhotos = (run.answers ?? []).filter((a) => Boolean(a.photoDataUrl));
    answersWithPhotos.forEach((ans, idx) => {
      if (!ans.photoDataUrl) return;
      const suffix = answersWithPhotos.length > 1 ? `_P${idx + 1}` : '';
      allEvidenceItems.push({
        filename: uniqueName(`Auditoria_${folio}_${ymd}${suffix}`),
        sourceUrl: ans.photoDataUrl,
        recordType: 'audit',
        recordId: run.id,
        isEligibleForPurge: !run.evidenceArchived,
      });
    });
  }

  for (const inc of plantIncidents) {
    if (inc.evidenceArchived) alreadyArchivedRecordsCount += 1;
    if (inc.photoDataUrl) {
      const incDate = getRecordIsoDate(inc.createdAtIso);
      const ymd = formatYmd(incDate, periodKey);
      const folio = sanitizeFolio(inc.id);
      const isResolved = inc.status === 'Resuelto';
      allEvidenceItems.push({
        filename: uniqueName(`Incidencia_${folio}_${ymd}`),
        sourceUrl: inc.photoDataUrl,
        recordType: 'plant_incident',
        recordId: inc.id,
        isEligibleForPurge: isResolved && !inc.evidenceArchived,
      });
    }
  }

  const eligiblePurgeEvidenceItems = allEvidenceItems.filter((i) => i.isEligibleForPurge);
  const estimatedEligibleBytes = eligiblePurgeEvidenceItems.reduce(
    (sum, item) => sum + estimateImageBytes(item.sourceUrl),
    0
  );

  return {
    year,
    month,
    periodKey,
    periodLabel,
    audits,
    tickets,
    resolvedTickets,
    openProtectedTickets,
    plantIncidents,
    resolvedPlantIncidents,
    auditLogs,
    electronicSignatures,
    allEvidenceItems,
    eligiblePurgeEvidenceItems,
    protectedOpenTicketPhotosCount,
    alreadyArchivedRecordsCount,
    estimatedEligibleBytes,
  };
}

function buildAuditsCsv(runs: AuditRun[]): string {
  const headers = [
    'Folio',
    'Codigo_Documento',
    'Revision',
    'Codigo_Maquina',
    'Maquina',
    'Area',
    'Departamento',
    'Plantilla',
    'Categoria',
    'Operador',
    'Numero_Empleado',
    'Turno',
    'Fecha_ISO',
    'Completado',
    'Duracion_Seg',
    'Cumplimiento_%',
    'Cumple',
    'No_Cumple',
    'NA',
    'Evidencia_Archivada',
    'Referencia_Archivo',
    'Activo',
  ];
  const lines = [
    headers.join(','),
    ...runs.map((r) =>
      [
        r.id,
        r.documentCode ?? 'FOR-TPM-01',
        formatTemplateRevision(r.templateVersion),
        r.assetCode,
        r.assetName,
        r.area,
        r.department ?? 'Maquinado',
        r.templateName,
        r.category,
        r.operatorName,
        r.operatorEmployeeNumber ?? '',
        r.shift,
        r.createdAtIso ?? '',
        r.completedAt,
        r.durationSeconds,
        r.score,
        r.cumpleCount,
        r.noCumpleCount,
        r.naCount,
        r.evidenceArchived ? 'Si' : 'No',
        r.archiveReference ?? '',
        r.isActive !== false ? 'Si' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function buildTicketsCsv(tickets: Finding[]): string {
  const headers = [
    'Folio',
    'Audit_Run_ID',
    'Codigo_Maquina',
    'Maquina',
    'Area',
    'Departamento',
    'Categoria',
    'Punto_Evaluado',
    'Descripcion_Falla',
    'Severidad',
    'Estatus',
    'Causa_Raiz',
    'Reportado_Por',
    'Asignado_A',
    'Fecha_Reporte_ISO',
    'Fecha_Cierre_ISO',
    'Resuelto_Por',
    'Tiempo_Respuesta_Min',
    'Evidencia_Archivada',
    'Referencia_Archivo',
    'Activo',
  ];
  const lines = [
    headers.join(','),
    ...tickets.map((t) =>
      [
        t.id,
        t.auditRunId ?? '',
        t.assetCode,
        t.assetName,
        t.area,
        t.department ?? 'Maquinado',
        t.category,
        t.itemTitle,
        t.description,
        t.severity,
        t.status,
        t.rootCause ?? '',
        t.reportedBy,
        t.assignedTo ?? '',
        t.createdAtIso ?? t.createdAt,
        t.resolvedAtIso ?? t.resolvedAt ?? '',
        t.resolvedBy ?? '',
        t.responseMinutes ?? '',
        t.evidenceArchived ? 'Si' : 'No',
        t.archiveReference ?? '',
        t.isActive !== false ? 'Si' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function buildPlantIncidentsCsv(incidents: PlantIncident[]): string {
  const headers = [
    'Folio',
    'Tipo',
    'Titulo',
    'Severidad',
    'Estatus',
    'Quimico_Estado',
    'Quimico_Nombre',
    'Impacto_Operativo',
    'Departamento',
    'Turno',
    'Reportado_Por',
    'Fecha_Inicio_ISO',
    'Fecha_Cierre_ISO',
    'Resuelto_Por',
    'Duracion_Min',
    'Notas',
    'Notas_Cierre',
    'Evidencia_Archivada',
    'Referencia_Archivo',
  ];
  const lines = [
    headers.join(','),
    ...incidents.map((inc) =>
      [
        inc.id,
        PLANT_INCIDENT_CATEGORIES[inc.type]?.label ?? inc.type,
        inc.title,
        inc.severity,
        inc.status,
        inc.chemicalStatus ?? '',
        inc.chemicalName ?? '',
        inc.operationalImpact,
        inc.department,
        inc.shift,
        inc.reportedBy,
        inc.createdAtIso,
        inc.resolvedAtIso ?? '',
        inc.resolvedBy ?? '',
        inc.durationMinutes ?? '',
        inc.notes ?? '',
        inc.resolutionNotes ?? '',
        inc.evidenceArchived ? 'Si' : 'No',
        inc.archiveReference ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function buildAuditLogsCsv(logs: AuditLogEntry[]): string {
  const headers = [
    'ID_Log',
    'Fecha_Hora_Servidor',
    'Actor_ID',
    'Actor_Nombre',
    'Actor_Rol',
    'Departamento',
    'Accion',
    'Entidad',
    'Entidad_ID',
    'Motivo_del_Cambio',
    'Valor_Anterior_JSON',
    'Valor_Nuevo_JSON',
  ];
  const lines = [
    headers.join(','),
    ...logs.map((log) =>
      [
        log.id,
        log.serverTimestamp,
        log.actorId,
        log.actorName,
        log.actorRole,
        log.department,
        log.actionType,
        log.entityType,
        log.entityId,
        log.reason,
        log.oldValue ? JSON.stringify(log.oldValue) : '',
        log.newValue ? JSON.stringify(log.newValue) : '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

function buildElectronicSignaturesCsv(sigs: ElectronicSignatureEntry[]): string {
  const headers = [
    'ID_Firma',
    'Fecha_Hora_Firma',
    'Firmante_Num_Empleado',
    'Firmante_Nombre',
    'Firmante_Rol',
    'Departamento',
    'Significado_21CFR11',
    'Entidad',
    'Entidad_ID',
    'Referencia_Archivo',
    'Metodo_Verificacion',
    'Hash_Integridad',
  ];
  const lines = [
    headers.join(','),
    ...sigs.map((s) =>
      [
        s.id,
        s.signedAt,
        s.signerEmployeeNumber,
        s.signerName,
        s.signerRole,
        s.department,
        s.meaning,
        s.entityType,
        s.entityId,
        s.archiveReference ?? '',
        s.verificationMethod,
        s.recordHash ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

async function fetchImageAsBlob(src: string, maxRetries = 2): Promise<Blob | null> {
  if (src.startsWith('data:')) {
    try {
      const res = await fetch(src);
      return await res.blob();
    } catch {
      return null;
    }
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(src, { mode: 'cors', signal: controller.signal });
      if (res.ok) {
        return await res.blob();
      }
      // 404/403 won't heal with retry
      if (res.status === 404 || res.status === 403) {
        return null;
      }
    } catch {
      // Network timeout or transient hiccup — retry with brief backoff
    } finally {
      window.clearTimeout(timer);
    }
    if (attempt < maxRetries) {
      await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  return null;
}

export async function exportWeeklyCsvBackupZip(params: {
  exportedBy: string;
  auditRuns: AuditRun[];
  findings: Finding[];
  plantIncidents: PlantIncident[];
  auditLogs: AuditLogEntry[];
  electronicSignatures: ElectronicSignatureEntry[];
}): Promise<{ filename: string; totalRows: number }> {
  const zip = new JSZip();
  const dataFolder = zip.folder('datos');
  const now = new Date();
  const ymd = formatYmd(now, now.toISOString().slice(0, 7));

  dataFolder?.file('audits.csv', buildAuditsCsv(params.auditRuns));
  dataFolder?.file('tickets.csv', buildTicketsCsv(params.findings));
  dataFolder?.file('plant_incidents.csv', buildPlantIncidentsCsv(params.plantIncidents));
  dataFolder?.file('audit_logs.csv', buildAuditLogsCsv(params.auditLogs));
  dataFolder?.file(
    'electronic_signatures.csv',
    buildElectronicSignaturesCsv(params.electronicSignatures)
  );

  const summaryText = [
    '=========================================================================',
    'SCHIVO MANUFACTURING MEXICO SA DE CV — SCHIVO 360',
    'RESPALDO RÁPIDO SEMANAL DE DATOS (CSV — SIN BORRADO DE EVIDENCIAS)',
    '=========================================================================',
    `Fecha / Hora de Exportación : ${now.toLocaleString('es-MX')}`,
    `Exportado por               : ${params.exportedBy}`,
    `Cumplimiento                : ISO 9001 / ISO 13485 / 21 CFR Part 11`,
    '',
    'ARCHIVOS INCLUIDOS EN /datos/:',
    `  - audits.csv                : ${params.auditRuns.length} registro(s)`,
    `  - tickets.csv               : ${params.findings.length} registro(s)`,
    `  - plant_incidents.csv       : ${params.plantIncidents.length} registro(s)`,
    `  - audit_logs.csv            : ${params.auditLogs.length} registro(s)`,
    `  - electronic_signatures.csv : ${params.electronicSignatures.length} registro(s)`,
    '',
    'NOTA: Este respaldo semanal contiene exclusivamente tablas de datos en CSV.',
    '      No elimina ninguna fotografía ni registro en Supabase.',
    '=========================================================================',
  ].join('\r\n');

  zip.file('resumen_respaldo.txt', summaryText);

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = `Schivo360_Respaldo_Semanal_CSV_${ymd}.zip`;
  triggerDownload(blob, filename);

  return {
    filename,
    totalRows:
      params.auditRuns.length +
      params.findings.length +
      params.plantIncidents.length +
      params.auditLogs.length +
      params.electronicSignatures.length,
  };
}

export async function exportMonthlyArchiveZip(params: {
  summary: MonthlyArchiveSummary;
  exportedBy: string;
  onProgress?: (percent: number, message: string) => void;
}): Promise<{
  filename: string;
  downloadedPhotosCount: number;
  failedPhotosCount: number;
  failedEligiblePhotosCount: number;
}> {
  const { summary, exportedBy, onProgress } = params;
  const zip = new JSZip();
  const dataFolder = zip.folder('datos');
  const evidenceFolder = zip.folder('evidencias');
  const key = summary.periodKey;

  onProgress?.(10, 'Generando archivos CSV de datos normativos...');

  dataFolder?.file(`audits_${key}.csv`, buildAuditsCsv(summary.audits));
  dataFolder?.file(`tickets_${key}.csv`, buildTicketsCsv(summary.tickets));
  dataFolder?.file(`plant_incidents_${key}.csv`, buildPlantIncidentsCsv(summary.plantIncidents));
  dataFolder?.file(`audit_logs_${key}.csv`, buildAuditLogsCsv(summary.auditLogs));
  dataFolder?.file(
    `electronic_signatures_${key}.csv`,
    buildElectronicSignaturesCsv(summary.electronicSignatures)
  );

  const includedFiles: string[] = [];
  const failedFiles: string[] = [];
  let failedEligiblePhotosCount = 0;
  const totalPhotos = summary.allEvidenceItems.length;

  for (let i = 0; i < totalPhotos; i += 1) {
    const item = summary.allEvidenceItems[i];
    const pct = 15 + Math.round(((i + 1) / Math.max(1, totalPhotos)) * 70);
    onProgress?.(pct, `Descargando evidencia ${i + 1} de ${totalPhotos}: ${item.filename}`);
    const blob = await fetchImageAsBlob(item.sourceUrl);
    if (blob) {
      evidenceFolder?.file(item.filename, blob);
      includedFiles.push(item.filename);
    } else {
      failedFiles.push(`${item.filename} (no accesible: ${item.sourceUrl.slice(0, 80)})`);
      if (item.isEligibleForPurge) {
        failedEligiblePhotosCount += 1;
      }
    }
  }

  const now = new Date();
  const summaryText = [
    '=========================================================================',
    'SCHIVO MANUFACTURING MEXICO SA DE CV — SCHIVO 360',
    'PAQUETE OFICIAL DE RESPALDO Y ARCHIVADO MENSUAL (ISO / 21 CFR PART 11)',
    '=========================================================================',
    `Periodo Archivado           : ${summary.periodLabel} (${summary.periodKey})`,
    `Fecha / Hora de Exportación : ${now.toLocaleString('es-MX')}`,
    `Administrador Responsable   : ${exportedBy}`,
    '',
    '1. TABLAS DE DATOS INCLUIDAS EN /datos/:',
    `   - audits_${key}.csv                : ${summary.audits.length} auditoría(s)`,
    `   - tickets_${key}.csv               : ${summary.tickets.length} tarjeta(s) roja(s) (${summary.resolvedTickets.length} resueltas, ${summary.openProtectedTickets.length} abiertas protegidas)`,
    `   - plant_incidents_${key}.csv       : ${summary.plantIncidents.length} incidencia(s) de planta`,
    `   - audit_logs_${key}.csv            : ${summary.auditLogs.length} evento(s) en bitácora inmutable`,
    `   - electronic_signatures_${key}.csv : ${summary.electronicSignatures.length} firma(s) electrónica(s)`,
    '',
    '2. EVIDENCIAS FOTOGRÁFICAS INCLUIDAS EN /evidencias/:',
    `   - Total descargadas correctamente : ${includedFiles.length}`,
    `   - Total no accesibles / omitidas  : ${failedFiles.length}`,
    `   - Fotos de tickets abiertos       : ${summary.protectedOpenTicketPhotosCount} (protegidas contra depuración)`,
    `   - Imágenes de referencia TPM      : 100% protegidas (nunca se eliminan)`,
    '',
    ...(includedFiles.length > 0
      ? ['MANIFIESTO DE EVIDENCIAS (/evidencias/):', ...includedFiles.map((f) => `   • ${f}`)]
      : ['MANIFIESTO DE EVIDENCIAS: Sin fotografías activas registradas en este periodo.']),
    ...(failedFiles.length > 0
      ? ['', 'ADVERTENCIA — EVIDENCIAS NO DESCARGADAS:', ...failedFiles.map((f) => `   ! ${f}`)]
      : []),
    '',
    '=========================================================================',
    'Conserve este paquete en el repositorio oficial de Gerencia / Calidad.',
    '=========================================================================',
  ].join('\r\n');

  zip.file('resumen_respaldo.txt', summaryText);

  onProgress?.(92, 'Comprimiendo paquete .zip...');
  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = `Schivo360_Archivo_${key}.zip`;
  triggerDownload(zipBlob, filename);
  onProgress?.(100, `Paquete ${filename} descargado correctamente.`);

  return {
    filename,
    downloadedPhotosCount: includedFiles.length,
    failedPhotosCount: failedFiles.length,
    failedEligiblePhotosCount,
  };
}

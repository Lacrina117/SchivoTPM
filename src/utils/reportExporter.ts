import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { AuditRun, AuditTemplate, Finding, PlantIncident } from '../types';
import { PLANT_INCIDENT_CATEGORIES } from '../types/database';
import { CURRENT_OPERATOR } from '../data/mockData';
import { compressImageDataUrl } from './imageCompressor';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface PdfImageAsset {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Ensures any image source (including SVG data URLs or Supabase Storage HTTPS URLs)
 * is converted to a clean JPEG data URL with its true dimensions before embedding in jsPDF.
 */
async function ensureJpegForPdf(src?: string): Promise<PdfImageAsset | null> {
  if (!src) return null;
  try {
    const converted = await compressImageDataUrl(src, 800, 0.78);
    return {
      dataUrl: converted.dataUrl,
      width: converted.width,
      height: converted.height,
    };
  } catch {
    if (src.startsWith('data:image/jpeg') || src.startsWith('data:image/jpg')) {
      return { dataUrl: src, width: 4, height: 3 };
    }
    return null;
  }
}

function addContainedJpeg(
  doc: jsPDF,
  img: PdfImageAsset,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): void {
  const ratio = img.width > 0 && img.height > 0 ? img.width / img.height : boxW / boxH;
  let drawW = boxW;
  let drawH = boxW / ratio;
  if (drawH > boxH) {
    drawH = boxH;
    drawW = boxH * ratio;
  }
  const offsetX = boxX + (boxW - drawW) / 2;
  const offsetY = boxY + (boxH - drawH) / 2;
  doc.addImage(img.dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);
}

function stampPageNumbers(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Schivo 360 · Schivo Manufacturing Mexico SA de CV · Documento controlado`,
      14,
      pageH - 7
    );
    doc.text(`Página ${i} de ${pageCount}`, pageW - 14, pageH - 7, { align: 'right' });
  }
}

function drawFormalHeader(doc: jsPDF, reportTitle: string, subtitle: string): void {
  const pageW = doc.internal.pageSize.getWidth();
  // Corporate Navy Banner (#0E2A47)
  doc.setFillColor(14, 42, 71);
  doc.rect(0, 0, pageW, 30, 'F');
  // Lime Green accent bar (#92C020)
  doc.setFillColor(146, 192, 32);
  doc.rect(0, 29, pageW, 1.8, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('SCHIVO MANUFACTURING MEXICO SA DE CV', 14, 11.5);

  doc.setFontSize(9.5);
  doc.setTextColor(194, 214, 226); // #C2D6E2
  doc.text(reportTitle.toUpperCase(), 14, 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(subtitle, 14, 24.5);

  const nowStr = new Date().toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  doc.setFontSize(8);
  doc.text(`Emitido: ${nowStr}`, pageW - 14, 12, { align: 'right' });
  doc.text('Schivo 360', pageW - 14, 18, { align: 'right' });
}

/**
 * Generates a formal Audit Report PDF with company header, shift/operator metadata,
 * color-coded checkpoint table (Cumple/No Cumple/N/A) and embedded evidence photos.
 */
export async function exportAuditRunToPdf(
  run: AuditRun,
  template?: AuditTemplate
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawFormalHeader(
    doc,
    'Reporte Formal de Auditoría en Piso',
    `${run.templateName} · Folio ${run.id}`
  );

  // Metadata Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 36, 182, 28, 3, 3, 'FD');

  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(`Activo: ${run.assetCode} — ${run.assetName}`, 18, 43, { maxWidth: 96 });
  doc.text(`Área: ${run.area}`, 18, 49, { maxWidth: 96 });
  doc.text(`Operador: ${run.operatorName}`, 18, 55, { maxWidth: 96 });
  doc.text(`Turno: ${run.shift}`, 18, 61, { maxWidth: 96 });

  doc.text(`Fecha/Hora: ${run.completedAt}`, 118, 43, { maxWidth: 74 });
  doc.text(`Duración: ${formatDuration(run.durationSeconds)}`, 118, 49, { maxWidth: 74 });
  doc.text(`Categoría: ${run.category}`, 118, 55, { maxWidth: 74 });

  // Compliance Score highlight
  const scoreRgb: [number, number, number] =
    run.score >= 92 ? [16, 185, 129] : run.score >= 80 ? [245, 158, 11] : [239, 68, 68];
  doc.setTextColor(...scoreRgb);
  doc.setFontSize(9.5);
  doc.text(
    `Cumplimiento: ${run.score}% (${run.cumpleCount} OK / ${run.noCumpleCount} NOK / ${run.naCount} N/A)`,
    118,
    61,
    { maxWidth: 74 }
  );

  // Build checkpoint table rows (never fabricate CUMPLE rows when no detailed answers exist)
  const rows =
    run.answers.length > 0
      ? run.answers.map((ans, idx) => {
          const item = template?.items.find((i) => i.id === ans.itemId);
          const statusLabel =
            ans.status === 'CUMPLE'
              ? 'CUMPLE'
              : ans.status === 'NO_CUMPLE'
                ? 'NO CUMPLE'
                : 'N/A';
          return [
            String(item?.order ?? idx + 1),
            item?.title ?? `Punto #${idx + 1}`,
            statusLabel,
            ans.severity ? (ans.severity === 'Critica' ? 'Crítica' : ans.severity) : '—',
            ans.comment?.trim() || (ans.status === 'CUMPLE' ? 'Dentro de estándar' : '—'),
          ];
        })
      : [['—', 'Sin respuestas detalladas registradas para este recorrido', '—', '—', '—']];

  autoTable(doc, {
    startY: 69,
    head: [['#', 'Punto Evaluado', 'Resultado', 'Severidad', 'Observaciones / Hallazgo']],
    body: rows,
    theme: 'grid',
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [15, 23, 42],
      cellPadding: 2.5,
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 52 },
      2: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
      3: { cellWidth: 22, halign: 'center' },
      4: { cellWidth: 74 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 2) {
        const val = String(data.cell.raw);
        if (val === 'CUMPLE') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
        } else if (val === 'NO CUMPLE') {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
        } else {
          data.cell.styles.fillColor = [241, 245, 249];
          data.cell.styles.textColor = [71, 85, 105];
        }
      }
    },
  });

  // Embed Evidence Photos for NO CUMPLE items
  const answersWithPhotos = run.answers.filter((a) => a.status === 'NO_CUMPLE' && a.photoDataUrl);
  if (answersWithPhotos.length > 0) {
    const finalY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;
    let cursorY = finalY + 10;

    if (cursorY > 235) {
      doc.addPage();
      cursorY = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Evidencias Fotográficas de Hallazgos (NO CUMPLE)', 14, cursorY);
    cursorY += 6;

    for (const ans of answersWithPhotos) {
      const jpeg = await ensureJpegForPdf(ans.photoDataUrl);
      if (!jpeg) continue;

      if (cursorY > 220) {
        doc.addPage();
        cursorY = 20;
      }

      const item = template?.items.find((i) => i.id === ans.itemId);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      const titleLines = doc.splitTextToSize(
        `${item?.title ?? ans.itemId} (${ans.severity ?? 'Media'})`,
        92
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const wrapped = doc.splitTextToSize(ans.comment || 'Sin observaciones adicionales.', 92);
      const textBlockHeight = titleLines.length * 4.5 + wrapped.length * 4 + 14;
      const cardHeight = Math.max(58, textBlockHeight);

      if (cursorY + cardHeight > 278) {
        doc.addPage();
        cursorY = 20;
      }

      doc.setDrawColor(239, 68, 68);
      doc.roundedRect(14, cursorY, 182, cardHeight, 2, 2, 'S');
      addContainedJpeg(doc, jpeg, 17, cursorY + 3, 76, 52);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(153, 27, 27);
      doc.text(titleLines, 98, cursorY + 9);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(30, 41, 59);
      doc.text(wrapped, 98, cursorY + 11 + titleLines.length * 4.5);

      cursorY += cardHeight + 6;
    }
  }

  stampPageNumbers(doc);
  doc.save(`Schivo360_Auditoria_${run.assetCode}_${run.id}.pdf`);
}

/**
 * Generates a formal Red-Tag Ticket PDF including Before & After photos and Root Cause.
 */
export async function exportTicketToPdf(ticket: Finding): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawFormalHeader(
    doc,
    'Tarjeta Roja / Reporte de Cierre de Hallazgo',
    `Folio ${ticket.id} · ${ticket.assetCode} — ${ticket.assetName}`
  );

  autoTable(doc, {
    startY: 36,
    head: [['Campo', 'Detalle del Ticket']],
    body: [
      ['Folio / Categoría', `${ticket.id} (${ticket.category})`],
      ['Equipo / Código', `${ticket.assetCode} — ${ticket.assetName}`],
      ['Área de Planta', ticket.area],
      ['Punto de Checklist', ticket.itemTitle],
      ['Prioridad / Severidad', ticket.severity === 'Critica' ? 'CRÍTICA (Paro de Máquina)' : ticket.severity],
      ['Estatus Actual', ticket.status.toUpperCase()],
      ['Reportado por / Fecha', `${ticket.reportedBy} · ${ticket.createdAt}`],
      ['Asignado a / Cierre', `${ticket.assignedTo ?? 'Mantenimiento'} ${ticket.resolvedAt ? `· Resuelto: ${ticket.resolvedAt}` : ''}`],
      ['Descripción de Falla (Antes)', ticket.description],
      ['Causa Raíz y Acción Correctiva', ticket.rootCause || 'Pendiente de documentación técnica'],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [15, 23, 42] },
    columnStyles: { 0: { cellWidth: 54, fontStyle: 'bold', fillColor: [248, 250, 252] } },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === 5 && data.column.index === 1) {
        if (ticket.status === 'Resuelto') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
          data.cell.styles.fontStyle = 'bold';
        } else if (ticket.status === 'En Proceso') {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 130;
  let photoY = finalY + 10;
  if (photoY > 210) {
    doc.addPage();
    photoY = 22;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Evidencia Fotográfica: ANTES vs DESPUÉS', 14, photoY);
  photoY += 6;

  const [beforeJpeg, afterJpeg] = await Promise.all([
    ensureJpegForPdf(ticket.photoDataUrl),
    ensureJpegForPdf(ticket.afterPhotoDataUrl),
  ]);

  // Left card: ANTES
  doc.setDrawColor(239, 68, 68);
  doc.roundedRect(14, photoY, 88, 68, 2, 2, 'S');
  doc.setFontSize(9);
  doc.setTextColor(153, 27, 27);
  doc.text('ANTES (Hallazgo Reportado)', 18, photoY + 6);
  if (beforeJpeg) {
    addContainedJpeg(doc, beforeJpeg, 17, photoY + 9, 82, 55);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text('Sin foto adjunta', 42, photoY + 38);
  }

  // Right card: DESPUÉS
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(108, photoY, 88, 68, 2, 2, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(6, 95, 70);
  doc.text('DESPUÉS (Acción Correctiva)', 112, photoY + 6);
  if (afterJpeg) {
    addContainedJpeg(doc, afterJpeg, 111, photoY + 9, 82, 55);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text('Pendiente de evidencia de cierre', 124, photoY + 38);
  }

  stampPageNumbers(doc);
  doc.save(`Schivo360_Ticket_${ticket.id}_${ticket.assetCode}.pdf`);
}

/**
 * Generates a consolidated PDF summary of filtered tickets for plant audits.
 */
export function exportTicketsSummaryToPdf(tickets: Finding[], shiftLabel?: string): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  drawFormalHeader(
    doc,
    'Reporte Consolidado de Hallazgos / Tarjetas Rojas',
    `Total en reporte: ${tickets.length} ticket(s) · ${shiftLabel ?? CURRENT_OPERATOR.shift}`
  );

  autoTable(doc, {
    startY: 36,
    head: [
      [
        'Folio',
        'Código',
        'Máquina',
        'Área',
        'Punto / Falla',
        'Prioridad',
        'Estatus',
        'Causa Raíz / Acción',
        'Reportó',
      ],
    ],
    body: tickets.map((t) => [
      t.id,
      t.assetCode,
      t.assetName,
      t.area,
      `${t.itemTitle}: ${t.description}`,
      t.severity === 'Critica' ? 'Crítica' : t.severity,
      t.status,
      t.rootCause || '—',
      t.reportedBy,
    ]),
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [15, 23, 42] },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 6) {
        const st = String(data.cell.raw);
        if (st === 'Resuelto') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
          data.cell.styles.fontStyle = 'bold';
        } else if (st === 'En Proceso') {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  stampPageNumbers(doc);
  doc.save(`Schivo360_TarjetasRojas_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportAuditsToCsv(runs: AuditRun[]): void {
  const headers = [
    'Folio',
    'Codigo_Maquina',
    'Maquina',
    'Area',
    'Plantilla',
    'Categoria',
    'Operador',
    'Turno',
    'Completado',
    'Duracion_Seg',
    'Cumplimiento_%',
    'Cumple',
    'No_Cumple',
    'NA',
    'Sincronizado',
  ];

  const lines = [
    headers.join(','),
    ...runs.map((r) =>
      [
        r.id,
        r.assetCode,
        r.assetName,
        r.area,
        r.templateName,
        r.category,
        r.operatorName,
        r.shift,
        r.completedAt,
        r.durationSeconds,
        r.score,
        r.cumpleCount,
        r.noCumpleCount,
        r.naCount,
        r.synced ? 'Si' : 'Pendiente',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, `Schivo360_Auditorias_${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportTicketsToCsv(tickets: Finding[]): void {
  const headers = [
    'Folio',
    'Codigo_Maquina',
    'Maquina',
    'Area',
    'Categoria',
    'Punto_Evaluado',
    'Descripcion_Falla',
    'Prioridad',
    'Estatus',
    'Causa_Raiz_Accion_Correctiva',
    'Reportado_Por',
    'Fecha_Reporte',
    'Asignado_A',
    'Fecha_Cierre',
    'Foto_Antes',
    'Foto_Despues',
  ];

  const lines = [
    headers.join(','),
    ...tickets.map((t) =>
      [
        t.id,
        t.assetCode,
        t.assetName,
        t.area,
        t.category,
        t.itemTitle,
        t.description,
        t.severity,
        t.status,
        t.rootCause ?? '',
        t.reportedBy,
        t.createdAt,
        t.assignedTo ?? '',
        t.resolvedAt ?? '',
        t.photoDataUrl ? 'Si' : 'No',
        t.afterPhotoDataUrl ? 'Si' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, `Schivo360_Tickets_${new Date().toISOString().slice(0, 10)}.csv`);
}

export interface SupervisionExportRow {
  assetCode: string;
  assetName: string;
  area: string;
  shift: string;
  tpmState: 'Completado' | 'Con Hallazgos' | 'Pendiente' | 'NO REALIZADO';
  responsibleName: string;
  employeeNumber: string;
  deliveryTime: string;
  compliancePercent: number;
  periodDetail: string;
  overdueLabel?: string;
}

export function exportSupervisionReportToPdf(
  rows: SupervisionExportRow[],
  periodLabel: string,
  filterSummary: string,
  supervisorName: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  drawFormalHeader(
    doc,
    `Reporte de Supervisión y Entrega de Turno (${periodLabel})`,
    `Supervisor: ${supervisorName} · Filtros: ${filterSummary}`
  );

  const completed = rows.filter((r) => r.tpmState === 'Completado').length;
  const withFindings = rows.filter((r) => r.tpmState === 'Con Hallazgos').length;
  const missed = rows.filter((r) => r.tpmState === 'NO REALIZADO').length;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 34, 269, 13, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(14, 42, 71);
  doc.text(
    `Resumen del Periodo (${periodLabel}):  Total Equipos: ${rows.length}   |   Completados: ${completed}   |   Con Hallazgos: ${withFindings}   |   NO REALIZADOS: ${missed}`,
    18,
    42
  );

  autoTable(doc, {
    startY: 51,
    head: [
      [
        'Código',
        'Máquina',
        'Área',
        'Turno',
        'Estado TPM',
        'Responsable / Realizó',
        '# Emp.',
        'Hora Entrega',
        'Cumplimiento',
        'Detalle / Vencimiento',
      ],
    ],
    body: rows.map((r) => [
      r.assetCode,
      r.assetName,
      r.area,
      r.shift,
      r.tpmState,
      r.responsibleName,
      r.employeeNumber && r.employeeNumber !== '—' ? `#${r.employeeNumber}` : '—',
      r.deliveryTime,
      `${r.compliancePercent}%`,
      r.overdueLabel ? r.overdueLabel : r.periodDetail,
    ]),
    theme: 'grid',
    headStyles: { fillColor: [14, 42, 71], textColor: [255, 255, 255], fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [15, 23, 42] },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const rowState = rows[data.row.index]?.tpmState;
        if (rowState === 'NO REALIZADO') {
          data.cell.styles.fillColor = [254, 226, 226];
          if (data.column.index === 4) {
            data.cell.styles.textColor = [153, 27, 27];
            data.cell.styles.fontStyle = 'bold';
          }
        } else if (data.column.index === 4 && rowState === 'Completado') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
          data.cell.styles.fontStyle = 'bold';
        } else if (data.column.index === 4 && rowState === 'Con Hallazgos') {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  stampPageNumbers(doc);
  doc.save(
    `Schivo_Supervision_${periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`
  );
}

export function exportSupervisionReportToCsv(
  rows: SupervisionExportRow[],
  periodLabel: string
): void {
  const headers = [
    'Empresa',
    'Periodo',
    'Codigo_Maquina',
    'Maquina',
    'Area',
    'Turno',
    'Estado_TPM',
    'Responsable',
    'Numero_Empleado',
    'Hora_Entrega',
    'Cumplimiento_%',
    'Detalle_Periodo',
  ];

  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        'Schivo Manufacturing Mexico SA de CV',
        periodLabel,
        r.assetCode,
        r.assetName,
        r.area,
        r.shift,
        r.tpmState,
        r.responsibleName,
        r.employeeNumber,
        r.deliveryTime,
        r.compliancePercent,
        r.overdueLabel ? r.overdueLabel : r.periodDetail,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(
    blob,
    `Schivo_Supervision_${periodLabel.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export function exportPlantIncidentsToCsv(
  incidents: PlantIncident[],
  periodLabel: string
): void {
  const headers = [
    'Empresa',
    'Folio',
    'Periodo',
    'Tipo_Incidencia',
    'Titulo',
    'Severidad',
    'Estado',
    'Estado_Quimico',
    'Quimico_Especifico',
    'Impacto_Operativo',
    'Departamento',
    'Turno',
    'Reportado_Por',
    'Fecha_Hora_Inicio',
    'Hora_Cierre',
    'Resuelto_Por',
    'Tiempo_Afectacion_Min',
    'Notas_Reporte',
    'Notas_Cierre',
  ];

  const lines = [
    headers.join(','),
    ...incidents.map((inc) => {
      const elapsedMin =
        inc.durationMinutes ??
        (inc.status === 'Resuelto' && inc.durationSeconds !== undefined
          ? Math.max(1, Math.round(inc.durationSeconds / 60))
          : Math.max(
              0,
              Math.round((Date.now() - Date.parse(inc.createdAtIso)) / 60000)
            ));
      return [
        'Schivo Manufacturing Mexico SA de CV',
        inc.id,
        periodLabel,
        PLANT_INCIDENT_CATEGORIES[inc.type]?.label ?? inc.type,
        inc.title,
        inc.severity,
        inc.status === 'Activo' ? 'Activo / Abierto' : inc.status,
        inc.chemicalStatus === 'agotado'
          ? 'Agotado (Crítico)'
          : inc.chemicalStatus === 'por_terminarse'
            ? 'Por terminarse (Preventivo)'
            : '',
        inc.chemicalName ?? '',
        inc.operationalImpact,
        inc.department,
        inc.shift,
        inc.reportedBy,
        new Date(inc.createdAtIso).toLocaleString('es-MX'),
        inc.resolvedAtIso ? new Date(inc.resolvedAtIso).toLocaleString('es-MX') : '',
        inc.resolvedBy ?? '',
        Number.isNaN(elapsedMin) ? '' : elapsedMin,
        inc.notes ?? '',
        inc.resolutionNotes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    }),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(
    blob,
    `Schivo_Incidencias_Planta_${periodLabel.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

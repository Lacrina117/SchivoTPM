import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  Asset,
  AuditLogEntry,
  AuditRun,
  AuditTemplate,
  Finding,
  MachineMaintenanceNote,
  PlantIncident,
} from '../types';
import { PLANT_INCIDENT_CATEGORIES, formatTemplateRevision } from '../types/database';
import { CURRENT_OPERATOR } from '../data/mockData';
import { compressImageDataUrl } from './imageCompressor';
import {
  buildUtf8CsvContent,
  formatAuditChangePair,
  formatReportText,
  translateActionType,
  translateEntityType,
  translateRole,
  translateSeverityValue,
} from './reportFormatter';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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

function drawFormalHeader(
  doc: jsPDF,
  reportTitle: string,
  subtitle: string,
  documentControl?: string
): void {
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
  doc.text(subtitle, 14, 24.5, { maxWidth: pageW - 86 });

  const nowStr = new Date().toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  doc.setFontSize(8);
  doc.text(`Emitido: ${nowStr}`, pageW - 14, 10.5, { align: 'right' });
  doc.text('Schivo 360 · ISO 9001 / 13485', pageW - 14, 16.5, { align: 'right' });
  if (documentControl) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 192, 32);
    doc.text(documentControl, pageW - 14, 23.5, { align: 'right' });
  }
}

/**
 * Generates a formal Audit Report PDF with company header, ISO document code/revision,
 * frozen checkpoint snapshot (so edits to live templates never alter historical PDFs),
 * color-coded checkpoint table (Cumple/No Cumple/N/A) and embedded evidence photos.
 */
export async function exportAuditRunToPdf(
  run: AuditRun,
  template?: AuditTemplate
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const docCode = run.documentCode ?? template?.documentCode ?? 'FOR-TPM-01';
  const docRev = formatTemplateRevision(run.templateVersion ?? template?.version ?? 1);
  const docControlLabel = `${docCode} · ${docRev}`;

  drawFormalHeader(
    doc,
    'Reporte Formal de Auditoría en Piso',
    `${run.templateName} · Folio ${run.id}`,
    docControlLabel
  );

  // Metadata Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 36, 182, 32, 3, 3, 'FD');

  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(`Activo: ${run.assetCode} — ${run.assetName}`, 18, 42.5, { maxWidth: 96 });
  doc.text(`Área: ${run.area}`, 18, 48.5, { maxWidth: 96 });
  doc.text(`Operador: ${run.operatorName}`, 18, 54.5, { maxWidth: 96 });
  doc.text(`Turno: ${run.shift}`, 18, 60.5, { maxWidth: 96 });
  doc.setTextColor(46, 117, 182);
  doc.text(`Control Documental: ${docControlLabel}`, 18, 66, { maxWidth: 96 });

  doc.setTextColor(15, 23, 42);
  doc.text(`Fecha/Hora: ${run.completedAt}`, 118, 42.5, { maxWidth: 74 });
  doc.text(`Duración: ${formatDuration(run.durationSeconds)}`, 118, 48.5, { maxWidth: 74 });
  doc.text(`Categoría: ${run.category}`, 118, 54.5, { maxWidth: 74 });

  // Compliance Score highlight
  const scoreRgb: [number, number, number] =
    run.score >= 92 ? [16, 185, 129] : run.score >= 80 ? [245, 158, 11] : [239, 68, 68];
  doc.setTextColor(...scoreRgb);
  doc.setFontSize(9.5);
  doc.text(
    `Cumplimiento: ${run.score}% (${run.cumpleCount} OK / ${run.noCumpleCount} NOK / ${run.naCount} N/A)`,
    118,
    62,
    { maxWidth: 74 }
  );

  // Resolve frozen item metadata from historical snapshot FIRST (ISO 9001/13485), falling back to live template
  const resolveFrozenItem = (itemId: string, fallbackIdx: number) => {
    const snap = run.templateSnapshot?.find((i) => i.id === itemId);
    if (snap) {
      return { order: snap.order ?? fallbackIdx + 1, title: snap.title };
    }
    const live = template?.items.find((i) => i.id === itemId);
    if (live) {
      return { order: live.order ?? fallbackIdx + 1, title: live.title };
    }
    return { order: fallbackIdx + 1, title: `Punto #${fallbackIdx + 1}` };
  };

  // Build checkpoint table rows (never fabricate CUMPLE rows when no detailed answers exist)
  const rows =
    run.answers.length > 0
      ? run.answers.map((ans, idx) => {
          const item = resolveFrozenItem(ans.itemId, idx);
          const statusLabel =
            ans.status === 'CUMPLE'
              ? 'CUMPLE'
              : ans.status === 'NO_CUMPLE'
                ? 'NO CUMPLE'
                : 'N/A';
          return [
            String(item.order),
            item.title,
            statusLabel,
            ans.severity ? (ans.severity === 'Critica' ? 'Crítica' : ans.severity) : '—',
            ans.comment?.trim() || (ans.status === 'CUMPLE' ? 'Dentro de estándar' : '—'),
          ];
        })
      : [['—', 'Sin respuestas detalladas registradas para este recorrido', '—', '—', '—']];

  autoTable(doc, {
    startY: 73,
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

  // Embed Evidence Photos for NO CUMPLE items (or official Archived Evidence notice)
  const answersWithPhotos = run.answers.filter((a) => a.status === 'NO_CUMPLE' && a.photoDataUrl);
  if (run.evidenceArchived) {
    const finalY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;
    let cursorY = finalY + 10;
    if (cursorY > 250) {
      doc.addPage();
      cursorY = 20;
    }
    const refText = run.archiveReference?.trim() || 'Archivo histórico oficial de Gerencia';
    const msgLines = doc.splitTextToSize(
      `Evidencia fotográfica resguardada en archivo oficial: ${refText}`,
      174
    );
    const boxH = Math.max(18, 10 + msgLines.length * 4.5);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(46, 117, 182);
    doc.roundedRect(14, cursorY, 182, boxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(14, 42, 71);
    doc.text('RESGUARDO DOCUMENTAL DE EVIDENCIAS (ISO / 21 CFR PART 11)', 18, cursorY + 6.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(msgLines, 18, cursorY + 12);
  } else if (answersWithPhotos.length > 0) {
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

      const item = resolveFrozenItem(ans.itemId, 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      const titleLines = doc.splitTextToSize(
        `${item.title} (${ans.severity ?? 'Media'})`,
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
    `Folio ${ticket.id} · ${ticket.assetCode} — ${ticket.assetName}`,
    'FOR-TRJ-01 · Rev. 01'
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

  if (ticket.evidenceArchived) {
    const refText = ticket.archiveReference?.trim() || 'Archivo histórico oficial de Gerencia';
    const noticeLines = doc.splitTextToSize(
      `Evidencia fotográfica resguardada en archivo oficial: ${refText}`,
      174
    );
    const boxH = Math.max(20, 11 + noticeLines.length * 4.5);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(46, 117, 182);
    doc.roundedRect(14, photoY, 182, boxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(14, 42, 71);
    doc.text('RESGUARDO DOCUMENTAL DE EVIDENCIAS (ISO / 21 CFR PART 11)', 18, photoY + 6.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(noticeLines, 18, photoY + 12.5);
  } else {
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
    `Total en reporte: ${tickets.length} ticket(s) · ${shiftLabel ?? CURRENT_OPERATOR.shift}`,
    'FOR-TRJ-RES · Rev. 01'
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
    'Código Documento',
    'Revisión',
    'Código Máquina',
    'Máquina',
    'Área',
    'Plantilla',
    'Categoría',
    'Operador',
    'Turno',
    'Completado',
    'Duración (Seg)',
    'Cumplimiento (%)',
    'Cumple',
    'No Cumple',
    'N/A',
    'Sincronizado',
  ];

  const rows = runs.map((r) => [
    r.id,
    r.documentCode ?? 'FOR-TPM-01',
    formatTemplateRevision(r.templateVersion),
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
    r.synced ? 'Sí' : 'Pendiente',
  ]);

  const blob = new Blob([buildUtf8CsvContent(headers, rows)], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, `Schivo360_Auditorias_${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportTicketsToCsv(tickets: Finding[]): void {
  const headers = [
    'Folio',
    'Código Máquina',
    'Máquina',
    'Área',
    'Categoría',
    'Punto Evaluado / Falla',
    'Descripción de Falla',
    'Severidad',
    'Detuvo Máquina',
    'Estatus',
    'Causa Raíz / Acción Correctiva',
    'Reportado Por',
    'Fecha Reporte',
    'Asignado A',
    'Fecha Cierre',
    'Foto Antes',
    'Foto Después',
  ];

  const rows = tickets.map((t) => [
    t.id,
    t.assetCode,
    t.assetName,
    t.area,
    t.category,
    formatReportText(t.itemTitle, ''),
    formatReportText(t.description, ''),
    translateSeverityValue(t.severity),
    t.stoppedMachine || t.severity === 'Critica' ? 'Sí' : 'No',
    t.status,
    formatReportText(t.rootCause, ''),
    t.reportedBy,
    t.createdAt,
    t.assignedTo ?? '',
    t.resolvedAt ?? '',
    t.photoDataUrl ? 'Sí' : 'No',
    t.afterPhotoDataUrl ? 'Sí' : 'No',
  ]);

  const blob = new Blob([buildUtf8CsvContent(headers, rows)], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, `Schivo360_Tickets_${new Date().toISOString().slice(0, 10)}.csv`);
}

export interface SupervisionExportRow {
  assetCode: string;
  assetName: string;
  area: string;
  shift: string;
  tpmState:
    | 'Completado'
    | 'Con Hallazgos'
    | 'Pendiente'
    | 'NO REALIZADO'
    | 'Detenida por falla';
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
    `Supervisor: ${supervisorName} · Filtros: ${filterSummary}`,
    'FOR-SUP-01 · Rev. 01'
  );

  const completed = rows.filter((r) => r.tpmState === 'Completado').length;
  const withFindings = rows.filter((r) => r.tpmState === 'Con Hallazgos').length;
  const missed = rows.filter((r) => r.tpmState === 'NO REALIZADO').length;
  const stopped = rows.filter((r) => r.tpmState === 'Detenida por falla').length;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 34, 269, 13, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(14, 42, 71);
  doc.text(
    `Resumen (${periodLabel}):  Equipos: ${rows.length}   |   Completados: ${completed}   |   Con Hallazgos: ${withFindings}   |   Omitidos: ${missed}   |   Detenidas (Exentas): ${stopped}`,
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
        'Realizó TPM',
        '# Emp.',
        'Hora Entrega',
        'Cumplimiento',
        'Detalle / Estado Operativo',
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
      r.tpmState === 'Detenida por falla' ? 'Exenta' : `${r.compliancePercent}%`,
      formatReportText(r.overdueLabel ? r.overdueLabel : r.periodDetail),
    ]),
    theme: 'grid',
    headStyles: { fillColor: [14, 42, 71], textColor: [255, 255, 255], fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [15, 23, 42] },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const rowState = rows[data.row.index]?.tpmState;
        if (rowState === 'NO REALIZADO' || rowState === 'Detenida por falla') {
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
    'Código Máquina',
    'Máquina',
    'Área',
    'Turno',
    'Estado TPM',
    'Realizó TPM',
    'Número Empleado',
    'Hora Entrega',
    'Cumplimiento (%)',
    'Detalle del Periodo',
  ];

  const dataRows = rows.map((r) => [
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
    r.tpmState === 'Detenida por falla' ? 'Exenta' : r.compliancePercent,
    formatReportText(r.overdueLabel ? r.overdueLabel : r.periodDetail, ''),
  ]);

  const blob = new Blob([buildUtf8CsvContent(headers, dataRows)], {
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
    'Tipo Incidencia',
    'Título',
    'Severidad',
    'Estado',
    'Estado Químico',
    'Químico Específico',
    'Impacto Operativo',
    'Departamento',
    'Turno',
    'Reportado Por',
    'Fecha / Hora Inicio',
    'Hora Cierre',
    'Resuelto Por',
    'Tiempo Afectación (Min)',
    'Notas Reporte',
    'Notas Cierre',
  ];

  const dataRows = incidents.map((inc) => {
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
      formatReportText(inc.title, ''),
      translateSeverityValue(inc.severity),
      inc.status === 'Activo' ? 'Activo / Abierto' : inc.status,
      inc.chemicalStatus === 'agotado'
        ? 'Agotado (Crítico)'
        : inc.chemicalStatus === 'por_terminarse'
          ? 'Por terminarse (Preventivo)'
          : '',
      inc.chemicalName ?? '',
      formatReportText(inc.operationalImpact, ''),
      inc.department,
      inc.shift,
      inc.reportedBy,
      new Date(inc.createdAtIso).toLocaleString('es-MX'),
      inc.resolvedAtIso ? new Date(inc.resolvedAtIso).toLocaleString('es-MX') : '',
      inc.resolvedBy ?? '',
      Number.isNaN(elapsedMin) ? '' : elapsedMin,
      formatReportText(inc.notes, ''),
      formatReportText(inc.resolutionNotes, ''),
    ];
  });

  const blob = new Blob([buildUtf8CsvContent(headers, dataRows)], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(
    blob,
    `Schivo_Incidencias_Planta_${periodLabel.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export interface MachineDossierPdfPayload {
  asset: Asset;
  templateName?: string;
  templateDocumentCode?: string;
  templateVersion?: number;
  periodLabel: string;
  generatedBy: string;
  kpis: {
    statusLabel: string;
    totalFindings: number;
    criticalFindings: number;
    openFindings: number;
    downtimeLabel: string;
    powerDowntimeLabel?: string;
    mttrLabel: string;
  };
  recurringAlerts: {
    faultName: string;
    count: number;
    hasCritical: boolean;
  }[];
  findings: (Finding & { repairDurationLabel: string; formattedDate: string })[];
  powerEvents?: {
    formattedDate: string;
    incidentId: string;
    outageMinutes: number;
    warmupRequirementLabel: string;
    supervisorDecisionBy: string;
    warmupStatusLabel: string;
    warmupMinutes: number;
    totalDowntimeMinutes: number;
    completedBy: string;
  }[];
  audits: (AuditRun & { formattedDate: string })[];
  notes: (MachineMaintenanceNote & { formattedDate: string })[];
}

/**
 * Generates a formal Technical Machine Dossier PDF ("Expediente Técnico de Máquina")
 * with period KPIs, recurrence warnings, chronological fault/root-cause table,
 * TPM/5S audits, and maintenance notes.
 */
export function exportMachineDossierToPdf(payload: MachineDossierPdfPayload): void {
  const {
    asset,
    periodLabel,
    generatedBy,
    kpis,
    recurringAlerts,
    findings,
    powerEvents = [],
    audits,
    notes,
  } = payload;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const docControlBadge = payload.templateDocumentCode
    ? `${payload.templateDocumentCode} · ${formatTemplateRevision(payload.templateVersion)}`
    : 'FOR-EXP-01 · Rev. 01';

  drawFormalHeader(
    doc,
    'Expediente Técnico por Máquina',
    `${asset.code} — ${asset.name} (${asset.area}) · ${periodLabel}`,
    docControlBadge
  );

  // Machine technical metadata bar
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, 35, pageW - 28, 22, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(14, 42, 71);
  doc.text(`Equipo: ${asset.code} — ${asset.name}`, 18, 41.5, { maxWidth: 92 });
  doc.text(`Modelo: ${asset.model || 'Equipo CNC'}`, 18, 47.5, { maxWidth: 92 });
  doc.text(`Departamento / Área: ${asset.department ?? 'Maquinado'} · ${asset.area}`, 18, 53.5, {
    maxWidth: 92,
  });

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Periodo: ${periodLabel}`, 116, 41.5, { maxWidth: 76 });
  doc.text(
    `Plantilla TPM: ${payload.templateName || 'Sin plantilla asignada'}`,
    116,
    47.5,
    { maxWidth: 76 }
  );
  doc.text(`Emitido por: ${generatedBy}`, 116, 53.5, { maxWidth: 76 });

  // 4 KPI Summary Boxes
  const kpiY = 61;
  const cardGap = 3.5;
  const cardW = (pageW - 28 - cardGap * 3) / 4;
  const kpiCards: {
    label: string;
    value: string;
    sub: string;
    accent: [number, number, number];
  }[] = [
    {
      label: 'ESTADO ACTUAL',
      value: kpis.statusLabel,
      sub: `Último TPM: ${asset.lastCompliance}%`,
      accent:
        asset.status === 'Operativa'
          ? [16, 185, 129]
          : asset.status === 'Advertencia' || asset.status === 'En Warm-Up'
            ? [245, 158, 11]
            : [224, 82, 82],
    },
    {
      label: 'FALLAS / TARJETAS',
      value: String(kpis.totalFindings),
      sub: `${kpis.criticalFindings} crít. · ${kpis.openFindings} abiertas`,
      accent: kpis.criticalFindings > 0 ? [224, 82, 82] : [46, 117, 182],
    },
    {
      label: 'TIEMPO MUERTO',
      value: kpis.downtimeLabel,
      sub: kpis.powerDowntimeLabel
        ? `Eléctrico/Warm-Up: ${kpis.powerDowntimeLabel}`
        : 'Paro por fallas críticas',
      accent: [14, 42, 71],
    },
    {
      label: 'MTTR PROMEDIO',
      value: kpis.mttrLabel,
      sub: 'Reacción y cierre',
      accent: [116, 184, 91],
    },
  ];

  kpiCards.forEach((card, idx) => {
    const x = 14 + idx * (cardW + cardGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, kpiY, cardW, 20, 2, 2, 'FD');
    doc.setFillColor(...card.accent);
    doc.rect(x, kpiY, 2.2, 20, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, x + 5, kpiY + 5.5);

    doc.setFontSize(11);
    doc.setTextColor(...card.accent);
    doc.text(card.value, x + 5, kpiY + 12.5, { maxWidth: cardW - 7 });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.sub, x + 5, kpiY + 17.5, { maxWidth: cardW - 7 });
  });

  let cursorY = kpiY + 25;

  // Recurrence Alerts Banner if any
  if (recurringAlerts.length > 0) {
    const alertHeight = 8 + recurringAlerts.length * 5.2;
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(224, 82, 82);
    doc.roundedRect(14, cursorY, pageW - 28, alertHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(185, 28, 28);
    doc.text('ALERTA DE FALLAS REPETITIVAS (ÚLTIMOS 30 DÍAS)', 18, cursorY + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(127, 29, 29);
    recurringAlerts.forEach((alert, idx) => {
      doc.text(
        `• ${alert.faultName} se ha repetido ${alert.count} veces este mes${alert.hasCritical ? ' (incluye severidad Crítica)' : ''}.`,
        18,
        cursorY + 10.5 + idx * 5,
        { maxWidth: pageW - 36 }
      );
    });
    cursorY += alertHeight + 5;
  }

  // Section 1: Chronological Faults / Red Tags & Root Causes
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 42, 71);
  doc.text(`1. Historial Cronológico de Fallas y Causas Raíz (${findings.length})`, 14, cursorY);

  autoTable(doc, {
    startY: cursorY + 3,
    head: [['Fecha', 'Folio / Sev.', 'Falla y Descripción', 'Causa Raíz Documentada', 'Reparación', 'Estatus']],
    body:
      findings.length > 0
        ? findings.map((f) => [
            f.formattedDate,
            `${f.id}\n${f.severity === 'Critica' ? 'Crítica' : f.severity}`,
            `${f.itemTitle}\n${f.description}\nReportó: ${f.reportedBy}${
              f.evidenceArchived
                ? `\n[Evidencia fotográfica resguardada en archivo oficial: ${
                    f.archiveReference || 'Archivo oficial'
                  }]`
                : ''
            }`,
            f.rootCause?.trim() || 'Pendiente de documentar',
            f.repairDurationLabel,
            f.resolvedBy ? `${f.status}\n${f.resolvedBy}` : f.status,
          ])
        : [['—', '—', 'Sin fallas ni tarjetas rojas registradas en este periodo.', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [14, 42, 71], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
    styles: { fontSize: 7.3, cellPadding: 2.3, valign: 'top', textColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 23 },
      1: { cellWidth: 21 },
      2: { cellWidth: 50 },
      3: { cellWidth: 46 },
      4: { cellWidth: 20 },
      5: { cellWidth: 22 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 1) {
        const text = String(data.cell.raw ?? '');
        if (text.includes('Crítica')) {
          data.cell.styles.textColor = [185, 28, 28];
          data.cell.styles.fontStyle = 'bold';
        } else if (text.includes('Media')) {
          data.cell.styles.textColor = [180, 83, 9];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 25) + 8;

  let sectionNumber = 2;

  // Section: Power Outage & Warm-Up External Downtime Breakdown (if any)
  if (powerEvents.length > 0) {
    if (cursorY > 240) {
      doc.addPage();
      cursorY = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(14, 42, 71);
    doc.text(
      `${sectionNumber}. Paros por Falla Eléctrica y Warm-Up — Causa Externa (${powerEvents.length})`,
      14,
      cursorY
    );
    sectionNumber += 1;

    autoTable(doc, {
      startY: cursorY + 3,
      head: [
        [
          'Fecha / Folio',
          'Apagón',
          'Decisión Supervisor',
          'Estado Warm-Up',
          'Warm-Up',
          'Total / Liberó',
        ],
      ],
      body: powerEvents.map((ev) => [
        `${ev.formattedDate}\n${ev.incidentId}`,
        `${ev.outageMinutes} min`,
        `${formatReportText(ev.warmupRequirementLabel)}\n${formatReportText(ev.supervisorDecisionBy)}`,
        formatReportText(ev.warmupStatusLabel),
        `${ev.warmupMinutes} min`,
        `${ev.totalDowntimeMinutes} min\n${formatReportText(ev.completedBy)}`,
      ]),
      theme: 'grid',
      headStyles: { fillColor: [180, 83, 9], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
      styles: { fontSize: 7.2, cellPadding: 2.2, valign: 'top', textColor: [30, 41, 59] },
      columnStyles: {
        0: { cellWidth: 27 },
        1: { cellWidth: 18, halign: 'center' },
        2: { cellWidth: 46 },
        3: { cellWidth: 39 },
        4: { cellWidth: 18, halign: 'center' },
        5: { cellWidth: 34 },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 25) + 8;
  }

  // Section: Maintenance Technical Notes (if any)
  if (notes.length > 0) {
    if (cursorY > 245) {
      doc.addPage();
      cursorY = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(14, 42, 71);
    doc.text(`${sectionNumber}. Notas Técnicas de Mantenimiento (${notes.length})`, 14, cursorY);
    sectionNumber += 1;

    autoTable(doc, {
      startY: cursorY + 3,
      head: [['Fecha', 'Tipo', 'Título / Intervención', 'Autor', 'Tiempo']],
      body: notes.map((n) => [
        n.formattedDate,
        n.noteType,
        `${n.title}\n${n.content}`,
        n.authorName,
        n.downtimeMinutes ? `${n.downtimeMinutes} min` : '—',
      ]),
      theme: 'grid',
      headStyles: { fillColor: [46, 117, 182], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
      styles: { fontSize: 7.3, cellPadding: 2.3, valign: 'top', textColor: [30, 41, 59] },
      columnStyles: {
        0: { cellWidth: 26 },
        1: { cellWidth: 22 },
        2: { cellWidth: 84 },
        3: { cellWidth: 32 },
        4: { cellWidth: 18 },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 25) + 8;
  }

  // Section: TPM / 5S Audits Summary
  if (cursorY > 245) {
    doc.addPage();
    cursorY = 20;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 42, 71);
  doc.text(`${sectionNumber}. Auditorías TPM / 5S Realizadas (${audits.length})`, 14, cursorY);

  autoTable(doc, {
    startY: cursorY + 3,
    head: [['Fecha', 'Turno', 'Operador', 'Plantilla / Doc.', 'Calif.', 'NO CUMPLE']],
    body:
      audits.length > 0
        ? audits.map((r) => [
            r.formattedDate,
            r.shift,
            r.operatorName,
            `${r.templateName}\n${r.documentCode ?? 'FOR-TPM-01'} · ${formatTemplateRevision(r.templateVersion)}`,
            `${r.score}%`,
            r.noCumpleCount > 0 ? `${r.noCumpleCount} punto(s)` : '0',
          ])
        : [['—', '—', 'Sin auditorías TPM/5S registradas en este periodo.', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [14, 42, 71], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
    styles: { fontSize: 7.3, cellPadding: 2.2, valign: 'middle', textColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 32 },
      2: { cellWidth: 36 },
      3: { cellWidth: 50 },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 22, halign: 'center' },
    },
  });

  stampPageNumbers(doc);
  const safeCode = asset.code.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`Schivo_Expediente_${safeCode}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * Exports filtered immutable ISO 9001 / ISO 13485 audit logs to UTF-8 BOM CSV.
 * Uses `reportFormatter.ts` so ZERO raw JSON, braces, or technical keys ever appear.
 */
export function exportAuditLogsToCsv(logs: AuditLogEntry[], filterSummary: string): void {
  const headers = [
    'Folio',
    'Fecha y Hora Servidor',
    'No. Empleado',
    'Responsable',
    'Rol',
    'Departamento',
    'Acción',
    'Entidad',
    'Motivo del Cambio',
    'Estado Anterior',
    'Estado Nuevo',
    'Filtros Aplicados',
  ];

  const rows = logs.map((log) => {
    const { before, after } = formatAuditChangePair(log);
    return [
      log.id,
      new Date(log.serverTimestamp).toLocaleString('es-MX'),
      log.actorId,
      log.actorName,
      translateRole(log.actorRole),
      log.department,
      translateActionType(log.actionType),
      translateEntityType(log.entityType),
      formatReportText(log.reason, 'Sin motivo registrado'),
      before,
      after,
      formatReportText(filterSummary, ''),
    ];
  });

  const blob = new Blob([buildUtf8CsvContent(headers, rows)], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(
    blob,
    `Schivo360_Bitacora_Auditoria_ISO_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

/**
 * Exports filtered immutable ISO 9001 / ISO 13485 audit logs to a formal Landscape PDF.
 * Uses `reportFormatter.ts` to present clear, human-readable Spanish summaries (zero raw JSON).
 */
export function exportAuditLogsToPdf(
  logs: AuditLogEntry[],
  filterSummary: string,
  exportedBy: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  drawFormalHeader(
    doc,
    'Bitácora Inmutable de Auditoría (ISO 9001 / ISO 13485)',
    `Exportado por: ${exportedBy} · ${filterSummary} · ${logs.length} evento(s)`,
    'FOR-AUD-ISO-01 · Rev. 01'
  );

  autoTable(doc, {
    startY: 36,
    head: [
      [
        'Fecha / Hora Servidor',
        'Usuario (Actor)',
        'Depto.',
        'Acción',
        'Entidad',
        'Motivo del Cambio',
        'Detalle del Cambio (Antes → Después)',
      ],
    ],
    body:
      logs.length > 0
        ? logs.map((log) => {
            const { pdfSummary } = formatAuditChangePair(log);
            return [
              new Date(log.serverTimestamp).toLocaleString('es-MX', {
                year: '2-digit',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }),
              `${log.actorName}\n#${log.actorId} · ${translateRole(log.actorRole)}`,
              log.department,
              translateActionType(log.actionType),
              translateEntityType(log.entityType),
              formatReportText(log.reason),
              pdfSummary,
            ];
          })
        : [['—', '—', '—', '—', '—', 'Sin eventos de auditoría para los filtros seleccionados.', '—']],
    theme: 'grid',
    headStyles: { fillColor: [14, 42, 71], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
    bodyStyles: { fontSize: 7.2, textColor: [15, 23, 42], valign: 'top', cellPadding: 2.2 },
    columnStyles: {
      0: { cellWidth: 28 },
      1: { cellWidth: 36 },
      2: { cellWidth: 22 },
      3: { cellWidth: 26, fontStyle: 'bold' },
      4: { cellWidth: 26 },
      5: { cellWidth: 52 },
      6: { cellWidth: 79 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 3) {
        const val = String(data.cell.raw ?? '').toUpperCase();
        if (val.includes('DESACTIVACIÓN')) {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
        } else if (val.includes('EDICIÓN')) {
          data.cell.styles.fillColor = [219, 234, 254];
          data.cell.styles.textColor = [30, 64, 175];
        } else if (val.includes('CAMBIO')) {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [146, 64, 14];
        } else if (val.includes('ALTA')) {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
        }
      }
    },
  });

  stampPageNumbers(doc);
  doc.save(`Schivo360_Bitacora_Auditoria_ISO_${new Date().toISOString().slice(0, 10)}.pdf`);
}

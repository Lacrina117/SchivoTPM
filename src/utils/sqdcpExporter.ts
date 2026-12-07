import JSZip from 'jszip';
import jsPDF from 'jspdf';
import autoTable, { type CellDef, type RowInput } from 'jspdf-autotable';
import {
  SQDCP_FPY_TARGET_PCT,
  SQDCP_SAFETY_TARGET,
  buildSqdcpSlotKey,
  formatSqdcpDowntime,
  formatSqdcpFpy,
  type Asset,
  type SqdcpLog,
  type SqdcpPeriodMode,
} from '../types/database';
import {
  SPANISH_MONTH_NAMES,
  buildSingleDayColumn,
  buildSqdcpLogLookup,
  computeSqdcpPeriodSummary,
  formatLongDateEs,
  formatShortDateDm,
  getMonthWeekBlocks,
  getWeekDaysFromMonday,
  sanitizeFilenameSegment,
  sanitizeSpreadsheetText,
  type SqdcpDayColumn,
} from './sqdcpUtils';

export interface SqdcpExportParams {
  machine: Asset;
  periodMode: SqdcpPeriodMode;
  /** YYYY-MM-DD (used for diario, or any date inside the selected week for semanal) */
  selectedDate: string;
  /** YYYY-MM-DD (Monday of selected week, used when periodMode === 'semanal') */
  selectedWeekMonday: string;
  /** Used when periodMode === 'mensual' */
  selectedYear: number;
  selectedMonth: number; // 1..12
  logs: SqdcpLog[];
  exportedBy?: string;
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

function buildExportFilename(params: SqdcpExportParams, ext: 'xlsx' | 'pdf'): string {
  const machineSeg = sanitizeFilenameSegment(params.machine.name);
  if (params.periodMode === 'diario') {
    return `SQDCP_${machineSeg}_Diario_${params.selectedDate}.${ext}`;
  }
  if (params.periodMode === 'semanal') {
    return `SQDCP_${machineSeg}_Semanal_${params.selectedWeekMonday}.${ext}`;
  }
  const mm = String(params.selectedMonth).padStart(2, '0');
  return `SQDCP_${machineSeg}_Mensual_${params.selectedYear}-${mm}.${ext}`;
}

function getPeriodSubtitle(params: SqdcpExportParams): string {
  if (params.periodMode === 'diario') {
    return `Diario · ${formatLongDateEs(params.selectedDate)}`;
  }
  if (params.periodMode === 'semanal') {
    const days = getWeekDaysFromMonday(params.selectedWeekMonday);
    return `Semanal · ${formatShortDateDm(days[0].date)} al ${formatShortDateDm(days[6].date)} (${params.selectedWeekMonday.slice(0, 4)})`;
  }
  const monthName = SPANISH_MONTH_NAMES[Math.max(0, Math.min(11, params.selectedMonth - 1))];
  return `Mensual · ${monthName} ${params.selectedYear}`;
}

// =============================================================================
// NATIVE OOXML (.xlsx) GENERATOR VIA JSZIP (ZERO VULNERABLE DEPENDENCIES)
// =============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(col1Based: number): string {
  let n = col1Based;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function cellRef(col1Based: number, row1Based: number): string {
  return `${colIndexToLetter(col1Based)}${row1Based}`;
}

interface XlsxCell {
  col: number; // 1-based
  value: string | number | null;
  style: number;
  /** Set true for numeric Excel values; false/omitted for safe inline strings */
  isNumber?: boolean;
}

interface XlsxRow {
  rowNum: number; // 1-based
  height?: number;
  cells: XlsxCell[];
}

interface XlsxSheetSpec {
  name: string;
  colWidths: number[];
  merges: string[];
  rows: XlsxRow[];
}

const STYLE = {
  DEFAULT: 0,
  BANNER_TITLE: 1,
  BANNER_SUB: 2,
  HEADER_DARK: 3,
  SUBHEADER: 4,
  CAT_S: 5,
  CAT_Q: 6,
  CAT_D: 7,
  CAT_C: 8,
  CAT_P: 9,
  INDICATOR: 10,
  META: 11,
  DATA: 12,
  DATA_PASS: 13,
  DATA_FAIL: 14,
  NOTES_HEADER: 15,
  NOTES_TEXT: 16,
  NOTES_DAY: 17,
  SUMMARY_LABEL: 18,
  SUMMARY_VALUE: 19,
  MUTED: 20,
} as const;

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="10">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF9F1239"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF5B21B6"/><name val="Calibri"/></font>
    <font><sz val="9"/><color rgb="FF94A3B8"/><name val="Calibri"/></font>
  </fonts>
  <fills count="14">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0E2A47"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE4E6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDE9FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="21">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="8" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="9" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="10" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="11" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="12" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="13" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="10" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="13" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
}

function renderSheetXml(spec: XlsxSheetSpec): string {
  const colsXml = spec.colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join('');

  const rowsXml = spec.rows
    .map((row) => {
      const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = row.cells
        .map((c) => {
          const ref = cellRef(c.col, row.rowNum);
          if (c.value === null || c.value === undefined || c.value === '') {
            return `<c r="${ref}" s="${c.style}"/>`;
          }
          if (c.isNumber && typeof c.value === 'number' && Number.isFinite(c.value)) {
            return `<c r="${ref}" s="${c.style}"><v>${c.value}</v></c>`;
          }
          return `<c r="${ref}" s="${c.style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(c.value))}</t></is></c>`;
        })
        .join('');
      return `<row r="${row.rowNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  const mergesXml =
    spec.merges.length > 0
      ? `<mergeCells count="${spec.merges.length}">${spec.merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="19"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${mergesXml}
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="1"/>
</worksheet>`;
}

function buildSqdcpMatrixSheet(
  sheetName: string,
  machine: Asset,
  subtitle: string,
  days: SqdcpDayColumn[],
  logLookup: Map<string, SqdcpLog>
): XlsxSheetSpec {
  const totalCols = 3 + days.length * 2;
  const colWidths = [15, 27, 9, ...Array(days.length * 2).fill(days.length === 1 ? 18 : 11)];
  const merges: string[] = [];
  const rows: XlsxRow[] = [];

  const getLog = (day: SqdcpDayColumn, shift: 'Día' | 'Noche'): SqdcpLog | undefined =>
    logLookup.get(buildSqdcpSlotKey(machine.id, day.date, shift));

  const fillRowBanner = (rowNum: number, text: string, style: number, height: number) => {
    const cells: XlsxCell[] = [{ col: 1, value: text, style }];
    for (let c = 2; c <= totalCols; c += 1) {
      cells.push({ col: c, value: null, style });
    }
    rows.push({ rowNum, height, cells });
    merges.push(`${cellRef(1, rowNum)}:${cellRef(totalCols, rowNum)}`);
  };

  // Row 1 & 2: Official Header
  fillRowBanner(1, 'TABLERO DE GESTIÓN DIARIA — SQDCP', STYLE.BANNER_TITLE, 26);
  fillRowBanner(
    2,
    `MÁQUINA: ${sanitizeSpreadsheetText(machine.name)}   |   ${subtitle}   |   Schivo Manufacturing Mexico SA de CV`,
    STYLE.BANNER_SUB,
    20
  );

  // Row 4 & 5: Matrix Headers (Categoría | Indicador | Meta | L (Día/Noche) ... D (Día/Noche))
  const row4Cells: XlsxCell[] = [
    { col: 1, value: 'Categoría', style: STYLE.HEADER_DARK },
    { col: 2, value: 'Indicador', style: STYLE.HEADER_DARK },
    { col: 3, value: 'Meta', style: STYLE.HEADER_DARK },
  ];
  const row5Cells: XlsxCell[] = [
    { col: 1, value: null, style: STYLE.HEADER_DARK },
    { col: 2, value: null, style: STYLE.HEADER_DARK },
    { col: 3, value: null, style: STYLE.HEADER_DARK },
  ];

  merges.push('A4:A5', 'B4:B5', 'C4:C5');

  days.forEach((day, idx) => {
    const cDia = 4 + idx * 2;
    const cNoche = cDia + 1;
    const headerLabel =
      days.length === 1
        ? `${day.dayName} (${day.shortDate})`
        : `${day.shortLetter} (${day.shortDate})`;
    row4Cells.push(
      { col: cDia, value: headerLabel, style: STYLE.HEADER_DARK },
      { col: cNoche, value: null, style: STYLE.HEADER_DARK }
    );
    merges.push(`${cellRef(cDia, 4)}:${cellRef(cNoche, 4)}`);
    row5Cells.push(
      { col: cDia, value: 'Día', style: STYLE.SUBHEADER },
      { col: cNoche, value: 'Noche', style: STYLE.SUBHEADER }
    );
  });

  rows.push({ rowNum: 4, height: 22, cells: row4Cells });
  rows.push({ rowNum: 5, height: 19, cells: row5Cells });

  // Row 6: No Emp subrow
  const row6Cells: XlsxCell[] = [
    { col: 1, value: 'No Emp', style: STYLE.SUBHEADER },
    { col: 2, value: null, style: STYLE.SUBHEADER },
    { col: 3, value: null, style: STYLE.SUBHEADER },
  ];
  merges.push('A6:C6');
  days.forEach((day, idx) => {
    const cDia = 4 + idx * 2;
    const logD = getLog(day, 'Día');
    const logN = getLog(day, 'Noche');
    const muted = !day.inSelectedMonth;
    row6Cells.push(
      {
        col: cDia,
        value: logD ? sanitizeSpreadsheetText(logD.employeeNumber) : '-',
        style: muted ? STYLE.MUTED : STYLE.SUBHEADER,
      },
      {
        col: cDia + 1,
        value: logN ? sanitizeSpreadsheetText(logN.employeeNumber) : '-',
        style: muted ? STYLE.MUTED : STYLE.SUBHEADER,
      }
    );
  });
  rows.push({ rowNum: 6, height: 19, cells: row6Cells });

  // Helper to build data rows
  const addMetricRow = (
    rowNum: number,
    catLabel: string | null,
    catStyle: number,
    indicator: string,
    meta: string,
    cellBuilder: (log: SqdcpLog | undefined, muted: boolean) => { value: string | number; style: number; isNumber?: boolean }
  ) => {
    const cells: XlsxCell[] = [
      { col: 1, value: catLabel, style: catStyle },
      { col: 2, value: indicator, style: STYLE.INDICATOR },
      { col: 3, value: meta, style: STYLE.META },
    ];
    days.forEach((day, idx) => {
      const cDia = 4 + idx * 2;
      const muted = !day.inSelectedMonth;
      const resD = cellBuilder(getLog(day, 'Día'), muted);
      const resN = cellBuilder(getLog(day, 'Noche'), muted);
      cells.push(
        { col: cDia, value: resD.value, style: resD.style, isNumber: resD.isNumber },
        { col: cDia + 1, value: resN.value, style: resN.style, isNumber: resN.isNumber }
      );
    });
    rows.push({ rowNum, height: 21, cells });
  };

  // Row 7: S - Safety
  addMetricRow(7, 'S - Safety', STYLE.CAT_S, 'Zero Incidentes registrables', '0', (log, muted) => {
    if (!log) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    const pass = log.safetyIncidents <= SQDCP_SAFETY_TARGET;
    return {
      value: log.safetyIncidents,
      style: muted ? STYLE.MUTED : pass ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
      isNumber: true,
    };
  });

  // Row 8: Q - Quality
  addMetricRow(8, 'Q - Quality', STYLE.CAT_Q, 'Calidad en proceso FPY', '98%', (log, muted) => {
    if (!log || log.fpyQualityPct === null) {
      return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    }
    const pass = log.fpyQualityPct >= SQDCP_FPY_TARGET_PCT;
    return {
      value: formatSqdcpFpy(log.fpyQualityPct),
      style: muted ? STYLE.MUTED : pass ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
    };
  });

  // Row 9 & 10: D - Delivery
  addMetricRow(9, 'D - Delivery', STYLE.CAT_D, 'Pallet 1', '-', (log, muted) => {
    if (!log) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return { value: log.pallet1Pieces, style: muted ? STYLE.MUTED : STYLE.DATA, isNumber: true };
  });
  addMetricRow(10, null, STYLE.CAT_D, 'Pallet 2', '-', (log, muted) => {
    if (!log || log.pallet2Pieces === null) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return { value: log.pallet2Pieces, style: muted ? STYLE.MUTED : STYLE.DATA, isNumber: true };
  });
  merges.push('A9:A10');

  // Row 11-14: C - Cost
  addMetricRow(11, 'C - Cost', STYLE.CAT_C, 'SCRAP Pallet 1', '0', (log, muted) => {
    if (!log) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return {
      value: log.pallet1Scrap,
      style: muted ? STYLE.MUTED : log.pallet1Scrap > 0 ? STYLE.DATA_FAIL : STYLE.DATA_PASS,
      isNumber: true,
    };
  });
  addMetricRow(12, null, STYLE.CAT_C, 'SCRAP Pallet 2', '0', (log, muted) => {
    if (!log || log.pallet2Scrap === null) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return {
      value: log.pallet2Scrap,
      style: muted ? STYLE.MUTED : log.pallet2Scrap > 0 ? STYLE.DATA_FAIL : STYLE.DATA_PASS,
      isNumber: true,
    };
  });
  addMetricRow(13, null, STYLE.CAT_C, 'Tiempo Muerto Pallet 1', '0', (log, muted) => {
    if (!log) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return {
      value: formatSqdcpDowntime(log.pallet1DowntimeMinutes),
      style: muted ? STYLE.MUTED : STYLE.DATA,
    };
  });
  addMetricRow(14, null, STYLE.CAT_C, 'Tiempo Muerto Pallet 2', '0', (log, muted) => {
    if (!log || log.pallet2DowntimeMinutes === null) {
      return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    }
    return {
      value: formatSqdcpDowntime(log.pallet2DowntimeMinutes),
      style: muted ? STYLE.MUTED : STYLE.DATA,
    };
  });
  merges.push('A11:A14');

  // Row 15: P - People
  addMetricRow(15, 'P - People', STYLE.CAT_P, 'Asistencia', '✓', (log, muted) => {
    if (!log) return { value: '-', style: muted ? STYLE.MUTED : STYLE.DATA };
    return {
      value: log.attendance ? '✓' : '✗',
      style: muted ? STYLE.MUTED : log.attendance ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
    };
  });

  // Row 17: Notes Section Banner
  fillRowBanner(17, 'NOTAS / ACCIONES DEL TURNO', STYLE.NOTES_HEADER, 22);

  // Split remaining columns across Día & Noche notes
  const diaStartCol = 3;
  const splitSpan = Math.max(1, Math.floor((totalCols - 2) / 2));
  const diaEndCol = diaStartCol + splitSpan - 1;
  const nocheStartCol = diaEndCol + 1;
  const nocheEndCol = totalCols;

  const buildMergedNoteRow = (
    rowNum: number,
    col1Val: string,
    col2Val: string,
    diaVal: string,
    nocheVal: string,
    isHeader: boolean
  ) => {
    const dayStyle = isHeader ? STYLE.SUBHEADER : STYLE.NOTES_DAY;
    const textStyle = isHeader ? STYLE.SUBHEADER : STYLE.NOTES_TEXT;
    const cells: XlsxCell[] = [
      { col: 1, value: col1Val, style: dayStyle },
      { col: 2, value: col2Val, style: dayStyle },
    ];
    for (let c = diaStartCol; c <= diaEndCol; c += 1) {
      cells.push({ col: c, value: c === diaStartCol ? diaVal : null, style: textStyle });
    }
    for (let c = nocheStartCol; c <= nocheEndCol; c += 1) {
      cells.push({ col: c, value: c === nocheStartCol ? nocheVal : null, style: textStyle });
    }
    if (diaEndCol > diaStartCol) {
      merges.push(`${cellRef(diaStartCol, rowNum)}:${cellRef(diaEndCol, rowNum)}`);
    }
    if (nocheEndCol > nocheStartCol) {
      merges.push(`${cellRef(nocheStartCol, rowNum)}:${cellRef(nocheEndCol, rowNum)}`);
    }
    const maxLen = Math.max(diaVal.length, nocheVal.length);
    const estLines = isHeader ? 1 : Math.max(1, Math.ceil(maxLen / 55));
    rows.push({ rowNum, height: isHeader ? 20 : Math.min(90, 18 + (estLines - 1) * 14), cells });
  };

  buildMergedNoteRow(18, 'Día', 'Fecha', 'Turno Día — Notas / Acciones', 'Turno Noche — Notas / Acciones', true);

  days.forEach((day, idx) => {
    const logD = getLog(day, 'Día');
    const logN = getLog(day, 'Noche');
    const noteD = logD?.notesActions
      ? sanitizeSpreadsheetText(`${logD.employeeNumber}: ${logD.notesActions}`)
      : '-';
    const noteN = logN?.notesActions
      ? sanitizeSpreadsheetText(`${logN.employeeNumber}: ${logN.notesActions}`)
      : '-';
    buildMergedNoteRow(19 + idx, day.dayName, day.shortDate, noteD, noteN, false);
  });

  return {
    name: sheetName.slice(0, 31),
    colWidths,
    merges,
    rows,
  };
}

function buildMonthlySummarySheet(
  machine: Asset,
  year: number,
  month1To12: number,
  monthLogs: SqdcpLog[],
  weekBlocks: ReturnType<typeof getMonthWeekBlocks>,
  logLookup: Map<string, SqdcpLog>
): XlsxSheetSpec {
  const monthName = SPANISH_MONTH_NAMES[Math.max(0, Math.min(11, month1To12 - 1))];
  const summary = computeSqdcpPeriodSummary(monthLogs);
  const totalCols = 9;
  const colWidths = [24, 14, 14, 14, 14, 14, 14, 16, 16];
  const merges: string[] = [];
  const rows: XlsxRow[] = [];

  const fillBanner = (rowNum: number, text: string, style: number, height: number) => {
    const cells: XlsxCell[] = [{ col: 1, value: text, style }];
    for (let c = 2; c <= totalCols; c += 1) cells.push({ col: c, value: null, style });
    rows.push({ rowNum, height, cells });
    merges.push(`${cellRef(1, rowNum)}:${cellRef(totalCols, rowNum)}`);
  };

  fillBanner(1, 'TABLERO DE GESTIÓN DIARIA — SQDCP (RESUMEN MENSUAL)', STYLE.BANNER_TITLE, 26);
  fillBanner(
    2,
    `MÁQUINA: ${sanitizeSpreadsheetText(machine.name)}   |   PERIODO: ${monthName} ${year}   |   Schivo Manufacturing Mexico SA de CV`,
    STYLE.BANNER_SUB,
    20
  );

  // KPI Overview Block (Rows 4..8)
  const kpiPairs: [string, string, number][] = [
    ['Turnos Capturados', String(summary.shiftsCaptured), STYLE.SUMMARY_VALUE],
    [
      'S — Total Incidentes Registrables (Meta: 0)',
      String(summary.totalSafetyIncidents),
      summary.totalSafetyIncidents === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
    ],
    [
      'Q — FPY Mensual Consolidado (Meta: 98%)',
      formatSqdcpFpy(summary.weightedFpyPct),
      summary.weightedFpyPct === null
        ? STYLE.SUMMARY_VALUE
        : summary.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
          ? STYLE.DATA_PASS
          : STYLE.DATA_FAIL,
    ],
    ['D — Total Piezas Maquinadas (P1 + P2)', String(summary.totalPieces), STYLE.SUMMARY_VALUE],
    ['C — Total SCRAP (P1 + P2)', String(summary.totalScrap), summary.totalScrap === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL],
    ['C — Tiempo Muerto Acumulado', formatSqdcpDowntime(summary.totalDowntimeMinutes), STYLE.SUMMARY_VALUE],
    ['P — Asistencias Registradas', `${summary.attendanceCount} / ${summary.shiftsCaptured}`, STYLE.SUMMARY_VALUE],
  ];

  kpiPairs.forEach(([label, val, valStyle], idx) => {
    const r = 4 + idx;
    rows.push({
      rowNum: r,
      height: 20,
      cells: [
        { col: 1, value: label, style: STYLE.SUMMARY_LABEL },
        { col: 2, value: null, style: STYLE.SUMMARY_LABEL },
        { col: 3, value: null, style: STYLE.SUMMARY_LABEL },
        { col: 4, value: val, style: valStyle },
        { col: 5, value: null, style: valStyle },
      ],
    });
    merges.push(`A${r}:C${r}`, `D${r}:E${r}`);
  });

  // Weekly breakdown table starting at row 12
  const headerRow = 12;
  rows.push({
    rowNum: headerRow,
    height: 22,
    cells: [
      { col: 1, value: 'Semana', style: STYLE.HEADER_DARK },
      { col: 2, value: 'Turnos', style: STYLE.HEADER_DARK },
      { col: 3, value: 'Incidentes (S)', style: STYLE.HEADER_DARK },
      { col: 4, value: 'Piezas P1', style: STYLE.HEADER_DARK },
      { col: 5, value: 'Piezas P2', style: STYLE.HEADER_DARK },
      { col: 6, value: 'SCRAP Total', style: STYLE.HEADER_DARK },
      { col: 7, value: 'FPY (Q)', style: STYLE.HEADER_DARK },
      { col: 8, value: 'TM Total (C)', style: STYLE.HEADER_DARK },
      { col: 9, value: 'Asistencia (P)', style: STYLE.HEADER_DARK },
    ],
  });

  weekBlocks.forEach((wb, idx) => {
    const weekLogs: SqdcpLog[] = [];
    for (const day of wb.days) {
      if (!day.inSelectedMonth) continue;
      const dLog = logLookup.get(buildSqdcpSlotKey(machine.id, day.date, 'Día'));
      const nLog = logLookup.get(buildSqdcpSlotKey(machine.id, day.date, 'Noche'));
      if (dLog) weekLogs.push(dLog);
      if (nLog) weekLogs.push(nLog);
    }
    const ws = computeSqdcpPeriodSummary(weekLogs);
    const r = headerRow + 1 + idx;
    rows.push({
      rowNum: r,
      height: 20,
      cells: [
        { col: 1, value: wb.label, style: STYLE.INDICATOR },
        { col: 2, value: ws.shiftsCaptured, style: STYLE.DATA, isNumber: true },
        {
          col: 3,
          value: ws.totalSafetyIncidents,
          style: ws.shiftsCaptured === 0 ? STYLE.DATA : ws.totalSafetyIncidents === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
          isNumber: true,
        },
        { col: 4, value: ws.totalPallet1Pieces, style: STYLE.DATA, isNumber: true },
        {
          col: 5,
          value: ws.hasPallet2Data ? ws.totalPallet2Pieces : '-',
          style: STYLE.DATA,
          isNumber: ws.hasPallet2Data,
        },
        {
          col: 6,
          value: ws.totalScrap,
          style: ws.shiftsCaptured === 0 ? STYLE.DATA : ws.totalScrap === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
          isNumber: true,
        },
        {
          col: 7,
          value: formatSqdcpFpy(ws.weightedFpyPct),
          style:
            ws.weightedFpyPct === null
              ? STYLE.DATA
              : ws.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
                ? STYLE.DATA_PASS
                : STYLE.DATA_FAIL,
        },
        { col: 8, value: formatSqdcpDowntime(ws.totalDowntimeMinutes), style: STYLE.DATA },
        { col: 9, value: `${ws.attendanceCount}/${ws.shiftsCaptured}`, style: STYLE.DATA },
      ],
    });
  });

  // Monthly Totals Row
  const totalRow = headerRow + 1 + weekBlocks.length;
  rows.push({
    rowNum: totalRow,
    height: 22,
    cells: [
      { col: 1, value: `TOTAL / PROMEDIO ${monthName.toUpperCase()}`, style: STYLE.SUBHEADER },
      { col: 2, value: summary.shiftsCaptured, style: STYLE.SUBHEADER, isNumber: true },
      {
        col: 3,
        value: summary.totalSafetyIncidents,
        style: summary.totalSafetyIncidents === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
        isNumber: true,
      },
      { col: 4, value: summary.totalPallet1Pieces, style: STYLE.SUBHEADER, isNumber: true },
      {
        col: 5,
        value: summary.hasPallet2Data ? summary.totalPallet2Pieces : '-',
        style: STYLE.SUBHEADER,
        isNumber: summary.hasPallet2Data,
      },
      {
        col: 6,
        value: summary.totalScrap,
        style: summary.totalScrap === 0 ? STYLE.DATA_PASS : STYLE.DATA_FAIL,
        isNumber: true,
      },
      {
        col: 7,
        value: formatSqdcpFpy(summary.weightedFpyPct),
        style:
          summary.weightedFpyPct === null
            ? STYLE.SUBHEADER
            : summary.weightedFpyPct >= SQDCP_FPY_TARGET_PCT
              ? STYLE.DATA_PASS
              : STYLE.DATA_FAIL,
      },
      { col: 8, value: formatSqdcpDowntime(summary.totalDowntimeMinutes), style: STYLE.SUBHEADER },
      { col: 9, value: `${summary.attendanceCount}/${summary.shiftsCaptured}`, style: STYLE.SUBHEADER },
    ],
  });

  return {
    name: 'Resumen Mensual',
    colWidths,
    merges,
    rows,
  };
}

export async function buildSqdcpWorkbookBlob(params: SqdcpExportParams): Promise<Blob> {
  const logLookup = buildSqdcpLogLookup(params.logs);
  const sheets: XlsxSheetSpec[] = [];

  if (params.periodMode === 'diario') {
    const days = [buildSingleDayColumn(params.selectedDate)];
    sheets.push(
      buildSqdcpMatrixSheet('SQDCP Diario', params.machine, getPeriodSubtitle(params), days, logLookup)
    );
  } else if (params.periodMode === 'semanal') {
    const days = getWeekDaysFromMonday(params.selectedWeekMonday);
    sheets.push(
      buildSqdcpMatrixSheet('SQDCP Semanal', params.machine, getPeriodSubtitle(params), days, logLookup)
    );
  } else {
    const weekBlocks = getMonthWeekBlocks(params.selectedYear, params.selectedMonth);
    const monthPrefix = `${params.selectedYear}-${String(params.selectedMonth).padStart(2, '0')}-`;
    const monthLogs = params.logs.filter(
      (l) => l.machineId === params.machine.id && l.workDate.startsWith(monthPrefix)
    );
    sheets.push(
      buildMonthlySummarySheet(
        params.machine,
        params.selectedYear,
        params.selectedMonth,
        monthLogs,
        weekBlocks,
        logLookup
      )
    );
    for (const wb of weekBlocks) {
      sheets.push(
        buildSqdcpMatrixSheet(
          `Semana ${wb.weekIndex}`,
          params.machine,
          wb.label,
          wb.days,
          logLookup
        )
      );
    }
  }

  const zip = new JSZip();

  const sheetContentTypes = sheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetContentTypes}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  const sheetsEntriesXml = sheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetsEntriesXml}</sheets>
</workbook>`
  );

  const sheetRelsXml = sheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRelsXml}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file('xl/styles.xml', buildStylesXml());

  sheets.forEach((spec, idx) => {
    zip.file(`xl/worksheets/sheet${idx + 1}.xml`, renderSheetXml(spec));
  });

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function exportSqdcpToExcel(params: SqdcpExportParams): Promise<void> {
  const blob = await buildSqdcpWorkbookBlob(params);
  triggerDownload(blob, buildExportFilename(params, 'xlsx'));
}

// =============================================================================
// LANDSCAPE PDF EXPORTER (OFFICIAL PRINTED SQDCP FLOOR SHEET)
// =============================================================================

function drawSqdcpPdfHeader(
  doc: jsPDF,
  machineName: string,
  periodSubtitle: string,
  exportedBy?: string
): void {
  const pageW = doc.internal.pageSize.getWidth();
  // Corporate Navy Banner (#0E2A47)
  doc.setFillColor(14, 42, 71);
  doc.rect(0, 0, pageW, 24, 'F');
  // Lime Green accent bar (#92C020)
  doc.setFillColor(146, 192, 32);
  doc.rect(0, 23.2, pageW, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('TABLERO DE GESTIÓN DIARIA — SQDCP', 10, 9.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(146, 192, 32);
  doc.text(`MÁQUINA: ${machineName.toUpperCase()}`, 10, 15.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(226, 232, 240);
  doc.text(periodSubtitle, 10, 20.8);

  const nowStr = new Date().toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  doc.setFontSize(7.5);
  doc.text('SCHIVO MANUFACTURING MEXICO SA DE CV', pageW - 10, 8.5, { align: 'right' });
  doc.text(`Emitido: ${nowStr}${exportedBy ? ` · ${exportedBy}` : ''}`, pageW - 10, 14, {
    align: 'right',
  });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(194, 214, 226);
  doc.text('FOR-SQDCP-01 · Rev. 01 · ISO 9001 / 13485', pageW - 10, 19.8, { align: 'right' });
}

function stampLandscapePageNumbers(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Schivo 360 · Tablero de Gestión Diaria SQDCP · Documento controlado',
      10,
      pageH - 5
    );
    doc.text(`Página ${i} de ${pageCount}`, pageW - 10, pageH - 5, { align: 'right' });
  }
}

function renderSqdcpMatrixPageToPdf(
  doc: jsPDF,
  machine: Asset,
  subtitle: string,
  days: SqdcpDayColumn[],
  logLookup: Map<string, SqdcpLog>,
  exportedBy?: string
): void {
  drawSqdcpPdfHeader(doc, machine.name, subtitle, exportedBy);

  const getLog = (day: SqdcpDayColumn, shift: 'Día' | 'Noche'): SqdcpLog | undefined =>
    logLookup.get(buildSqdcpSlotKey(machine.id, day.date, shift));

  const headRow1: CellDef[] = [
    { content: 'Categoría', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
    { content: 'Indicador', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
    { content: 'Meta', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
  ];
  const headRow2: CellDef[] = [];

  days.forEach((day) => {
    headRow1.push({
      content:
        days.length === 1
          ? `${day.dayName} (${day.shortDate})`
          : `${day.shortLetter}\n${day.shortDate}`,
      colSpan: 2,
      styles: { halign: 'center', valign: 'middle' },
    });
    headRow2.push(
      { content: 'Día', styles: { halign: 'center', fillColor: [30, 58, 95] } },
      { content: 'Noche', styles: { halign: 'center', fillColor: [30, 58, 95] } }
    );
  });

  // Track attendance cells for vector checkmark drawing in didDrawCell
  const attendanceMarks = new Map<number, 'yes' | 'no' | 'none'>();

  const buildShiftCells = (
    formatter: (log: SqdcpLog | undefined, muted: boolean, colIdx: number) => CellDef
  ): CellDef[] => {
    const out: CellDef[] = [];
    days.forEach((day, idx) => {
      const muted = !day.inSelectedMonth;
      const colDia = 3 + idx * 2;
      const colNoche = colDia + 1;
      out.push(formatter(getLog(day, 'Día'), muted, colDia));
      out.push(formatter(getLog(day, 'Noche'), muted, colNoche));
    });
    return out;
  };

  const body: RowInput[] = [
    // Row 0: No Emp
    [
      {
        content: 'No Emp',
        colSpan: 3,
        styles: {
          fillColor: [226, 232, 240],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          halign: 'right',
        },
      },
      ...buildShiftCells((log, muted) => ({
        content: log ? log.employeeNumber : '-',
        styles: {
          fillColor: muted ? [248, 250, 252] : [241, 245, 249],
          textColor: muted ? [148, 163, 184] : [15, 23, 42],
          fontStyle: 'bold',
          halign: 'center',
        },
      })),
    ],
    // Row 1: S - Safety
    [
      {
        content: 'S - Safety',
        styles: { fillColor: [220, 252, 231], textColor: [22, 101, 52], fontStyle: 'bold' },
      },
      { content: 'Zero Incidentes registrables', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '0', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => {
        if (!log) {
          return {
            content: '-',
            styles: { textColor: muted ? [148, 163, 184] : [100, 116, 139] },
          };
        }
        const pass = log.safetyIncidents <= SQDCP_SAFETY_TARGET;
        return {
          content: String(log.safetyIncidents),
          styles: {
            fillColor: muted ? [248, 250, 252] : pass ? [209, 250, 229] : [254, 226, 226],
            textColor: muted ? [148, 163, 184] : pass ? [6, 95, 70] : [153, 27, 27],
            fontStyle: 'bold',
          },
        };
      }),
    ],
    // Row 2: Q - Quality
    [
      {
        content: 'Q - Quality',
        styles: { fillColor: [219, 234, 254], textColor: [30, 64, 175], fontStyle: 'bold' },
      },
      { content: 'Calidad en proceso FPY', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '98%', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => {
        if (!log || log.fpyQualityPct === null) {
          return {
            content: '-',
            styles: { textColor: muted ? [148, 163, 184] : [100, 116, 139] },
          };
        }
        const pass = log.fpyQualityPct >= SQDCP_FPY_TARGET_PCT;
        return {
          content: formatSqdcpFpy(log.fpyQualityPct),
          styles: {
            fillColor: muted ? [248, 250, 252] : pass ? [209, 250, 229] : [254, 226, 226],
            textColor: muted ? [148, 163, 184] : pass ? [6, 95, 70] : [153, 27, 27],
            fontStyle: 'bold',
          },
        };
      }),
    ],
    // Row 3: D - Delivery (Pallet 1)
    [
      {
        content: 'D - Delivery',
        rowSpan: 2,
        styles: {
          fillColor: [254, 243, 199],
          textColor: [146, 64, 14],
          fontStyle: 'bold',
          valign: 'middle',
        },
      },
      { content: 'Pallet 1', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '-', styles: { fillColor: [241, 245, 249] } },
      ...buildShiftCells((log, muted) => ({
        content: log ? String(log.pallet1Pieces) : '-',
        styles: { textColor: muted ? [148, 163, 184] : [15, 23, 42] },
      })),
    ],
    // Row 4: D - Delivery (Pallet 2)
    [
      { content: 'Pallet 2', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '-', styles: { fillColor: [241, 245, 249] } },
      ...buildShiftCells((log, muted) => ({
        content: log && log.pallet2Pieces !== null ? String(log.pallet2Pieces) : '-',
        styles: { textColor: muted ? [148, 163, 184] : [15, 23, 42] },
      })),
    ],
    // Row 5: C - Cost (SCRAP P1)
    [
      {
        content: 'C - Cost',
        rowSpan: 4,
        styles: {
          fillColor: [255, 228, 230],
          textColor: [159, 18, 57],
          fontStyle: 'bold',
          valign: 'middle',
        },
      },
      { content: 'SCRAP Pallet 1', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '0', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => {
        if (!log) return { content: '-', styles: { textColor: muted ? [148, 163, 184] : [100, 116, 139] } };
        const hasScrap = log.pallet1Scrap > 0;
        return {
          content: String(log.pallet1Scrap),
          styles: {
            fillColor: muted ? [248, 250, 252] : hasScrap ? [254, 226, 226] : [255, 255, 255],
            textColor: muted ? [148, 163, 184] : hasScrap ? [153, 27, 27] : [15, 23, 42],
            fontStyle: hasScrap ? 'bold' : 'normal',
          },
        };
      }),
    ],
    // Row 6: C - Cost (SCRAP P2)
    [
      { content: 'SCRAP Pallet 2', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '0', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => {
        if (!log || log.pallet2Scrap === null) {
          return { content: '-', styles: { textColor: muted ? [148, 163, 184] : [100, 116, 139] } };
        }
        const hasScrap = log.pallet2Scrap > 0;
        return {
          content: String(log.pallet2Scrap),
          styles: {
            fillColor: muted ? [248, 250, 252] : hasScrap ? [254, 226, 226] : [255, 255, 255],
            textColor: muted ? [148, 163, 184] : hasScrap ? [153, 27, 27] : [15, 23, 42],
            fontStyle: hasScrap ? 'bold' : 'normal',
          },
        };
      }),
    ],
    // Row 7: C - Cost (Tiempo Muerto P1)
    [
      { content: 'Tiempo Muerto Pallet 1', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '0', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => ({
        content: log ? formatSqdcpDowntime(log.pallet1DowntimeMinutes) : '-',
        styles: { textColor: muted ? [148, 163, 184] : [15, 23, 42] },
      })),
    ],
    // Row 8: C - Cost (Tiempo Muerto P2)
    [
      { content: 'Tiempo Muerto Pallet 2', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: '0', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted) => ({
        content:
          log && log.pallet2DowntimeMinutes !== null
            ? formatSqdcpDowntime(log.pallet2DowntimeMinutes)
            : '-',
        styles: { textColor: muted ? [148, 163, 184] : [15, 23, 42] },
      })),
    ],
    // Row 9: P - People (Asistencia)
    [
      {
        content: 'P - People',
        styles: { fillColor: [237, 233, 254], textColor: [91, 33, 182], fontStyle: 'bold' },
      },
      { content: 'Asistencia', styles: { fontStyle: 'bold', halign: 'left' } },
      { content: 'OK', styles: { fillColor: [241, 245, 249], fontStyle: 'bold' } },
      ...buildShiftCells((log, muted, colIdx) => {
        if (!log) {
          attendanceMarks.set(colIdx, 'none');
          return { content: '-', styles: { textColor: muted ? [148, 163, 184] : [100, 116, 139] } };
        }
        attendanceMarks.set(colIdx, log.attendance ? 'yes' : 'no');
        return {
          content: '',
          styles: {
            fillColor: muted ? [248, 250, 252] : log.attendance ? [209, 250, 229] : [254, 226, 226],
          },
        };
      }),
    ],
  ];

  autoTable(doc, {
    startY: 28,
    margin: { left: 10, right: 10 },
    head: [headRow1, headRow2],
    body,
    theme: 'grid',
    styles: {
      fontSize: days.length === 1 ? 8.5 : 7,
      cellPadding: days.length === 1 ? 2.5 : 1.6,
      halign: 'center',
      valign: 'middle',
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [14, 42, 71],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: days.length === 1 ? 8.5 : 7,
    },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 38 },
      2: { cellWidth: 11 },
    },
    didDrawCell: (data) => {
      // Draw crisp vector checkmark / X on Row 9 (P - People)
      if (data.section === 'body' && data.row.index === 9 && data.column.index >= 3) {
        const mark = attendanceMarks.get(data.column.index);
        const cx = data.cell.x + data.cell.width / 2;
        const cy = data.cell.y + data.cell.height / 2;
        if (mark === 'yes') {
          doc.setDrawColor(6, 95, 70);
          doc.setLineWidth(0.55);
          doc.line(cx - 1.8, cy, cx - 0.5, cy + 1.4);
          doc.line(cx - 0.5, cy + 1.4, cx + 2.0, cy - 1.5);
        } else if (mark === 'no') {
          doc.setDrawColor(153, 27, 27);
          doc.setLineWidth(0.55);
          doc.line(cx - 1.5, cy - 1.5, cx + 1.5, cy + 1.5);
          doc.line(cx + 1.5, cy - 1.5, cx - 1.5, cy + 1.5);
        }
      }
    },
  });

  // Notes / Actions Section below the main SQDCP matrix
  const matrixEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 112;
  let notesStartY = matrixEndY + 5;
  if (notesStartY > 175) {
    doc.addPage();
    drawSqdcpPdfHeader(doc, machine.name, `${subtitle} (Notas / Acciones)`, exportedBy);
    notesStartY = 28;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(14, 42, 71);
  doc.text('NOTAS / ACCIONES DEL TURNO', 10, notesStartY);

  const notesBody = days.map((day) => {
    const logD = getLog(day, 'Día');
    const logN = getLog(day, 'Noche');
    const txtD = logD?.notesActions
      ? `${logD.employeeNumber}: ${logD.notesActions}`
      : '—';
    const txtN = logN?.notesActions
      ? `${logN.employeeNumber}: ${logN.notesActions}`
      : '—';
    return [`${day.dayName} (${day.shortDate})`, txtD, txtN];
  });

  autoTable(doc, {
    startY: notesStartY + 2,
    margin: { left: 10, right: 10, bottom: 12 },
    head: [['Día / Fecha', 'Turno Día — Notas / Acciones', 'Turno Noche — Notas / Acciones']],
    body: notesBody,
    theme: 'grid',
    styles: {
      fontSize: 7.2,
      cellPadding: 1.8,
      valign: 'top',
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [14, 42, 71],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { cellWidth: 121.5 },
      2: { cellWidth: 121.5 },
    },
  });
}

export function exportSqdcpToPdf(params: SqdcpExportParams): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logLookup = buildSqdcpLogLookup(params.logs);

  if (params.periodMode === 'diario') {
    const days = [buildSingleDayColumn(params.selectedDate)];
    renderSqdcpMatrixPageToPdf(
      doc,
      params.machine,
      getPeriodSubtitle(params),
      days,
      logLookup,
      params.exportedBy
    );
  } else if (params.periodMode === 'semanal') {
    const days = getWeekDaysFromMonday(params.selectedWeekMonday);
    renderSqdcpMatrixPageToPdf(
      doc,
      params.machine,
      getPeriodSubtitle(params),
      days,
      logLookup,
      params.exportedBy
    );
  } else {
    // Mensual: Page 1 = Resumen Mensual, followed by one Landscape page per week
    const monthName = SPANISH_MONTH_NAMES[Math.max(0, Math.min(11, params.selectedMonth - 1))];
    const weekBlocks = getMonthWeekBlocks(params.selectedYear, params.selectedMonth);
    const monthPrefix = `${params.selectedYear}-${String(params.selectedMonth).padStart(2, '0')}-`;
    const monthLogs = params.logs.filter(
      (l) => l.machineId === params.machine.id && l.workDate.startsWith(monthPrefix)
    );
    const summary = computeSqdcpPeriodSummary(monthLogs);

    drawSqdcpPdfHeader(
      doc,
      params.machine.name,
      `Resumen Mensual · ${monthName} ${params.selectedYear}`,
      params.exportedBy
    );

    // KPI Summary Bar
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(10, 28, 277, 16, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(14, 42, 71);
    doc.text(
      `Turnos: ${summary.shiftsCaptured}   |   S (Incidentes): ${summary.totalSafetyIncidents}   |   Q (FPY Mensual): ${formatSqdcpFpy(summary.weightedFpyPct)}   |   D (Piezas): ${summary.totalPieces}   |   C (SCRAP): ${summary.totalScrap}   |   TM Total: ${formatSqdcpDowntime(summary.totalDowntimeMinutes)}   |   P (Asist.): ${summary.attendanceCount}/${summary.shiftsCaptured}`,
      14,
      37.5
    );

    const weekRows = weekBlocks.map((wb) => {
      const wLogs: SqdcpLog[] = [];
      for (const day of wb.days) {
        if (!day.inSelectedMonth) continue;
        const dLog = logLookup.get(buildSqdcpSlotKey(params.machine.id, day.date, 'Día'));
        const nLog = logLookup.get(buildSqdcpSlotKey(params.machine.id, day.date, 'Noche'));
        if (dLog) wLogs.push(dLog);
        if (nLog) wLogs.push(nLog);
      }
      const ws = computeSqdcpPeriodSummary(wLogs);
      return [
        wb.label,
        String(ws.shiftsCaptured),
        String(ws.totalSafetyIncidents),
        String(ws.totalPallet1Pieces),
        ws.hasPallet2Data ? String(ws.totalPallet2Pieces) : '-',
        String(ws.totalScrap),
        formatSqdcpFpy(ws.weightedFpyPct),
        formatSqdcpDowntime(ws.totalDowntimeMinutes),
        `${ws.attendanceCount}/${ws.shiftsCaptured}`,
      ];
    });

    weekRows.push([
      `TOTAL / PROMEDIO ${monthName.toUpperCase()}`,
      String(summary.shiftsCaptured),
      String(summary.totalSafetyIncidents),
      String(summary.totalPallet1Pieces),
      summary.hasPallet2Data ? String(summary.totalPallet2Pieces) : '-',
      String(summary.totalScrap),
      formatSqdcpFpy(summary.weightedFpyPct),
      formatSqdcpDowntime(summary.totalDowntimeMinutes),
      `${summary.attendanceCount}/${summary.shiftsCaptured}`,
    ]);

    autoTable(doc, {
      startY: 48,
      margin: { left: 10, right: 10 },
      head: [
        [
          'Semana',
          'Turnos',
          'S — Incidentes',
          'D — Pallet 1',
          'D — Pallet 2',
          'C — SCRAP',
          'Q — FPY',
          'C — Tiempo Muerto',
          'P — Asistencia',
        ],
      ],
      body: weekRows,
      theme: 'grid',
      styles: { fontSize: 8.5, halign: 'center', cellPadding: 2.5 },
      headStyles: { fillColor: [14, 42, 71], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 0: { halign: 'left', fontStyle: 'bold', cellWidth: 62 } },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === weekRows.length - 1) {
          data.cell.styles.fillColor = [226, 232, 240];
          data.cell.styles.fontStyle = 'bold';
        }
        if (data.section === 'body' && data.column.index === 6) {
          const val = String(data.cell.raw);
          if (val.endsWith('%')) {
            const num = parseFloat(val);
            if (Number.isFinite(num)) {
              data.cell.styles.fillColor = num >= SQDCP_FPY_TARGET_PCT ? [209, 250, 229] : [254, 226, 226];
              data.cell.styles.textColor = num >= SQDCP_FPY_TARGET_PCT ? [6, 95, 70] : [153, 27, 27];
              data.cell.styles.fontStyle = 'bold';
            }
          }
        }
      },
    });

    for (const wb of weekBlocks) {
      doc.addPage();
      renderSqdcpMatrixPageToPdf(
        doc,
        params.machine,
        `${monthName} ${params.selectedYear} · ${wb.label}`,
        wb.days,
        logLookup,
        params.exportedBy
      );
    }
  }

  stampLandscapePageNumbers(doc);
  doc.save(buildExportFilename(params, 'pdf'));
}

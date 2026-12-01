import type {
  Asset,
  AuditTemplate,
  Finding,
  WeeklyCompliancePoint,
  AuditRun,
  TpmTemplate,
} from '../types';
import { tpmTemplateToAuditTemplate } from '../types/database';

export const CURRENT_OPERATOR = {
  name: 'Admin',
  badge: '3100',
  role: 'Admin',
  shift: 'Turno Día (7:00 AM - 7:00 PM)',
  plant: 'Schivo Manufacturing Mexico SA de CV',
};

function makeReferenceDiagramDataUrl(opts: {
  badge: string;
  title: string;
  subtitle: string;
  callout: string;
  accent: string;
  gaugePercent?: number;
}): string {
  const gaugeW = Math.round(((opts.gaugePercent ?? 78) / 100) * 260);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#091626"/>
        <stop offset="100%" stop-color="#132C4A"/>
      </linearGradient>
    </defs>
    <rect width="800" height="500" fill="url(#bg)"/>
    <rect x="28" y="28" width="744" height="444" rx="18" fill="#0F1F35" stroke="#284B73" stroke-width="2"/>
    <rect x="52" y="52" width="230" height="34" rx="8" fill="${opts.accent}"/>
    <text x="167" y="74" fill="#091626" font-family="sans-serif" font-size="14" font-weight="800" text-anchor="middle">${opts.badge}</text>
    <text x="748" y="74" fill="#94A3B8" font-family="monospace" font-size="13" text-anchor="end">SCHIVO 360 · GUÍA VISUAL TPM</text>

    <!-- Visual Inspection Frame -->
    <rect x="52" y="110" width="696" height="215" rx="14" fill="#0B1626" stroke="#1E3A5F" stroke-width="2"/>
    <circle cx="170" cy="218" r="64" fill="none" stroke="${opts.accent}" stroke-width="4" stroke-dasharray="10 6"/>
    <circle cx="170" cy="218" r="44" fill="${opts.accent}" fill-opacity="0.14" stroke="${opts.accent}" stroke-width="2.5"/>
    <text x="170" y="213" fill="#FFFFFF" font-family="monospace" font-size="22" font-weight="800" text-anchor="middle">OK</text>
    <text x="170" y="236" fill="${opts.accent}" font-family="sans-serif" font-size="11" font-weight="700" text-anchor="middle">ZONA ÓPTIMA</text>

    <!-- Reference Spec Panel -->
    <text x="275" y="162" fill="#E2E8F0" font-family="sans-serif" font-size="22" font-weight="700">${opts.title}</text>
    <text x="275" y="192" fill="#94A3B8" font-family="sans-serif" font-size="15">${opts.subtitle}</text>

    <!-- Indicator Bar -->
    <rect x="275" y="218" width="430" height="22" rx="11" fill="#172A45"/>
    <rect x="275" y="218" width="${gaugeW}" height="22" rx="11" fill="${opts.accent}"/>
    <line x1="420" y1="210" x2="420" y2="248" stroke="#F59E0B" stroke-width="2.5"/>
    <line x1="650" y1="210" x2="650" y2="248" stroke="#10B981" stroke-width="2.5"/>
    <text x="420" y="268" fill="#F59E0B" font-family="monospace" font-size="12" text-anchor="middle">MÍN</text>
    <text x="650" y="268" fill="#10B981" font-family="monospace" font-size="12" text-anchor="middle">MÁX</text>

    <!-- Callout Footer -->
    <rect x="52" y="348" width="696" height="96" rx="12" fill="#132742" stroke="#24466E" stroke-width="1.5"/>
    <text x="76" y="380" fill="${opts.accent}" font-family="monospace" font-size="12" font-weight="700">QUÉ VERIFICAR EN ESTACIÓN:</text>
    <text x="76" y="410" fill="#F8FAFC" font-family="sans-serif" font-size="16" font-weight="600">${opts.callout}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// Plantilla de ejemplo precargada para Maquinado (lista para asignar en lote y probar flujo completo)
export const INITIAL_TPM_TEMPLATES: TpmTemplate[] = [
  {
    id: 'tpl-grob-350-maquinado',
    name: 'Plantilla Grob 350',
    description:
      'Inspección TPM autónoma estándar para centros de maquinado 5 ejes GROB G350 (Maquinado).',
    department: 'Maquinado',
    category: 'TPM',
    estimatedMinutes: 6,
    frequency: 'Cada Turno',
    applicableAreas: ['GROB 350'],
    documentCode: 'FOR-TPM-01',
    version: 1,
    updatedReason: 'Emisión inicial estándar para centros GROB 350.',
    isActive: true,
    createdBy: 'Admin (#3100)',
    createdAt: '2026-01-01T07:00:00.000Z',
    updatedAt: '2026-01-01T07:00:00.000Z',
    items: [
      {
        id: 'tpl-grob-350-item-1',
        templateId: 'tpl-grob-350-maquinado',
        orderIndex: 1,
        title: 'Verificar nivel de aceite hidráulico',
        description:
          'Revisar la mirilla lateral del tanque hidráulico trasero; el nivel debe encontrarse entre las marcas MÍN y MÁX con aceite limpio sin espuma.',
        question: '¿El nivel de aceite hidráulico está dentro del rango verde en la mirilla?',
        categoryTag: 'TPM',
        criticalSafety: false,
        referenceImageUrl: makeReferenceDiagramDataUrl({
          badge: 'PUNTO 01 · HIDRÁULICO',
          title: 'Mirilla de Aceite Hidráulico (GROB 350)',
          subtitle: 'Panel trasero izquierdo · Unidad hidráulica principal',
          callout: 'Nivel visible entre marcas MÍN y MÁX · Sin fugas ni emulsión.',
          accent: '#92C020',
          gaugePercent: 78,
        }),
      },
      {
        id: 'tpl-grob-350-item-2',
        templateId: 'tpl-grob-350-maquinado',
        orderIndex: 2,
        title: 'Verificar nivel y temperatura de aceite del spindle',
        description:
          'Confirmar que el chiller del husillo opere sin alarmas (20–24 °C) y que el depósito de lubricación esté arriba del 70%.',
        question: '¿El chiller y lubricación del husillo (spindle) operan dentro de especificación?',
        categoryTag: 'TPM',
        criticalSafety: false,
        referenceImageUrl: makeReferenceDiagramDataUrl({
          badge: 'PUNTO 02 · SPINDLE',
          title: 'Chiller y Lubricación de Husillo',
          subtitle: 'Gabinete lateral derecho · Display digital y depósito',
          callout: 'Temperatura 20–24 °C sin código de alarma y nivel sobre marca MÍN.',
          accent: '#38BDF8',
          gaugePercent: 82,
        }),
      },
      {
        id: 'tpl-grob-350-item-3',
        templateId: 'tpl-grob-350-maquinado',
        orderIndex: 3,
        title: 'Revisar papel filtro y transportador de rebaba',
        description:
          'Validar que el rollo de papel filtro de coolant tenga material suficiente, sin rasgaduras y que el carrito de rebaba esté por debajo del 80% de llenado.',
        question: '¿El papel filtro de coolant y el carrito de rebaba están en condición operativa?',
        categoryTag: 'TPM',
        criticalSafety: false,
        referenceImageUrl: makeReferenceDiagramDataUrl({
          badge: 'PUNTO 03 · REBABA / COOLANT',
          title: 'Filtro de Papel y Carrito de Rebaba',
          subtitle: 'Banda extractora lateral · Tanque de refrigerante',
          callout: 'Rollo de papel con reserva suficiente y carrito sin desbordamiento.',
          accent: '#F59E0B',
          gaugePercent: 68,
        }),
      },
      {
        id: 'tpl-grob-350-item-4',
        templateId: 'tpl-grob-350-maquinado',
        orderIndex: 4,
        title: 'Verificar guardas, interbloqueos y paro de emergencia',
        description:
          'Comprobar que las puertas de cabina cierren correctamente, el seguro de puerta active y el botón de paro de emergencia esté libre de obstrucciones.',
        question: '¿Las guardas de seguridad y el paro de emergencia están íntegros y funcionales?',
        categoryTag: 'Seguridad',
        criticalSafety: true,
        referenceImageUrl: makeReferenceDiagramDataUrl({
          badge: 'PUNTO 04 · SEGURIDAD',
          title: 'Paro de Emergencia e Interbloqueos',
          subtitle: 'Consola HMI frontal y marco de puerta principal',
          callout: 'Botón E-Stop sin daños, cristales íntegros y seguro de puerta operativo.',
          accent: '#F43F5E',
          gaugePercent: 95,
        }),
      },
      {
        id: 'tpl-grob-350-item-5',
        templateId: 'tpl-grob-350-maquinado',
        orderIndex: 5,
        title: 'Limpieza 5S de cabina, tapete y estación de trabajo',
        description:
          'Retirar exceso de viruta acumulada alrededor del equipo, verificar piso seco libre de aceite y herramientas ordenadas en su tablero.',
        question: '¿La estación cumple con orden y limpieza 5S libre de riesgos de resbalón?',
        categoryTag: '5S',
        criticalSafety: false,
      },
    ],
  },
];

// Base limpia de máquinas/auditorías; plantillas incluye la plantilla de ejemplo para Maquinado.
export const INITIAL_ASSETS: Asset[] = [];

export const AUDIT_TEMPLATES: AuditTemplate[] = INITIAL_TPM_TEMPLATES.map(tpmTemplateToAuditTemplate);

export const INITIAL_FINDINGS: Finding[] = [];

export const INITIAL_AUDIT_RUNS: AuditRun[] = [];

export const WEEKLY_COMPLIANCE_DATA: WeeklyCompliancePoint[] = [];

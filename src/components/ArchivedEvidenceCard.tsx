import React from 'react';
import { Archive } from 'lucide-react';

interface ArchivedEvidenceCardProps {
  archiveReference?: string;
  compact?: boolean;
}

/**
 * Clean corporate card shown in place of archived photos (`evidence_archived = true`)
 * so historical audits, tickets, and machine dossiers never render broken image icons.
 */
export const ArchivedEvidenceCard: React.FC<ArchivedEvidenceCardProps> = ({
  archiveReference,
  compact = false,
}) => {
  const refLabel = archiveReference?.trim() || 'Archivo histórico oficial de Gerencia';

  if (compact) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
        <Archive className="h-3.5 w-3.5 shrink-0 text-[#2E75B6] dark:text-sky-400" />
        <span>
          Evidencia fotográfica resguardada en archivo oficial:{' '}
          <strong className="font-semibold text-slate-900 dark:text-white">{refLabel}</strong>
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-3 text-xs text-slate-700 dark:border-slate-700/90 dark:bg-slate-900/70 dark:text-slate-300">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0E2A47]/10 text-[#0E2A47] dark:bg-[#2E75B6]/20 dark:text-sky-300">
        <Archive className="h-4 w-4" />
      </div>
      <div className="min-w-0 space-y-0.5">
        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0E2A47] dark:text-sky-400">
          Evidencia Archivada · Retención ISO / 21 CFR Part 11
        </p>
        <p className="leading-relaxed">
          Evidencia fotográfica resguardada en archivo oficial:{' '}
          <strong className="font-bold text-slate-900 dark:text-white break-words">
            {refLabel}
          </strong>
        </p>
      </div>
    </div>
  );
};

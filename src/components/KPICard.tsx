import React from 'react';
import type { LucideIcon } from 'lucide-react';

export type KPIAccent = 'emerald' | 'red' | 'amber' | 'cyan';

interface KPICardProps {
  title: string;
  value: string;
  subtitle: string;
  icon: LucideIcon;
  accent: KPIAccent;
  badge?: string;
}

const ACCENT_STYLES: Record<
  KPIAccent,
  {
    dot: string;
    iconText: string;
    badge: string;
  }
> = {
  emerald: {
    dot: 'bg-emerald-500',
    iconText: 'text-emerald-600 dark:text-emerald-400',
    badge: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/20',
  },
  red: {
    dot: 'bg-rose-500',
    iconText: 'text-rose-600 dark:text-rose-400',
    badge: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border-rose-200/80 dark:border-rose-500/20',
  },
  amber: {
    dot: 'bg-amber-500',
    iconText: 'text-amber-600 dark:text-amber-400',
    badge: 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/20',
  },
  cyan: {
    dot: 'bg-slate-400 dark:bg-slate-500',
    iconText: 'text-slate-600 dark:text-slate-300',
    badge: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700',
  },
};

export const KPICard: React.FC<KPICardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  accent,
  badge,
}) => {
  const styles = ACCENT_STYLES[accent];

  return (
    <div className="bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between gap-3.5 transition-colors">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[13px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
          {title}
        </span>
        <div className={`w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-center shrink-0 ${styles.iconText}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>

      <div>
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="text-2xl sm:text-[28px] font-mono font-bold tracking-tight tabular-nums text-slate-900 dark:text-white leading-none">
            {value}
          </span>
          {badge && (
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${styles.badge}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${styles.dot}`} />
              {badge}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">{subtitle}</p>
      </div>
    </div>
  );
};

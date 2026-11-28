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
    topBar: string;
    iconBg: string;
    iconText: string;
    badgeBg: string;
  }
> = {
  emerald: {
    topBar: 'bg-[#92C020]',
    iconBg: 'bg-[#74B85B]/15 border-[#74B85B]/30',
    iconText: 'text-[#3f7c2a] dark:text-[#74B85B]',
    badgeBg: 'bg-[#74B85B]/15 text-[#336b20] dark:text-[#98db7f] border-[#74B85B]/35',
  },
  red: {
    topBar: 'bg-[#E05252]',
    iconBg: 'bg-[#E05252]/15 border-[#E05252]/30',
    iconText: 'text-[#c93636] dark:text-[#f07575]',
    badgeBg: 'bg-[#E05252]/15 text-[#b52b2b] dark:text-[#fca5a5] border-[#E05252]/35',
  },
  amber: {
    topBar: 'bg-[#F59E0B]',
    iconBg: 'bg-[#F59E0B]/15 border-[#F59E0B]/35',
    iconText: 'text-[#b45309] dark:text-[#fbbf24]',
    badgeBg: 'bg-[#F59E0B]/15 text-[#92400e] dark:text-[#fcd34d] border-[#F59E0B]/35',
  },
  cyan: {
    topBar: 'bg-[#2E75B6]',
    iconBg: 'bg-[#2E75B6]/15 border-[#2E75B6]/30',
    iconText: 'text-[#2E75B6] dark:text-[#60a5fa]',
    badgeBg: 'bg-[#C2D6E2]/70 text-[#0E2A47] dark:bg-[#2E75B6]/20 dark:text-[#93c5fd] border-[#2E75B6]/30',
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
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden flex flex-col justify-between transition-colors">
      <div className={`h-1.5 w-full ${styles.topBar}`} />
      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
        <div className="flex items-start justify-between gap-2">
          <span className="text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400 leading-snug">
            {title}
          </span>
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${styles.iconBg} ${styles.iconText}`}
          >
            <Icon className="w-5 h-5" />
          </div>
        </div>

        <div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl sm:text-3xl font-black tracking-tight text-[#0E2A47] dark:text-white">
              {value}
            </span>
            {badge && (
              <span
                className={`text-xs font-extrabold px-2 py-0.5 rounded-md border ${styles.badgeBg}`}
              >
                {badge}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>
        </div>
      </div>
    </div>
  );
};

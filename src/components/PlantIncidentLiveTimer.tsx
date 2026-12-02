import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationHuman(totalSeconds?: number): string {
  if (totalSeconds === undefined || totalSeconds === null || Number.isNaN(totalSeconds)) {
    return '0 min';
  }
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins} min ${secs > 0 ? `${secs}s` : ''}`.trim();
  }
  return `${secs}s`;
}

export function getElapsedMsSince(startIso?: string | null, nowMs: number = Date.now()): number {
  if (!startIso) return 0;
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return 0;
  return Math.max(0, nowMs - startMs);
}

export function getIncidentElapsedSeconds(
  createdAtIso?: string | null,
  nowMs: number = Date.now()
): number {
  return Math.floor(getElapsedMsSince(createdAtIso, nowMs) / 1000);
}

interface PlantIncidentLiveTimerProps {
  createdAtIso: string;
  compact?: boolean;
  highlight?: boolean;
  variant?: 'default' | 'highlight' | 'on-danger' | 'compact';
}

export const PlantIncidentLiveTimer: React.FC<PlantIncidentLiveTimerProps> = ({
  createdAtIso,
  compact = false,
  highlight = false,
  variant,
}) => {
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    getIncidentElapsedSeconds(createdAtIso)
  );

  useEffect(() => {
    setElapsedSeconds(getIncidentElapsedSeconds(createdAtIso));
    const timer = window.setInterval(() => {
      setElapsedSeconds(getIncidentElapsedSeconds(createdAtIso));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [createdAtIso]);

  const resolvedVariant =
    variant ?? (highlight ? 'highlight' : compact ? 'compact' : 'default');

  const styleClass =
    resolvedVariant === 'on-danger'
      ? 'px-3 py-1.5 rounded-xl bg-[#0E2A47] text-[#92C020] border border-white/25 text-xs sm:text-sm shadow-sm'
      : resolvedVariant === 'highlight'
        ? 'px-2.5 py-1 rounded-lg bg-[#E05252] text-white text-xs sm:text-sm shadow-xs'
        : resolvedVariant === 'compact'
          ? 'text-xs text-white'
          : 'px-2.5 py-1 rounded-lg bg-[#0E2A47] dark:bg-slate-800 text-[#92C020] text-xs';

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono font-black tabular-nums ${styleClass}`}
    >
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span>{formatElapsedClock(elapsedSeconds)}</span>
    </span>
  );
};

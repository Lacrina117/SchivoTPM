import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import {
  getAssetActiveFaultText,
  isAssetStopped,
  type SupervisionDepartmentFilter,
} from '../types/database';

type CalendarView = 'Mes' | 'Semana' | 'Dia';

interface ScheduledEvent {
  id: string;
  dayOffset: number; // relative to anchor today
  timeLabel: string;
  title: string;
  assetId: string;
  templateId: string;
  color: 'blue' | 'lime' | 'amber' | 'rose';
  isStopped?: boolean;
}

const WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

interface ScheduleCalendarProps {
  departmentFilter?: SupervisionDepartmentFilter;
}

export const ScheduleCalendar: React.FC<ScheduleCalendarProps> = ({
  departmentFilter = 'Toda la Planta',
}) => {
  const navigate = useNavigate();
  const { assets: allAssets, templates, findings } = useGemba();
  const assets = useMemo(
    () =>
      departmentFilter === 'Toda la Planta'
        ? allAssets
        : allAssets.filter((a) => (a.department ?? 'Maquinado') === departmentFilter),
    [allAssets, departmentFilter]
  );
  const [view, setView] = useState<CalendarView>('Mes');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());

  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const events: ScheduledEvent[] = useMemo(() => {
    if (assets.length === 0 || templates.length === 0) return [];
    const generalTemplates = templates.filter((t) => !t.id.startsWith('machine-tpl-'));

    return assets
      .slice(0, 6)
      .map((asset, idx) => {
        if (isAssetStopped(asset)) {
          const openForAsset = findings.filter(
            (f) =>
              f.assetId === asset.id &&
              f.status !== 'Resuelto' &&
              (f.status as string) !== 'Cerrado'
          );
          const faultText = getAssetActiveFaultText(asset, openForAsset);
          return {
            id: `ev-${asset.id}`,
            dayOffset: 0,
            timeLabel: 'PARO',
            title: `${asset.name} — Detenida por falla: ${faultText}`,
            assetId: asset.id,
            templateId: '',
            color: 'rose' as ScheduledEvent['color'],
            isStopped: true,
          };
        }
        const tpl =
          templates.find((t) => t.id === asset.defaultTemplateId) ??
          generalTemplates.find((t) => t.applicableAreas.includes(asset.area)) ??
          generalTemplates[0];
        if (!tpl) return null;
        return {
          id: `ev-${asset.id}`,
          dayOffset: idx % 3 === 0 ? 0 : idx % 3 === 1 ? 1 : 2,
          timeLabel: `${String(7 + idx).padStart(2, '0')}:00`,
          title: `${tpl.category} · ${asset.name}`,
          assetId: asset.id,
          templateId: tpl.id,
          color: (tpl.category === '5S'
            ? 'lime'
            : tpl.category === 'Seguridad'
              ? 'amber'
              : 'blue') as ScheduledEvent['color'],
        };
      })
      .filter((ev): ev is ScheduledEvent => ev !== null);
  }, [assets, templates, findings]);

  const eventsByDateKey = useMemo(() => {
    const map: Record<string, ScheduledEvent[]> = {};
    events.forEach((ev) => {
      const d = new Date(today);
      d.setDate(today.getDate() + ev.dayOffset);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!map[key]) map[key] = [];
      map[key].push(ev);
    });
    return map;
  }, [events, today]);

  const shiftAnchor = (delta: number) => {
    const next = new Date(anchorDate);
    if (view === 'Mes') {
      next.setDate(1);
      next.setMonth(next.getMonth() + delta);
    } else if (view === 'Semana') {
      next.setDate(next.getDate() + delta * 7);
    } else {
      next.setDate(next.getDate() + delta);
    }
    setAnchorDate(next);
  };

  const monthDays = useMemo(() => {
    const year = anchorDate.getFullYear();
    const month = anchorDate.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = firstOfMonth.getDay();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    const gridStart = new Date(year, month, 1 - startOffset);
    return Array.from({ length: totalCells }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return d;
    });
  }, [anchorDate]);

  const weekDays = useMemo(() => {
    const start = new Date(anchorDate);
    start.setDate(anchorDate.getDate() - anchorDate.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [anchorDate]);

  const headerTitle = useMemo(() => {
    if (view === 'Dia') {
      return anchorDate.toLocaleDateString('es-MX', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
    return anchorDate.toLocaleDateString('es-MX', {
      month: 'long',
      year: 'numeric',
    });
  }, [anchorDate, view]);

  const getKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const isSameDay = (a: Date, b: Date) => getKey(a) === getKey(b);

  const barStyle = (color: ScheduledEvent['color']) => {
    if (color === 'rose') return 'bg-rose-600 text-white hover:bg-rose-700';
    if (color === 'lime') return 'bg-[#92C020] text-[#0E2A47] hover:brightness-95';
    if (color === 'amber') return 'bg-[#F59E0B] text-[#0E2A47] hover:brightness-95';
    return 'bg-[#2E75B6] text-white hover:bg-[#245f96]';
  };

  const handleEventClick = (ev: ScheduledEvent) => {
    if (ev.isStopped) {
      navigate('/tickets');
    } else {
      navigate(`/audit/${ev.assetId}/${ev.templateId}`);
    }
  };

  return (
    <section className="hidden md:block rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        {/* Calendar Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center">
              <CalendarIcon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
                Calendario de Programación — {headerTitle.charAt(0).toUpperCase() + headerTitle.slice(1)}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Haz clic en cualquier evento programado para iniciar el recorrido
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Navigation controls */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="h-9 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => shiftAnchor(-1)}
                className="h-9 px-2.5 border-l border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Atrás
              </button>
              <button
                type="button"
                onClick={() => shiftAnchor(1)}
                className="h-9 px-2.5 border-l border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                Siguiente
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* View Switcher: Mes | Semana | Día */}
            <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-0.5">
              {(['Mes', 'Semana', 'Dia'] as CalendarView[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setView(mode)}
                  className={`h-8 px-3 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                    view === mode
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mode === 'Dia' ? 'Día' : mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* MONTH VIEW */}
        {view === 'Mes' && (
          <div className="border border-slate-200/90 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="grid grid-cols-7 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/90 dark:border-slate-800">
              {WEEKDAYS_SHORT.map((day) => (
                <div
                  key={day}
                  className="py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  {day}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
              {monthDays.map((date) => {
                const key = getKey(date);
                const dayEvents = eventsByDateKey[key] ?? [];
                const isToday = isSameDay(date, today);
                const isCurrentMonth = date.getMonth() === anchorDate.getMonth();

                return (
                  <div
                    key={key}
                    className={`min-h-24 p-2 space-y-1.5 ${
                      isToday
                        ? 'bg-[#C2D6E2]/25 dark:bg-[#2E75B6]/10'
                        : isCurrentMonth
                          ? 'bg-white dark:bg-slate-900'
                          : 'bg-slate-50/70 dark:bg-slate-950/60 opacity-60'
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <span
                        className={`text-xs font-extrabold w-6 h-6 rounded-full flex items-center justify-center ${
                          isToday
                            ? 'bg-[#0E2A47] text-white dark:bg-[#2E75B6]'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {date.getDate()}
                      </span>
                    </div>

                    <div className="space-y-1">
                      {dayEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => handleEventClick(ev)}
                          className={`w-full px-2 py-1 rounded-md text-[11px] font-bold text-left truncate transition-all cursor-pointer ${barStyle(
                            ev.color
                          )}`}
                        >
                          {ev.timeLabel} · {ev.title}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* WEEK VIEW */}
        {view === 'Semana' && (
          <div className="grid grid-cols-7 gap-2">
            {weekDays.map((date) => {
              const key = getKey(date);
              const dayEvents = eventsByDateKey[key] ?? [];
              const isToday = isSameDay(date, today);
              return (
                <div
                  key={key}
                  className={`rounded-xl border p-3 min-h-48 space-y-2 ${
                    isToday
                      ? 'bg-[#C2D6E2]/30 border-[#2E75B6] dark:bg-[#2E75B6]/15 dark:border-[#2E75B6]'
                      : 'bg-[#ECEFF1]/50 border-slate-200 dark:bg-slate-950 dark:border-slate-800'
                  }`}
                >
                  <div className="text-center border-b border-slate-200 dark:border-slate-800 pb-2">
                    <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      {WEEKDAYS_SHORT[date.getDay()]}
                    </p>
                    <p className="text-lg font-black text-[#0E2A47] dark:text-white">
                      {date.getDate()}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    {dayEvents.length === 0 ? (
                      <p className="text-[11px] text-slate-400 text-center pt-4">Sin eventos</p>
                    ) : (
                      dayEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => handleEventClick(ev)}
                          className={`w-full p-2 rounded-lg text-xs font-bold text-left cursor-pointer ${barStyle(
                            ev.color
                          )}`}
                        >
                          <p className="text-[10px] opacity-85 font-mono">{ev.timeLabel}</p>
                          <p className="leading-snug mt-0.5">{ev.title}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* DAY VIEW */}
        {view === 'Dia' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#ECEFF1]/40 dark:bg-slate-950 p-4 space-y-2.5">
            {(eventsByDateKey[getKey(anchorDate)] ?? []).length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                No hay recorridos programados para esta fecha. Usa "Hoy" para ver el turno activo.
              </p>
            ) : (
              (eventsByDateKey[getKey(anchorDate)] ?? []).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => handleEventClick(ev)}
                  className={`w-full min-h-14 px-4 py-3 rounded-xl font-extrabold text-sm flex items-center justify-between gap-3 cursor-pointer ${barStyle(
                    ev.color
                  )}`}
                >
                  <span>
                    {ev.isStopped ? ev.title : `${ev.timeLabel} HRS — ${ev.title}`}
                  </span>
                  <span className="text-xs underline">
                    {ev.isStopped ? 'Ver Hallazgo →' : 'Iniciar Checklist →'}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
    </section>
  );
};

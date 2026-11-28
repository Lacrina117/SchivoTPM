import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import type { SupervisionDepartmentFilter } from '../types/database';

type CalendarView = 'Mes' | 'Semana' | 'Dia';

interface ScheduledEvent {
  id: string;
  dayOffset: number; // relative to anchor today
  timeLabel: string;
  title: string;
  assetId: string;
  templateId: string;
  color: 'blue' | 'lime' | 'amber';
}

const WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

interface ScheduleCalendarProps {
  departmentFilter?: SupervisionDepartmentFilter;
}

export const ScheduleCalendar: React.FC<ScheduleCalendarProps> = ({
  departmentFilter = 'Toda la Planta',
}) => {
  const navigate = useNavigate();
  const { assets: allAssets, templates } = useGemba();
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
  }, [assets, templates]);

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
    if (view === 'Mes') next.setMonth(next.getMonth() + delta);
    else if (view === 'Semana') next.setDate(next.getDate() + delta * 7);
    else next.setDate(next.getDate() + delta);
    setAnchorDate(next);
  };

  const monthDays = useMemo(() => {
    const year = anchorDate.getFullYear();
    const month = anchorDate.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);
    return Array.from({ length: 35 }, (_, i) => {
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
    if (color === 'lime') return 'bg-[#92C020] text-[#0E2A47] hover:brightness-95';
    if (color === 'amber') return 'bg-[#F59E0B] text-[#0E2A47] hover:brightness-95';
    return 'bg-[#2E75B6] text-white hover:bg-[#245f96]';
  };

  return (
    <section className="hidden md:block rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="h-1.5 bg-[#2E75B6]" />
      <div className="p-5 space-y-4">
        {/* Calendar Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C2D6E2] dark:bg-slate-800 text-[#0E2A47] dark:text-cyan-400 flex items-center justify-center">
              <CalendarIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-[#0E2A47] dark:text-white capitalize">
                Calendario de Programación — {headerTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Vista Supervisor · Haz clic en cualquier barra programada para iniciar el recorrido
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Navigation controls */}
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-[#ECEFF1] dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="min-h-10 px-3.5 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200 hover:bg-[#C2D6E2] dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => shiftAnchor(-1)}
                className="min-h-10 px-3 border-l border-slate-200 dark:border-slate-700 text-xs font-bold text-[#0E2A47] dark:text-slate-200 hover:bg-[#C2D6E2] dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Atrás
              </button>
              <button
                type="button"
                onClick={() => shiftAnchor(1)}
                className="min-h-10 px-3 border-l border-slate-200 dark:border-slate-700 text-xs font-bold text-[#0E2A47] dark:text-slate-200 hover:bg-[#C2D6E2] dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                Siguiente
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* View Switcher: Mes | Semana | Día */}
            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-[#ECEFF1] dark:bg-slate-950 p-0.5">
              {(['Mes', 'Semana', 'Dia'] as CalendarView[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setView(mode)}
                  className={`min-h-9 px-3.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                    view === mode
                      ? 'bg-[#2E75B6] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#0E2A47] dark:hover:text-white'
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
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="grid grid-cols-7 bg-[#C2D6E2]/60 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
              {WEEKDAYS_SHORT.map((day) => (
                <div
                  key={day}
                  className="py-2 text-center text-xs font-extrabold uppercase tracking-wider text-[#0E2A47] dark:text-slate-200"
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
                          onClick={() => navigate(`/audit/${ev.assetId}/${ev.templateId}`)}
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
                          onClick={() => navigate(`/audit/${ev.assetId}/${ev.templateId}`)}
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
                  onClick={() => navigate(`/audit/${ev.assetId}/${ev.templateId}`)}
                  className={`w-full min-h-14 px-4 py-3 rounded-xl font-extrabold text-sm flex items-center justify-between gap-3 cursor-pointer ${barStyle(
                    ev.color
                  )}`}
                >
                  <span>
                    {ev.timeLabel} HRS — {ev.title}
                  </span>
                  <span className="text-xs underline">Iniciar Checklist →</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </section>
  );
};

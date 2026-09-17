import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format, startOfMonth, subMonths } from 'date-fns';
import { AlarmClockMinus, AlarmClockPlus, CalendarX2, Clock, LogIn, LogOut, TimerOff } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate, fromISO, toISO } from '../lib/dates';
import { num } from '../lib/format';
import { EmptyState, Skeleton } from './ui/States';
import type { AttendanceDay, EmployeeAttendanceData } from '../lib/types';

function hhmm(min: number | null | undefined): string {
  if (min === null || min === undefined || Number.isNaN(min)) return '-';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function Tile({ icon, label, value, prev, tone, invert = false }: { icon: ReactNode; label: string; value: number | string; prev?: number | null; tone: string; invert?: boolean }) {
  const delta = typeof value === 'number' && prev !== null && prev !== undefined ? value - prev : null;
  const bad = delta !== null && (invert ? delta < 0 : delta > 0);
  return (
    <div className={`rounded-xl border p-3 ${tone}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide opacity-80">{icon}{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-xl font-semibold tabular-nums leading-tight">{value}</span>
        {delta !== null && delta !== 0 && (
          <span className={`text-xs ${bad ? 'text-rose-600' : 'text-emerald-600'}`}>{delta > 0 ? '+' : ''}{delta} vs last month</span>
        )}
      </div>
    </div>
  );
}

/** Month attendance for one employee: late logins, early logouts, absences, day-by-day. Admin only. */
export function EmployeeAttendance({ employeeNumber }: { employeeNumber: string }) {
  const [monthOffset, setMonthOffset] = useState(0); // 0 = this month, 1 = last month, ...
  const month = toISO(startOfMonth(subMonths(new Date(), monthOffset)));

  const q = useQuery<EmployeeAttendanceData>({
    queryKey: ['employee-attendance', employeeNumber, month],
    queryFn: async () => unwrap(await supabase.rpc('get_employee_attendance', { p_employee_number: employeeNumber, p_month: month })) as EmployeeAttendanceData,
    staleTime: 5 * 60_000,
  });
  const d = q.data;

  const monthLabel = (o: number) => format(subMonths(new Date(), o), 'MMM yyyy');

  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Clock size={16} className="text-sky-500" /> Attendance <span className="font-normal text-slate-500">(from icku check-in / check-out)</span></h3>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {[0, 1, 2].map((o) => (
            <button key={o} onClick={() => setMonthOffset(o)}
              className={`rounded-md px-2.5 py-1 ${monthOffset === o ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
              {o === 0 ? 'This month' : monthLabel(o)}
            </button>
          ))}
        </div>
      </div>

      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
      ) : q.isError || !d ? (
        <EmptyState title="Could not load attendance" hint={(q.error as Error | undefined)?.message} />
      ) : d.error ? (
        <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Attendance unavailable: {d.error}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile icon={<AlarmClockPlus size={13} />} label="Late logins" value={d.summary.late_logins} prev={d.previous?.late_logins}
              tone="border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-100" />
            <Tile icon={<AlarmClockMinus size={13} />} label="Early logouts" value={d.summary.early_logouts} prev={d.previous?.early_logouts}
              tone="border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-900/50 dark:bg-orange-950/40 dark:text-orange-100" />
            <Tile icon={<CalendarX2 size={13} />} label="Absent days" value={d.summary.days_absent ?? 0}
              tone="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100" />
            <Tile icon={<TimerOff size={13} />} label="Missed checkouts" value={d.summary.missed_checkouts} prev={d.previous?.missed_checkouts}
              tone="border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-100" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <div><div className="text-[11px] uppercase tracking-wide text-slate-500">Days present</div><div className="font-medium">{d.summary.days_present}</div></div>
            <div><div className="text-[11px] uppercase tracking-wide text-slate-500">Avg login</div><div className="font-medium">{hhmm(d.summary.avg_in_min)}</div></div>
            <div><div className="text-[11px] uppercase tracking-wide text-slate-500">Avg logout</div><div className="font-medium">{hhmm(d.summary.avg_out_min)}</div></div>
            <div><div className="text-[11px] uppercase tracking-wide text-slate-500">Avg hours / day</div><div className="font-medium">{num(d.summary.avg_hours, 2)} <span className="text-xs text-slate-500">({num(d.summary.total_hours, 0)} h total)</span></div></div>
          </div>
          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
            {d.reference.source === 'peer average'
              ? <>No official times in shift name{d.shift_policy ? ` "${d.shift_policy}"` : ''}; using what {d.reference.peers ?? 0} people on this shift typically do (last 90 days): in <strong>{hhmm(d.reference.in_min)}</strong>, out <strong>{hhmm(d.reference.out_min)}</strong>.</>
              : <>Official shift{d.shift_policy ? ` "${d.shift_policy}"` : ''}: login by <strong>{hhmm(d.reference.in_min)}</strong>, logout after <strong>{hhmm(d.reference.out_min)}</strong>.</>}
            {' '}Late = login {d.reference.late_grace_min > 0 ? `more than ${d.reference.late_grace_min} min ` : ''}after {hhmm(d.reference.in_min)}; early = logout {d.reference.early_grace_min > 0 ? `more than ${d.reference.early_grace_min} min ` : ''}before {hhmm(d.reference.out_min)}.
            {d.summary.lop_days ? ` LOP days this month: ${d.summary.lop_days}.` : ''}
          </p>

          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-medium text-brand-600">Day by day ({fmtDate(d.from)} – {fmtDate(d.to)})</summary>
            <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                  <tr><th className="th">Date</th><th className="th"><LogIn size={12} className="inline" /> In</th><th className="th"><LogOut size={12} className="inline" /> Out</th><th className="th text-right">Hours</th><th className="th">Status</th></tr>
                </thead>
                <tbody>
                  {d.days.map((r: AttendanceDay) => (
                    <tr key={r.date} className={`border-t border-slate-100 dark:border-slate-800/60 ${r.weekend ? 'opacity-60' : ''}`}>
                      <td className="td whitespace-nowrap text-xs">{format(fromISO(r.date)!, 'EEE dd MMM')}</td>
                      <td className={`td whitespace-nowrap text-xs ${r.late ? 'font-semibold text-rose-600' : ''}`}>{hhmm(r.in_min)}{r.late ? ' · late' : ''}</td>
                      <td className={`td whitespace-nowrap text-xs ${r.early ? 'font-semibold text-orange-600' : r.missed_checkout ? 'text-violet-600' : ''}`}>{r.missed_checkout ? 'missed' : hhmm(r.out_min)}{r.early ? ' · early' : ''}</td>
                      <td className="td text-right text-xs tabular-nums">{r.hours === null ? '-' : num(r.hours, 1)}</td>
                      <td className="td text-xs">
                        {r.has_record
                          ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">{r.status ?? 'Present'}</span>
                          : <span className={`rounded px-1.5 py-0.5 ${r.weekend ? 'bg-slate-100 text-slate-500 dark:bg-slate-800' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200'}`}>{r.status ?? (r.weekend ? 'Weekend' : 'No record')}</span>}
                        {r.lop_days > 0 && <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-rose-700 dark:bg-rose-900/40 dark:text-rose-200">LOP {r.lop_days}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

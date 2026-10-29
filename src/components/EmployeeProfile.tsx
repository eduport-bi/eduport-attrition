import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Briefcase, CalendarCheck, CalendarX, Clock, Mail, MapPin, Users, X, Palmtree, BadgeCheck, Hourglass } from 'lucide-react';
import { callFn, supabase, unwrap } from '../lib/supabase';
import { fmtDate } from '../lib/dates';
import { num } from '../lib/format';
import { EmptyState, Skeleton } from './ui/States';
import { EmployeeAttendance } from './EmployeeAttendance';
import type { EmployeeProfileData, LeaveSummary, TenureMethod } from '../lib/types';

interface Props {
  employeeNumber: string | null;
  tenure: TenureMethod;
  onClose: () => void;
}

const PALETTE = ['#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#64748b'];

function initials(name: string | null | undefined, fallback: string) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return fallback.slice(0, 2).toUpperCase();
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

function Tile({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub?: string; tone: string }) {
  return (
    <div className={`rounded-xl border p-3 ${tone}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide opacity-80">{icon}{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums leading-tight">{value}</div>
      {sub && <div className="text-xs opacity-70">{sub}</div>}
    </div>
  );
}

function Row({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 py-1.5">
      <span className="mt-0.5 text-slate-400">{icon}</span>
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
        <div className="truncate text-sm text-slate-800 dark:text-slate-100">{value ?? '-'}</div>
      </div>
    </div>
  );
}

/** Admin-only employee detail card: profile, tenure and leave taken (from icku). */
export function EmployeeProfile({ employeeNumber, tenure, onClose }: Props) {
  useEffect(() => {
    if (!employeeNumber) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [employeeNumber, onClose]);

  const q = useQuery<EmployeeProfileData>({
    queryKey: ['employee-detail', employeeNumber, tenure],
    enabled: !!employeeNumber,
    queryFn: async () =>
      unwrap(await supabase.rpc('get_employee_detail', { p_employee_number: employeeNumber, p_tenure_method: tenure })) as EmployeeProfileData,
  });

  const lq = useQuery<LeaveSummary>({
    queryKey: ['employee-leave', employeeNumber],
    enabled: !!employeeNumber,
    staleTime: 5 * 60_000,
    queryFn: () => callFn<LeaveSummary>('icku-employee', { employee_number: employeeNumber, kind: 'leave' }),
  });

  if (!employeeNumber) return null;
  const e = q.data?.employee;
  const l: LeaveSummary | undefined = lq.isError ? { error: (lq.error as Error).message } as LeaveSummary : lq.data;
  const current = e?.is_current ?? true;
  const pie = (l?.by_type ?? []).map((t, i) => ({ name: t.type ?? 'Unspecified', value: t.days, color: PALETTE[i % PALETTE.length] }));

  return (
    createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <div className="relative max-h-full w-full max-w-4xl overflow-auto rounded-3xl bg-white shadow-2xl ring-1 ring-black/5 animate-scale-in dark:bg-slate-900 dark:ring-white/10">
        {/* Header */}
        <header className={`relative overflow-hidden px-6 pb-5 pt-6 text-white ${current ? 'bg-gradient-to-br from-brand-600 via-indigo-600 to-violet-600' : 'bg-gradient-to-br from-rose-600 via-red-600 to-orange-500'}`}>
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10" />
          <div className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-white/10" />
          <button className="absolute right-4 top-4 rounded-lg bg-white/15 p-1.5 hover:bg-white/25" onClick={onClose} aria-label="Close"><X size={16} /></button>
          {q.isLoading ? (
            <div className="flex items-center gap-4"><Skeleton className="h-14 w-14 rounded-full bg-white/30" /><div className="space-y-2"><Skeleton className="h-6 w-56 bg-white/30" /><Skeleton className="h-4 w-40 bg-white/30" /></div></div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <div className="grid h-14 w-14 place-items-center rounded-full bg-white/20 text-lg font-bold ring-2 ring-white/40">{initials(e?.full_name, employeeNumber)}</div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-semibold">{e?.full_name ?? employeeNumber}</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/85">
                  <span className="font-mono text-xs">{employeeNumber}</span>
                  {e?.job_title && <span className="inline-flex items-center gap-1"><Briefcase size={13} />{e.job_title}</span>}
                  {e?.department && <span>{e.department}{e.sub_department ? ` · ${e.sub_department}` : ''}</span>}
                </div>
              </div>
              {e && (
                <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-medium ring-1 ring-white/40">
                  {current ? (e.employment_status ?? 'Working') : `Exited · ${e.termination_type ?? e.exit_status ?? 'Relieved'}`}
                </span>
              )}
            </div>
          )}
        </header>

        {q.isLoading ? (
          <div className="space-y-3 p-6">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : q.isError || !e || !l ? (
          <EmptyState title="Could not load employee" hint={(q.error as Error | undefined)?.message} />
        ) : (
          <div className="space-y-6 p-6">
            {/* Tenure tiles */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tile icon={<CalendarCheck size={13} />} label="Joined" value={fmtDate(e.date_joined)}
                tone="border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-100" />
              <Tile icon={<CalendarX size={13} />} label={current ? 'Exit date' : 'Exited'} value={e.exit_date ? fmtDate(e.exit_date) : 'Still working'}
                tone={current
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-100'
                  : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-100'} />
              <Tile icon={<Clock size={13} />} label="Months worked" value={e.months_worked ?? '-'} sub={current ? 'to date' : 'at exit'}
                tone="border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-100" />
              <Tile icon={<Hourglass size={13} />} label="Tenure" value={<span className="text-base">{e.tenure ?? '-'}</span>}
                tone="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100" />
            </section>

            <div className="grid gap-6 lg:grid-cols-5">
              {/* Profile */}
              <section className="card p-4 lg:col-span-2">
                <h3 className="mb-1 text-sm font-semibold">Profile</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <Row icon={<Mail size={14} />} label="Work e-mail" value={e.work_email} />
                  <Row icon={<Users size={14} />} label="Reporting to" value={e.reporting_to} />
                  <Row icon={<MapPin size={14} />} label="Location" value={e.location} />
                  <Row icon={<Briefcase size={14} />} label="Worker / time type" value={[e.worker_type, e.time_type].filter(Boolean).join(' · ') || null} />
                  {!current && (
                    <>
                      <Row icon={<CalendarX size={14} />} label="Exit status / type" value={[e.exit_status, e.termination_type].filter(Boolean).join(' · ') || null} />
                      <Row icon={<BadgeCheck size={14} />} label="Termination reason" value={e.termination_reason} />
                      {e.resignation_note && <Row icon={<BadgeCheck size={14} />} label="Resignation note" value={<span className="whitespace-pre-wrap">{e.resignation_note}</span>} />}
                    </>
                  )}
                </div>
              </section>

              {/* Leave */}
              <section className="card p-4 lg:col-span-3">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Palmtree size={16} className="text-emerald-500" /> Leave taken <span className="font-normal text-slate-500">(live from icku{l?.as_of ? `, as of ${fmtDate(l.as_of)}` : ''})</span></h3>
                {lq.isLoading || !l ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
                ) : l.error ? (
                  <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Leave data unavailable: {l.error}</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <Tile icon={<Palmtree size={13} />} label="Total days" value={num(l.total_days, 1)}
                        tone="border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-100" />
                      <Tile icon={<Clock size={13} />} label="Per month" value={l.days_per_month === null ? '-' : num(l.days_per_month, 2)} sub="days / month worked"
                        tone="border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-100" />
                      <Tile icon={<BadgeCheck size={13} />} label="Paid / unpaid" value={<span className="text-base">{num(l.paid_days, 1)} / {num(l.unpaid_days, 1)}</span>}
                        tone="border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-100" />
                      <Tile icon={<Hourglass size={13} />} label="Available now" value={num(l.available_days ?? 0, 1)} sub={`${num(l.pending_days ?? 0, 1)} pending · ${num(l.entitled_days ?? 0, 1)} entitled this leave year`}
                        tone="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100" />
                    </div>

                    <div className="mt-4 grid gap-4 sm:grid-cols-[11rem_1fr]">
                      <div className="h-44">
                        {pie.length === 0 ? (
                          <div className="grid h-full place-items-center text-xs text-slate-400">No approved leave</div>
                        ) : (
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie data={pie} dataKey="value" nameKey="name" innerRadius={45} outerRadius={70} paddingAngle={2} stroke="none">
                                {pie.map((p) => <Cell key={p.name} fill={p.color} />)}
                              </Pie>
                              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} formatter={(v: number, n: string) => [`${num(v, 1)} days`, n]} />
                              <text x="50%" y="48%" textAnchor="middle" className="fill-slate-800 text-lg font-semibold dark:fill-slate-100">{num(l.total_days, 1)}</text>
                              <text x="50%" y="60%" textAnchor="middle" className="fill-slate-400 text-[10px]">days</text>
                            </PieChart>
                          </ResponsiveContainer>
                        )}
                      </div>
                      <div>
                        <h4 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">By leave type</h4>
                        <ul className="space-y-1.5">
                          {pie.map((p) => (
                            <li key={p.name} className="flex items-center gap-2 text-sm">
                              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                              <span className="flex-1 truncate">{p.name}</span>
                              <span className="w-24 overflow-hidden rounded bg-slate-100 dark:bg-slate-800"><span className="block h-1.5" style={{ width: `${l.total_days ? (p.value / l.total_days) * 100 : 0}%`, background: p.color }} /></span>
                              <span className="w-14 text-right tabular-nums text-slate-600 dark:text-slate-300">{num(p.value, 1)} d</span>
                            </li>
                          ))}
                        </ul>
                        {l.by_year.length > 0 && (
                          <>
                            <h4 className="mb-1 mt-3 text-[11px] font-medium uppercase tracking-wide text-slate-500">By leave year</h4>
                            <div className="flex flex-wrap gap-1.5">
                              {l.by_year.map((y) => (
                                <span key={y.year ?? 0} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                  {y.year ? `${y.year}–${String(y.year + 1).slice(2)}` : '-'}: <strong>{num(y.days, 1)}</strong> d
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {l.requests.length > 0 && (
                      <details className="mt-4">
                        <summary className="cursor-pointer text-xs font-medium text-brand-600">Show leave requests ({l.requests.length})</summary>
                        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                          <table className="w-full">
                            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                              <tr><th className="th">From</th><th className="th">To</th><th className="th">Type</th><th className="th text-right">Days</th><th className="th">Status</th></tr>
                            </thead>
                            <tbody>
                              {l.requests.map((r, i) => {
                                const color = pie.find((p) => p.name === (r.type ?? 'Unspecified'))?.color ?? '#94a3b8';
                                return (
                                  <tr key={i} className="border-t border-slate-100 dark:border-slate-800/60">
                                    <td className="td whitespace-nowrap">{fmtDate(r.from)}</td>
                                    <td className="td whitespace-nowrap">{fmtDate(r.to)}</td>
                                    <td className="td"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: color }} />{r.type}{r.half_day ? ' (half day)' : ''}{r.paid === false ? ' · unpaid' : ''}</td>
                                    <td className="td text-right tabular-nums">{num(r.days, 1)}</td>
                                    <td className="td text-xs">
                                      <span className={`rounded-full px-2 py-0.5 ${r.approved ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : /reject/i.test(r.status ?? '') ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-200' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200'}`}>{r.status ?? '-'}</span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    )}
                  </>
                )}
              </section>
            </div>

            <EmployeeAttendance employeeNumber={employeeNumber} />
          </div>
        )}
      </div>
    </div>,
    document.body,
  ));
}

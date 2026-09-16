import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate } from '../lib/dates';
import { num } from '../lib/format';
import { EmptyState, Skeleton } from './ui/States';
import type { EmployeeProfileData, TenureMethod } from '../lib/types';

interface Props {
  employeeNumber: string | null;
  tenure: TenureMethod;
  onClose: () => void;
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="text-sm text-slate-800 dark:text-slate-100">{value ?? '-'}</div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60" title={hint}>
      <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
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

  if (!employeeNumber) return null;
  const e = q.data?.employee;
  const l = q.data?.leave;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-full w-full max-w-3xl overflow-auto rounded-xl bg-white shadow-2xl dark:bg-slate-900">
        <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            {q.isLoading ? (
              <Skeleton className="h-6 w-56" />
            ) : (
              <>
                <h2 className="text-lg font-semibold">{e?.full_name ?? employeeNumber}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono">{employeeNumber}</span>
                  {e?.job_title && <> · {e.job_title}</>}
                  {e?.department && <> · {e.department}</>}
                  {e && (
                    <span className={`ml-2 rounded px-1.5 py-0.5 ${e.is_current ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200'}`}>
                      {e.is_current ? (e.employment_status ?? 'Working') : 'Exited'}
                    </span>
                  )}
                </p>
              </>
            )}
          </div>
          <button className="btn-secondary px-2 py-1.5" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>

        {q.isLoading ? (
          <div className="space-y-3 p-5">{[...Array(6)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : q.isError || !e || !l ? (
          <EmptyState title="Could not load employee" hint={(q.error as Error | undefined)?.message} />
        ) : (
          <div className="space-y-6 p-5">
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Joined" value={fmtDate(e.date_joined)} />
              <Stat label={e.is_current ? 'Exit date' : 'Exited'} value={e.exit_date ? fmtDate(e.exit_date) : 'Still working'} />
              <Stat label="Months worked" value={e.months_worked ?? '-'} hint={e.tenure ?? undefined} />
              <Stat label="Tenure" value={<span className="text-base">{e.tenure ?? '-'}</span>} />
            </section>

            <section className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Field label="Work e-mail" value={e.work_email} />
              <Field label="Sub department" value={e.sub_department} />
              <Field label="Reporting to" value={e.reporting_to} />
              <Field label="Location" value={e.location} />
              <Field label="Worker type" value={e.worker_type} />
              <Field label="Time type" value={e.time_type} />
              {!e.is_current && (
                <>
                  <Field label="Exit status" value={e.exit_status} />
                  <Field label="Termination type" value={e.termination_type} />
                  <Field label="Termination reason" value={e.termination_reason} />
                  {e.resignation_note && <div className="col-span-full"><Field label="Resignation note" value={e.resignation_note} /></div>}
                </>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold">Leave taken <span className="font-normal text-slate-500">(approved, from icku)</span></h3>
              {l.error ? (
                <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Leave data unavailable: {l.error}</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Total leave days" value={num(l.total_days, 1)} />
                    <Stat label="Per month worked" value={l.days_per_month === null ? '-' : num(l.days_per_month, 2)} hint="Approved leave days / months worked" />
                    <Stat label="Paid / unpaid days" value={`${num(l.paid_days, 1)} / ${num(l.unpaid_days, 1)}`} />
                    <Stat label="Requests" value={`${l.approved_requests} approved`} hint={`${l.pending_requests} pending, ${l.rejected_requests} rejected, ${l.total_requests} total`} />
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">By leave type</h4>
                      {l.by_type.length === 0 ? (
                        <p className="text-sm text-slate-500">No approved leave.</p>
                      ) : (
                        <table className="w-full">
                          <tbody>
                            {l.by_type.map((t) => (
                              <tr key={t.type ?? '(none)'} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                                <td className="td">{t.type ?? '(unspecified)'}</td>
                                <td className="td text-right tabular-nums">{num(t.days, 1)} d</td>
                                <td className="td w-40 text-right">
                                  <span className="inline-block h-1.5 w-full overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                                    <span className="block h-full bg-brand-500" style={{ width: `${l.total_days ? (t.days / l.total_days) * 100 : 0}%` }} />
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    <div>
                      <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">By leave year</h4>
                      {l.by_year.length === 0 ? (
                        <p className="text-sm text-slate-500">-</p>
                      ) : (
                        <table className="w-full">
                          <tbody>
                            {l.by_year.map((y) => (
                              <tr key={y.year ?? 0} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                                <td className="td">{y.year ?? '-'}</td>
                                <td className="td text-right tabular-nums">{num(y.days, 1)} d</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {l.requests.length > 0 && (
                    <details className="mt-4">
                      <summary className="cursor-pointer text-xs font-medium text-brand-600">Show leave requests ({l.requests.length})</summary>
                      <div className="mt-2 max-h-64 overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                        <table className="w-full">
                          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                            <tr><th className="th">From</th><th className="th">To</th><th className="th">Type</th><th className="th text-right">Days</th><th className="th">Status</th></tr>
                          </thead>
                          <tbody>
                            {l.requests.map((r, i) => (
                              <tr key={i} className="border-t border-slate-100 dark:border-slate-800/60">
                                <td className="td whitespace-nowrap">{fmtDate(r.from)}</td>
                                <td className="td whitespace-nowrap">{fmtDate(r.to)}</td>
                                <td className="td">{r.type}{r.half_day ? ' (half day)' : ''}{r.paid === false ? ' · unpaid' : ''}</td>
                                <td className="td text-right tabular-nums">{num(r.days, 1)}</td>
                                <td className="td text-xs">
                                  <span className={`rounded px-1.5 py-0.5 ${r.approved ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{r.status ?? '-'}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

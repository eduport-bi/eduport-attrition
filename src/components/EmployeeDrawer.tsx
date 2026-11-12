import { Fragment, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, Search, X } from 'lucide-react';
import { supabase, unwrap, withScope } from '../lib/supabase';
import { fmtDate } from '../lib/dates';
import { downloadCsv } from '../lib/csv';
import { EmptyState, Skeleton } from './ui/States';
import { EmployeeProfile } from './EmployeeProfile';
import type { AttritionParams } from '../hooks/useAttrition';
import type { DrillSpec, EmployeeDetail } from '../lib/types';

interface Props {
  spec: DrillSpec | null;
  params: AttritionParams;
  onClose: () => void;
}

const orNull = (a: string[]) => (a.length ? a : null);

/** Admin-only side panel listing the employees behind a KPI or breakdown row. */
export function EmployeeDrawer({ spec, params, onClose }: Props) {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { setQ(spec?.initialQuery ?? ''); setSelected(null); }, [spec]);
  const start = spec?.start ?? params.start;
  const end = spec?.end ?? params.end;

  useEffect(() => {
    if (!spec) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [spec, onClose]);

  const list = useQuery<EmployeeDetail[]>({
    queryKey: ['employee-list', spec, params],
    enabled: !!spec,
    queryFn: async () =>
      (unwrap(
        await withScope(supabase.rpc('get_employee_list', {
          p_start: start,
          p_end: end,
          p_kind: spec!.kind,
          p_departments: orNull(params.departments),
          p_sub_departments: orNull(params.subDepartments),
          p_managers: orNull(params.managers),
          p_job_title: spec!.jobTitle ?? null,
          p_department: spec!.department ?? null,
          p_reporting_to: spec!.reportingTo ?? null,
          p_tenure_method: params.tenure,
          p_tenure_bucket: spec!.tenureBucket ?? null,
          p_joined_from: spec!.joinedFrom ?? null,
          p_joined_to: spec!.joinedTo ?? null,
        }), params.includeTraining),
      ) as EmployeeDetail[] | null) ?? [],
  });

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    let all = list.data ?? [];
    if (spec && spec.terminationType !== undefined) {
      const want = spec.terminationType;
      all = all.filter((e) => {
        const t = (e.termination_type ?? '').trim();
        return want === null ? t === '' : t === want;
      });
    }
    if (spec?.sortBy) {
      const dir = spec.sortBy === 'months_asc' ? 1 : -1;
      all = [...all].sort((a, b) => ((a.months ?? -1) - (b.months ?? -1)) * dir);
    }
    return s
      ? all.filter((e) =>
          [e.employee_number, e.full_name, e.work_email, e.job_title, e.department, e.sub_department, e.reporting_to, e.termination_reason]
            .some((v) => v && v.toLowerCase().includes(s)),
        )
      : all;
  }, [list.data, q, spec]);

  if (!spec) return null;

  const exportCsv = () =>
    downloadCsv(
      `${spec.title.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_${start}_${end}.csv`,
      rows.map((e) => ({
        'Employee Number': e.employee_number,
        'Full Name': e.full_name,
        'Work Email': e.work_email,
        'Job Title': e.job_title,
        'Department': e.department,
        'Sub Department': e.sub_department,
        'Reporting To': e.reporting_to,
        'Location': e.location,
        'Worker Type': e.worker_type,
        'Employment Status': e.employment_status,
        'Date Joined': e.date_joined,
        'Exit Date': e.exit_date,
        'Tenure': e.tenure,
        'Months': e.months,
        'Termination Type': e.termination_type,
        'Termination Reason': e.termination_reason,
        'Resigned in period': e.is_leaver ? 'Yes' : 'No',
      })),
    );

  return (
    createPortal(
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-5xl flex-col bg-white shadow-2xl animate-slide-in-right lg:rounded-l-3xl dark:bg-slate-900">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="mr-auto">
            <h2 className="text-sm font-semibold">{spec.title}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {fmtDate(start)} to {fmtDate(end)} · {list.data ? `${rows.length} employee${rows.length === 1 ? '' : 's'}` : 'Loading...'} · click a row for details
            </p>
          </div>
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute left-2 top-2.5 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." className="input w-48 py-1.5 pl-7 text-xs" autoFocus />
          </label>
          <button className="btn-secondary py-1.5 text-xs" onClick={exportCsv} disabled={!rows.length}><Download size={14} /> CSV</button>
          <button className="btn-secondary px-2 py-1.5" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>

        <div className="flex-1 overflow-auto">
          {list.isLoading ? (
            <div className="space-y-2 p-4">{[...Array(8)].map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          ) : list.isError ? (
            <EmptyState title="Could not load" hint={(list.error as Error).message} />
          ) : rows.length === 0 ? (
            <EmptyState title="No employees" hint={q ? 'No rows match your search.' : undefined} />
          ) : (
            <table className="w-full min-w-[72rem]">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950">
                <tr>
                  {['EP ID', 'Name', 'Work e-mail', 'Job title', 'Department', 'Sub dept', 'Manager', 'Joined', 'Exited', 'Tenure', 'Status', 'Type', 'Reason'].map((h) => (
                    <th key={h} className="th whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((e, i) => (
                  <Fragment key={e.employee_number}>
                    {spec.groupBy === 'department' && (i === 0 || rows[i - 1].department !== e.department) && (
                      <tr className="bg-slate-100 dark:bg-slate-800/80">
                        <td colSpan={13} className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                          {e.department ?? '(no department)'}
                          <span className="ml-2 font-normal text-slate-500">{rows.filter((r) => r.department === e.department).length}</span>
                        </td>
                      </tr>
                    )}
                  <tr
                    onClick={() => setSelected(e.employee_number)}
                    title="Click for employee details"
                    className={`cursor-pointer border-b border-slate-100 hover:bg-brand-50 dark:border-slate-800/60 dark:hover:bg-brand-900/20 ${e.is_leaver ? 'bg-red-50/50 dark:bg-red-950/20' : ''}`}
                  >
                    <td className="td whitespace-nowrap font-mono text-xs">{e.employee_number}</td>
                    <td className="td whitespace-nowrap font-medium">{e.full_name}</td>
                    <td className="td whitespace-nowrap text-xs">{e.work_email}</td>
                    <td className="td whitespace-nowrap">{e.job_title}</td>
                    <td className="td whitespace-nowrap">{e.department}</td>
                    <td className="td whitespace-nowrap">{e.sub_department}</td>
                    <td className="td whitespace-nowrap">{e.reporting_to}</td>
                    <td className="td whitespace-nowrap">{fmtDate(e.date_joined)}</td>
                    <td className="td whitespace-nowrap">{fmtDate(e.exit_date)}</td>
                    <td className="td whitespace-nowrap">{e.tenure}</td>
                    <td className="td whitespace-nowrap text-xs">
                      {e.is_leaver
                        ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-700 dark:bg-red-900/40 dark:text-red-200">Resigned</span>
                        : <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">{e.employment_status ?? 'Working'}</span>}
                    </td>
                    <td className="td whitespace-nowrap">{e.termination_type}</td>
                    <td className="td max-w-[16rem] truncate" title={e.termination_reason ?? ''}>{e.termination_reason}</td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <EmployeeProfile employeeNumber={selected} tenure={params.tenure} onClose={() => setSelected(null)} />
      </aside>
    </div>,
    document.body,
  ));
}

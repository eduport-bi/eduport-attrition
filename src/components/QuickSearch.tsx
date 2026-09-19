import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { toISO } from '../lib/dates';
import { EmployeeProfile } from './EmployeeProfile';
import { useFilters } from '../hooks/useFilters';
import type { EmployeeDetail } from '../lib/types';

/** Top-bar employee search: type a name or EP number, pick a person, see their profile. */
export function QuickSearch() {
  const { filters } = useFilters();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // One cached list of everyone (current + exited), fetched lazily on first focus
  const all = useQuery<EmployeeDetail[]>({
    queryKey: ['quick-search-index'],
    enabled: open,
    staleTime: 10 * 60_000,
    queryFn: async () =>
      (unwrap(await supabase.rpc('get_employee_list', {
        p_start: '2000-01-01', p_end: toISO(new Date()), p_kind: 'active',
        p_departments: null, p_sub_departments: null, p_managers: null,
        p_job_title: null, p_department: null, p_reporting_to: null, p_tenure_method: 'calendar',
        p_tenure_bucket: null, p_joined_from: null, p_joined_to: null,
      })) as EmployeeDetail[] | null) ?? [],
  });

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return (all.data ?? [])
      .filter((e) => [e.employee_number, e.full_name, e.work_email].some((v) => v && v.toLowerCase().includes(s)))
      .slice(0, 8);
  }, [all.data, q]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={ref} className="relative w-full max-w-md">
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        placeholder="Search employee by name or EP number..."
        className="w-full rounded-full border border-transparent bg-white/70 py-2 pl-9 pr-3 text-sm shadow-soft transition placeholder:text-slate-400 focus:border-brand-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:bg-slate-800/70 dark:focus:bg-slate-800"
      />
      {open && q.trim().length >= 2 && (
        <div className="absolute z-40 mt-2 w-full overflow-hidden rounded-2xl bg-white shadow-lift ring-1 ring-black/5 animate-fade-up dark:bg-slate-900 dark:ring-white/10">
          {all.isLoading ? (
            <div className="px-3 py-3 text-xs text-slate-500">Loading employees...</div>
          ) : hits.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500">No match</div>
          ) : (
            <ul className="max-h-80 overflow-auto py-1">
              {hits.map((e) => (
                <li key={e.employee_number}>
                  <button
                    className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800"
                    onClick={() => { setSelected(e.employee_number); setOpen(false); }}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">
                      {(e.full_name ?? e.employee_number).split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{e.full_name ?? e.employee_number}</span>
                      <span className="block truncate text-xs text-slate-500">{e.employee_number} · {e.job_title ?? '-'} · {e.department ?? '-'}</span>
                    </span>
                    {e.exit_date && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] text-rose-700 dark:bg-rose-900/40 dark:text-rose-200">Exited</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <EmployeeProfile employeeNumber={selected} tenure={filters.tenure} onClose={() => setSelected(null)} />
    </div>
  );
}

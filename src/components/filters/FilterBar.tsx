import { RotateCcw } from 'lucide-react';
import { MultiSelect } from './MultiSelect';
import { DateFilter } from './DateFilter';
import { useFilters } from '../../hooks/useFilters';
import { useFilterOptions } from '../../hooks/useAttrition';
import { fmtDate } from '../../lib/dates';
import type { TenureMethod } from '../../lib/types';

const TENURE_LABELS: Record<TenureMethod, string> = {
  calendar: 'Calendar months (sheet leaver list)',
  completed: 'Completed months (sheet Avg/Median)',
  days: 'Days / 30.44',
};

export function FilterBar() {
  const { filters, range, update, reset, isDefault } = useFilters();
  const opts = useFilterOptions(filters.departments, filters.subDepartments, range);

  return (
    <div className="sticky top-14 z-20 -mx-4 border-b border-slate-200 bg-slate-50/95 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 sm:-mx-6 sm:px-6">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-12">
        <MultiSelect
          className="lg:col-span-3"
          label="Department"
          options={(opts.data?.departments ?? []).map((d) => ({ value: d }))}
          value={filters.departments}
          onChange={(v) => update({ departments: v })}
          loading={opts.isLoading}
        />
        <MultiSelect
          className="lg:col-span-2"
          label="Sub Department"
          options={(opts.data?.sub_departments ?? []).map((d) => ({ value: d }))}
          value={filters.subDepartments}
          onChange={(v) => update({ subDepartments: v })}
          loading={opts.isLoading}
        />
        <MultiSelect
          className="lg:col-span-2"
          label="Manager"
          options={(opts.data?.managers ?? []).map((m) => ({ value: m.name, hint: `${m.resigned} resigned · ${m.headcount}` }))}
          value={filters.managers}
          onChange={(v) => update({ managers: v })}
          loading={opts.isLoading}
        />
        <div className="sm:col-span-2 lg:col-span-4">
          <DateFilter filters={filters} range={range} onChange={update} />
        </div>
        <div className="flex items-end lg:col-span-1">
          <button type="button" onClick={reset} disabled={isDefault} className="btn-secondary w-full" title="Reset all filters">
            <RotateCcw size={14} /> Reset
          </button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>
          Showing <strong className="text-slate-700 dark:text-slate-200">{fmtDate(range.start)}</strong> to{' '}
          <strong className="text-slate-700 dark:text-slate-200">{fmtDate(range.end)}</strong>
        </span>
        <label className="flex items-center gap-1">
          Tenure method
          <select
            className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-900"
            value={filters.tenure}
            onChange={(e) => update({ tenure: e.target.value as TenureMethod })}
          >
            {(Object.keys(TENURE_LABELS) as TenureMethod[]).map((k) => (
              <option key={k} value={k}>{TENURE_LABELS[k]}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

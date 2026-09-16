import { Skeleton } from './ui/States';
import { num, pct } from '../lib/format';
import type { Kpis } from '../lib/types';

export function KpiCards({ kpis, loading }: { kpis?: Kpis; loading: boolean }) {
  const items = [
    { label: 'Active (incl. resigned)', value: num(kpis?.active), hint: 'Joined on/before period end and not exited before period start' },
    { label: 'Resigned', value: num(kpis?.resigned), hint: 'Exit date within the period' },
    { label: 'Attrition %', value: pct(kpis?.attrition_pct), hint: 'Resigned / Active x 100', accent: true },
    { label: 'Avg months worked', value: num(kpis?.avg_months, 1), hint: 'Leavers only' },
    { label: 'Median months worked', value: num(kpis?.median_months, 1), hint: 'Leavers only' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((it) => (
        <div key={it.label} className="card p-4" title={it.hint}>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{it.label}</div>
          {loading && !kpis ? (
            <Skeleton className="mt-2 h-8 w-20" />
          ) : (
            <div className={`mt-1 text-2xl font-semibold tabular-nums ${it.accent ? 'text-brand-600 dark:text-brand-300' : ''}`}>{it.value}</div>
          )}
        </div>
      ))}
    </div>
  );
}

import { Skeleton } from './ui/States';
import { num, pct } from '../lib/format';
import type { Kpis } from '../lib/types';

export type KpiKey = 'active' | 'resigned' | 'attrition' | 'avg' | 'median';

interface Props {
  kpis?: Kpis;
  loading: boolean;
  /** Admin-only drill-down handlers; a card with a handler becomes clickable. */
  onClick?: Partial<Record<KpiKey, () => void>>;
}

export function KpiCards({ kpis, loading, onClick = {} }: Props) {
  const items: { key: KpiKey; label: string; value: string; hint: string; accent?: boolean }[] = [
    { key: 'active', label: 'Total employees', value: num(kpis?.active), hint: 'Everyone employed at any point in the period (joined on/before period end and not exited before period start)' },
    { key: 'resigned', label: 'Resigned', value: num(kpis?.resigned), hint: 'Exit date within the period' },
    { key: 'attrition', label: 'Attrition %', value: pct(kpis?.attrition_pct), hint: 'Resigned / Active x 100', accent: true },
    { key: 'avg', label: 'Avg months worked', value: num(kpis?.avg_months, 1), hint: 'Leavers only' },
    { key: 'median', label: 'Median months worked', value: num(kpis?.median_months, 1), hint: 'Leavers only' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((it) => {
        const handler = onClick[it.key];
        const inner = (
          <>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{it.label}</div>
            {loading && !kpis ? (
              <Skeleton className="mt-2 h-8 w-20" />
            ) : (
              <div className={`mt-1 text-2xl font-semibold tabular-nums ${it.accent ? 'text-brand-600 dark:text-brand-300' : ''}`}>{it.value}</div>
            )}
            {handler && <div className="mt-1 text-[10px] text-slate-400">Click to list employees</div>}
          </>
        );
        return handler ? (
          <button
            key={it.key}
            type="button"
            onClick={handler}
            title={`${it.hint}. Click to see the employees.`}
            className="card p-4 text-left transition hover:border-brand-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          >
            {inner}
          </button>
        ) : (
          <div key={it.key} className="card p-4" title={it.hint}>{inner}</div>
        );
      })}
    </div>
  );
}

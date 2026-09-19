import type { ReactNode } from 'react';
import { Users, UserMinus, Percent, Clock, Hourglass, MousePointerClick } from 'lucide-react';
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

const STYLE: Record<KpiKey, { ring: string; badge: string; value: string; glow: string }> = {
  active:    { ring: 'hover:border-blue-300',    badge: 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300',       value: 'text-blue-700 dark:text-blue-300',       glow: 'from-blue-500/15' },
  resigned:  { ring: 'hover:border-rose-300',    badge: 'bg-rose-100 text-rose-600 dark:bg-rose-900/40 dark:text-rose-300',       value: 'text-rose-600 dark:text-rose-300',       glow: 'from-rose-500/15' },
  attrition: { ring: 'hover:border-amber-300',   badge: 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300',   value: 'text-amber-600 dark:text-amber-300',     glow: 'from-amber-500/15' },
  avg:       { ring: 'hover:border-violet-300',  badge: 'bg-violet-100 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300', value: 'text-violet-700 dark:text-violet-300',  glow: 'from-violet-500/15' },
  median:    { ring: 'hover:border-emerald-300', badge: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300', value: 'text-emerald-700 dark:text-emerald-300', glow: 'from-emerald-500/15' },
};

export function KpiCards({ kpis, loading, onClick = {} }: Props) {
  const items: { key: KpiKey; label: string; value: string; hint: string; icon: ReactNode; sub?: string }[] = [
    { key: 'active', label: 'Total employees', value: num(kpis?.active), icon: <Users size={18} />, hint: 'Everyone employed at any point in the period', sub: 'in period' },
    { key: 'resigned', label: 'Resigned', value: num(kpis?.resigned), icon: <UserMinus size={18} />, hint: 'Exit date within the period', sub: 'exits in period' },
    { key: 'attrition', label: 'Attrition %', value: pct(kpis?.attrition_pct), icon: <Percent size={18} />, hint: 'Resigned / Total x 100', sub: 'resigned / total' },
    { key: 'avg', label: 'Avg months worked', value: num(kpis?.avg_months, 1), icon: <Clock size={18} />, hint: 'Leavers only', sub: 'leavers' },
    { key: 'median', label: 'Median months worked', value: num(kpis?.median_months, 1), icon: <Hourglass size={18} />, hint: 'Leavers only', sub: 'leavers' },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
      {items.map((it) => {
        const s = STYLE[it.key];
        const handler = onClick[it.key];
        const inner = (
          <>
            <div className={`pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br ${s.glow} to-transparent`} />
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{it.label}</div>
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${s.badge}`}>{it.icon}</span>
            </div>
            {loading && !kpis ? (
              <Skeleton className="mt-2 h-8 w-20" />
            ) : (
              <div className={`mt-0.5 text-2xl font-semibold tabular-nums ${s.value}`}>{it.value}</div>
            )}
            <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
              {handler ? <><MousePointerClick size={11} /> Click to list employees</> : it.sub}
            </div>
          </>
        );
        const base = `card relative overflow-hidden p-3 text-left transition ${s.ring}`;
        return handler ? (
          <button key={it.key} type="button" onClick={handler} title={`${it.hint}. Click to see the employees.`}
            className={`${base} hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-brand-500/40`}>
            {inner}
          </button>
        ) : (
          <div key={it.key} className={base} title={it.hint}>{inner}</div>
        );
      })}
    </div>
  );
}

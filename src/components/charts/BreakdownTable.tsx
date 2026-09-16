import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Card, EmptyState, type ACCENT } from '../ui/States';
import { severityColor } from './DepartmentChart';
import type { ReactNode } from 'react';
import { pct } from '../../lib/format';
import type { BreakdownRow } from '../../lib/types';

type SortKey = keyof BreakdownRow;

interface Props {
  title: string;
  subtitle?: string;
  keyLabel: string;
  data: BreakdownRow[];
  onSelect?: (key: string) => void;
  selected?: string[];
  /** Initial sort column (default attrition_pct, descending). */
  defaultSort?: SortKey;
  icon?: ReactNode;
  accent?: keyof typeof ACCENT;
}

/** Table of active / resigned / attrition % per key (manager, job title...). */
export function BreakdownTable({ title, subtitle, keyLabel, data, onSelect, selected = [], defaultSort = 'attrition_pct', icon, accent }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: defaultSort, dir: 'desc' });
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(() => {
    const filtered = data.filter((r) => r.key !== '(none)');
    const s = [...filtered].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return s;
  }, [data, sort]);

  const visible = showAll ? rows : rows.slice(0, 15);

  const th = (key: SortKey, label: string, right = false) => (
    <th
      className={`th cursor-pointer select-none ${right ? 'text-right' : ''}`}
      onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sort.key === key && (sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </span>
    </th>
  );

  return (
    <Card
      icon={icon}
      accent={accent}
      title={title}
      subtitle={subtitle}
    >
      {rows.length === 0 ? (
        <EmptyState title="Nothing to show" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem]">
            <thead className="border-b border-slate-200 dark:border-slate-800">
              <tr>
                {th('key', keyLabel)}
                {th('active', 'Active', true)}
                {th('resigned', 'Resigned', true)}
                {th('attrition_pct', 'Attrition %', true)}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const on = selected.includes(r.key);
                return (
                  <tr
                    key={r.key}
                    onClick={() => onSelect?.(r.key)}
                    className={`border-b border-slate-100 last:border-0 dark:border-slate-800/60 ${onSelect ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60' : ''} ${on ? 'bg-brand-50 dark:bg-brand-900/30' : ''}`}
                  >
                    <td className="td font-medium">{r.key}</td>
                    <td className="td text-right tabular-nums">{r.active}</td>
                    <td className="td text-right tabular-nums">{r.resigned}</td>
                    <td className="td text-right tabular-nums">
                      <span className="inline-flex items-center gap-2">
                        <span className="hidden h-1.5 w-16 overflow-hidden rounded bg-slate-200 sm:block dark:bg-slate-800">
                          <span className="block h-full" style={{ background: severityColor(r.attrition_pct), width: `${Math.min(100, r.attrition_pct)}%` }} />
                        </span>
                        {pct(r.attrition_pct)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > 15 && (
            <button className="mt-2 text-xs text-brand-600 hover:underline" onClick={() => setShowAll((s) => !s)}>
              {showAll ? 'Show top 15' : `Show all ${rows.length}`}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

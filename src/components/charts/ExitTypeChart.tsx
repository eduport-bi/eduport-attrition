import { useMemo } from 'react';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { DoorOpen } from 'lucide-react';
import { Card, EmptyState } from '../ui/States';
import type { Leaver } from '../../lib/types';

export const NOT_RECORDED = '(not recorded)';

const COLORS: Record<string, string> = {
  Resignation: '#f26b21',
  Termination: '#ef4444',
  Absconding: '#8b5cf6',
  Retirement: '#10b981',
  Death: '#64748b',
  [NOT_RECORDED]: '#cbd5e1',
};
const FALLBACK = ['#3b82f6', '#f59e0b', '#14b8a6', '#ec4899', '#6366f1'];

interface Props {
  leavers: Leaver[];
  /** Click a slice to list the leavers of that type (null type = not recorded). */
  onSelect?: (type: string | null) => void;
}

export function ExitTypeChart({ leavers, onSelect }: Props) {
  const data = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of leavers) {
      const k = (l.termination_type ?? '').trim() || NOT_RECORDED;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    let fi = 0;
    return [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, value]) => ({ name, value, color: COLORS[name] ?? FALLBACK[fi++ % FALLBACK.length] }));
  }, [leavers]);
  const total = leavers.length;

  return (
    <Card
      icon={<DoorOpen size={16} />}
      accent="orange"
      title="Exit type"
      subtitle={total ? `${total} leavers in period.${onSelect ? ' Click a slice to see who.' : ''}` : 'Resignation vs termination, from icku'}
    >
      {total === 0 ? (
        <EmptyState title="No leavers in range" />
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius={46}
                outerRadius={78}
                paddingAngle={2}
                stroke="none"
                cursor={onSelect ? 'pointer' : undefined}
                onClick={(d: unknown) => {
                  const s = d as { name?: string };
                  if (onSelect && s?.name) onSelect(s.name === NOT_RECORDED ? null : s.name);
                }}
                label={false}
                isAnimationActive={false}
              >
                {data.map((d) => <Cell key={d.name} fill={d.color} />)}
              </Pie>
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }}
                formatter={(v: number, n: string) => [`${v} of ${total} (${((v / total) * 100).toFixed(1)}%)`, n]} />
              <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v: string) => { const d = data.find((x) => x.name === v); return d ? `${v} ${d.value} (${Math.round((d.value / total) * 100)}%)` : v; }} />
              <text x="50%" y="44%" textAnchor="middle" className="fill-slate-800 text-xl font-semibold dark:fill-slate-100">{total}</text>
              <text x="50%" y="54%" textAnchor="middle" className="fill-slate-400 text-[11px]">leavers</text>
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

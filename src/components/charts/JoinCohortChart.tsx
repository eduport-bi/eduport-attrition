import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarRange } from 'lucide-react';
import { Card, EmptyState, Skeleton } from '../ui/States';
import { useJoinCohorts, type AttritionParams } from '../../hooks/useAttrition';
import { fmtDate } from '../../lib/dates';
import type { JoinCohort } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

interface Props {
  params: AttritionParams;
  /** Click a bar to list the leavers who joined in that cohort. */
  onSelect?: (c: JoinCohort) => void;
}

/** Of the people who left in the period, when did they join? Bars only. */
export function JoinCohortChart({ params, onSelect }: Props) {
  const [gran, setGran] = useState<'month' | 'quarter'>('month');
  const q = useJoinCohorts(params, gran);
  const d = q.data;
  const rows = (d?.cohorts ?? []).filter((c) => c.resigned > 0);
  const top = rows.length ? rows.reduce((a, b) => (b.resigned > a.resigned ? b : a)) : null;

  return (
    <Card
      icon={<CalendarRange size={16} />}
      accent="teal"
      title="When did the leavers join?"
      subtitle={
        top
          ? `Of the ${d!.total_resigned} who left in this period, the most (${top.resigned}) had joined in ${top.label}.${onSelect ? ' Click a bar to see who.' : ''}`
          : 'How many of the leavers in this period joined in each month.'
      }
      actions={
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {(['month', 'quarter'] as const).map((g) => (
            <button key={g} onClick={() => setGran(g)}
              className={`rounded-md px-2.5 py-1 ${gran === g ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
              {g === 'month' ? 'By month' : 'By quarter'}
            </button>
          ))}
        </div>
      }
    >
      {q.isLoading && !d ? (
        <Skeleton className="h-56 w-full" />
      ) : q.isError ? (
        <EmptyState title="Could not load" hint={(q.error as Error).message} />
      ) : rows.length === 0 ? (
        <EmptyState title="No leavers in range" />
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 16, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} interval={rows.length > 18 ? Math.ceil(rows.length / 12) - 1 : 0} />
              <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.12)' }}
                labelFormatter={(l, p) => {
                  const c = p?.[0]?.payload as JoinCohort | undefined;
                  return c ? `Joined ${l} (${fmtDate(c.cohort)} to ${fmtDate(c.cohort_end)})` : String(l);
                }}
                formatter={(v: number, _n: string, item) => {
                  const c = item.payload as JoinCohort;
                  const stayed = c.avg_months !== null ? `, stayed about ${c.avg_months} months` : '';
                  return [`${v} of the ${c.cohort_size} who joined then${stayed}`, 'Left in period'];
                }}
              />
              <Bar
                dataKey="resigned"
                name="Left in period"
                fill="#14b8a6"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
                cursor={onSelect ? 'pointer' : undefined}
                onClick={(x: unknown) => { const c = x as JoinCohort; if (onSelect && c?.cohort) onSelect(c); }}
              >
                {rows.map((c) => <Cell key={c.cohort} fill={top && c.cohort === top.cohort ? '#ef4444' : '#14b8a6'} />)}
                <LabelList dataKey="resigned" position="top" style={{ fill: AXIS, fontSize: 11 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

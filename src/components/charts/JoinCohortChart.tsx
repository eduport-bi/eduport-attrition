import { useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarRange } from 'lucide-react';
import { Card, EmptyState, Skeleton } from '../ui/States';
import { useJoinCohorts, type AttritionParams } from '../../hooks/useAttrition';
import { fmtDate } from '../../lib/dates';
import type { JoinCohort } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

interface Props {
  params: AttritionParams;
  /** Admin-only: click a bar to list the leavers who joined in that cohort. */
  onSelect?: (c: JoinCohort) => void;
}

/** Of the people who resigned in the period, when did they join? */
export function JoinCohortChart({ params, onSelect }: Props) {
  const [gran, setGran] = useState<'month' | 'quarter'>('month');
  const q = useJoinCohorts(params, gran);
  const d = q.data;
  const rows = (d?.cohorts ?? []).filter((c) => c.resigned > 0);
  const top = rows.length ? rows.reduce((a, b) => (b.resigned > a.resigned ? b : a)) : null;
  const worstRate = rows.length ? rows.reduce((a, b) => (b.attrition_pct > a.attrition_pct ? b : a)) : null;

  return (
    <Card
      icon={<CalendarRange size={16} />}
      accent="teal"
      title="Resignations by joining period"
      subtitle={
        top
          ? `Most leavers joined in ${top.label} (${top.resigned} of ${d!.total_resigned}). Highest cohort attrition: ${worstRate!.label} at ${worstRate!.attrition_pct}%.${onSelect ? ' Click a bar to see who.' : ''}`
          : 'Bars: leavers in the period, by the month they joined. Line: that cohort\'s attrition (resigned / cohort still employed in the period).'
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
            <ComposedChart data={rows} margin={{ top: 16, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} interval={rows.length > 18 ? Math.ceil(rows.length / 12) - 1 : 0} />
              <YAxis yAxisId="left" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis yAxisId="right" orientation="right" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.12)' }}
                labelFormatter={(l, p) => {
                  const c = p?.[0]?.payload as JoinCohort | undefined;
                  return c ? `Joined ${l} (${fmtDate(c.cohort)} – ${fmtDate(c.cohort_end)})` : String(l);
                }}
                formatter={(v: number, n: string, item) => {
                  const c = item.payload as JoinCohort;
                  if (n === 'Cohort attrition %') return [`${Number(v).toFixed(2)}%  (${c.resigned} of ${c.cohort_size} still employed in period)`, n];
                  return [`${v}${c.avg_months !== null ? `  · avg ${c.avg_months} months worked` : ''}`, n];
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="left" dataKey="resigned" name="Resigned" fill="#14b8a6" radius={[4, 4, 0, 0]} maxBarSize={36}
                cursor={onSelect ? 'pointer' : undefined}
                onClick={(x: unknown) => { const c = x as JoinCohort; if (onSelect && c?.cohort) onSelect(c); }}>
                {rows.map((c) => <Cell key={c.cohort} fill={top && c.cohort === top.cohort ? '#ef4444' : '#14b8a6'} />)}
                <LabelList dataKey="resigned" position="top" style={{ fill: AXIS, fontSize: 11 }} />
              </Bar>
              <Line yAxisId="right" type="monotone" dataKey="attrition_pct" name="Cohort attrition %" stroke="#f97316" strokeWidth={2} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

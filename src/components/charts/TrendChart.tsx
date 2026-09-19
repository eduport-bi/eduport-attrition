import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format, startOfWeek } from 'date-fns';
import { TrendingUp } from 'lucide-react';
import { Card, EmptyState, Skeleton } from '../ui/States';
import { fmtDate, fromISO } from '../../lib/dates';
import { useDailyTrend, type AttritionParams } from '../../hooks/useAttrition';
import type { DailyPoint, TrendPoint } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.2)';

type Gran = 'day' | 'week' | 'month';
type Metric = 'resigned' | 'attrition_pct' | 'cum_pct' | 'active';

const METRICS: { key: Metric; label: string; unit: string; hint: string; color: string }[] = [
  { key: 'resigned', label: 'Resigned', unit: '', hint: 'Employees whose exit date falls in the bucket', color: '#3b82f6' },
  { key: 'attrition_pct', label: 'Attrition %', unit: '%', hint: 'Resigned in bucket / active in bucket', color: '#f97316' },
  { key: 'cum_pct', label: 'Cumulative attrition %', unit: '%', hint: 'Resigned so far / active in period', color: '#8b5cf6' },
  { key: 'active', label: 'Headcount', unit: '', hint: 'Active employees (incl. resigned) in bucket', color: '#10b981' },
];
const GRANS: { key: Gran; label: string; per: string }[] = [
  { key: 'day', label: 'Daily', per: 'per day' },
  { key: 'week', label: 'Weekly', per: 'per week' },
  { key: 'month', label: 'Monthly', per: 'per month' },
];

interface Point {
  key: string;
  label: string;
  full: string;
  resigned: number;
  active: number;
  attrition_pct: number;
  cum_pct: number;
}

export type TrendGran = Gran;

interface Props {
  data: TrendPoint[]; // monthly series from get_attrition
  params: AttritionParams;
  periodActive: number; // KPI "active", denominator for cumulative %
  /** Click on a point: key is the bucket start (YYYY-MM-DD for day/week, YYYY-MM for month). */
  onPointClick?: (p: { key: string; gran: Gran; label: string }) => void;
}

function fromDaily(daily: DailyPoint[], gran: 'day' | 'week', periodActive: number): Point[] {
  if (gran === 'day') {
    return daily.map((d) => ({
      key: d.day,
      label: format(fromISO(d.day)!, 'd MMM'),
      full: fmtDate(d.day),
      resigned: d.resigned,
      active: d.active,
      attrition_pct: d.active ? +((d.resigned / d.active) * 100).toFixed(2) : 0,
      cum_pct: d.cum_pct,
    }));
  }
  // Weekly: Monday-based weeks; headcount = headcount on the week's first day in range
  const buckets = new Map<string, { start: Date; resigned: number; active: number; cum: number }>();
  for (const d of daily) {
    const ws = startOfWeek(fromISO(d.day)!, { weekStartsOn: 1 });
    const k = format(ws, 'yyyy-MM-dd');
    const b = buckets.get(k);
    if (!b) buckets.set(k, { start: ws, resigned: d.resigned, active: d.active, cum: d.cum_resigned });
    else {
      b.resigned += d.resigned;
      b.cum = d.cum_resigned;
    }
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, b]) => ({
      key: k,
      label: format(b.start, 'd MMM'),
      full: `Week of ${format(b.start, 'dd MMM yyyy')}`,
      resigned: b.resigned,
      active: b.active,
      attrition_pct: b.active ? +((b.resigned / b.active) * 100).toFixed(2) : 0,
      cum_pct: periodActive ? +((b.cum / periodActive) * 100).toFixed(2) : 0,
    }));
}

function fromMonthly(rows: TrendPoint[], periodActive: number): Point[] {
  let cum = 0;
  return rows.map((m) => {
    cum += m.resigned;
    const d = fromISO(`${m.month}-01`)!;
    return {
      key: m.month,
      label: format(d, 'MMM yy'),
      full: format(d, 'MMMM yyyy'),
      resigned: m.resigned,
      active: m.active,
      attrition_pct: m.attrition_pct,
      cum_pct: periodActive ? +((cum / periodActive) * 100).toFixed(2) : 0,
    };
  });
}

export function TrendChart({ data, params, periodActive, onPointClick }: Props) {
  const [gran, setGran] = useState<Gran>('day');
  const [metric, setMetric] = useState<Metric>('resigned');
  const daily = useDailyTrend(params, gran !== 'month');

  const points = useMemo<Point[]>(
    () => (gran === 'month' ? fromMonthly(data, periodActive) : fromDaily(daily.data ?? [], gran, periodActive)),
    [gran, data, daily.data, periodActive],
  );

  const m = METRICS.find((x) => x.key === metric)!;
  const g = GRANS.find((x) => x.key === gran)!;
  const LINE = m.color;
  const loading = gran !== 'month' && daily.isLoading && !daily.data;
  const tickGap = Math.max(1, Math.ceil(points.length / 8));

  return (
    <Card
      icon={<TrendingUp size={16} />}
      accent="sky"
      title="Attrition trend"
      subtitle={`${m.label} · ${g.per} · ${fmtDate(params.start)} – ${fmtDate(params.end)}${onPointClick ? ' · click a point to drill in' : ''}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto py-1.5 text-xs" value={metric} onChange={(e) => setMetric(e.target.value as Metric)} title={m.hint}>
            {METRICS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
          <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
            {GRANS.map((x) => (
              <button
                key={x.key}
                onClick={() => setGran(x.key)}
                className={`rounded-md px-2.5 py-1 ${gran === x.key ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'}`}
              >
                {x.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : gran !== 'month' && daily.isError ? (
        <EmptyState title="Could not load day-wise data" hint={(daily.error as Error).message} />
      ) : points.length === 0 ? (
        <EmptyState title="Nothing in this period" />
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={points}
              margin={{ top: 12, right: 12, left: -8, bottom: 0 }}
              style={{ cursor: onPointClick ? 'pointer' : 'default' }}
              onClick={(e) => {
                const p = (e as { activePayload?: { payload: Point }[] } | null)?.activePayload?.[0]?.payload;
                if (p && onPointClick) onPointClick({ key: p.key, gran, label: p.full });
              }}
            >
              <defs>
                <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={LINE} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={LINE} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: AXIS, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                interval={tickGap - 1}
                minTickGap={12}
                padding={{ left: 8, right: 8 }}
              />
              <YAxis
                tick={{ fill: AXIS, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={metric.endsWith('pct')}
                unit={m.unit}
                width={56}
              />
              <Tooltip
                cursor={{ stroke: AXIS, strokeDasharray: '3 3' }}
                content={({ active, payload }) => {
                  const p = active && payload && payload.length ? (payload[0].payload as Point) : null;
                  if (!p) return null;
                  const v = p[metric];
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                      <div className="mb-1 font-medium text-slate-700 dark:text-slate-200">{p.full}</div>
                      <div className="text-base font-semibold text-brand-600 dark:text-brand-300">
                        {m.unit === '%' ? `${v.toFixed(2)}%` : v} <span className="text-xs font-normal text-slate-500">{m.label}</span>
                      </div>
                      <div className="mt-1 text-slate-500 dark:text-slate-400">Resigned {p.resigned} · Headcount {p.active} · {p.attrition_pct.toFixed(2)}%</div>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey={metric}
                name={m.label}
                stroke={LINE}
                strokeWidth={2}
                fill="url(#trendFill)"
                dot={points.length <= 60 ? { r: 3.5, fill: '#0f172a', stroke: LINE, strokeWidth: 2 } : false}
                activeDot={{ r: 5, fill: LINE, stroke: '#fff', strokeWidth: 2 }}
                isAnimationActive
                animationDuration={700}
                animationEasing="ease-out"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Building2, GitCompareArrows, LineChart as LineIcon, UserCog, Hourglass } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate, fromISO, presetRange, PRESET_LABELS, type DatePreset } from '../lib/dates';
import { num, pct } from '../lib/format';
import { Card, CardSkeleton, EmptyState } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { useFilterOptions } from '../hooks/useAttrition';
import type { AttritionResult, GroupTrend } from '../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';
const PALETTE = ['#3b82f6', '#f97316', '#10b981', '#8b5cf6', '#ef4444', '#14b8a6', '#ec4899', '#f59e0b', '#6366f1', '#84cc16'];
const PRESETS: DatePreset[] = ['this_month', 'last_month', 'last_3_months', 'last_6_months', 'this_fy', 'custom'];

type Tab = 'dept' | 'mgr';
type Metric = 'attrition_pct' | 'resigned' | 'active';
const METRIC_LABEL: Record<Metric, string> = { attrition_pct: 'Attrition %', resigned: 'Resigned', active: 'Total employees' };

/** All choices live in the URL so a comparison can be shared. */
function useCompareState() {
  const [sp, setSp] = useSearchParams();
  const get = (k: string, d: string) => sp.get(k) ?? d;
  const preset = get('preset', 'last_3_months') as DatePreset;
  const def = presetRange(preset === 'custom' ? 'last_3_months' : preset);
  const state = {
    tab: get('tab', 'dept') as Tab,
    preset,
    start: get('start', def.start),
    end: get('end', def.end),
    keys: sp.getAll('k'),
    gran: get('gran', 'month') as 'month' | 'week',
    metric: get('metric', 'attrition_pct') as Metric,
  };
  const set = (patch: Partial<Record<string, string | string[] | undefined>>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      next.delete(k);
      if (Array.isArray(v)) v.forEach((x) => next.append(k, x));
      else if (v !== undefined && v !== '') next.set(k, v);
    }
    setSp(next, { replace: true });
  };
  return { ...state, set };
}

export function Compare() {
  const s = useCompareState();
  const isMgr = s.tab === 'mgr';
  const range = { start: s.start, end: s.end };
  const opts = useFilterOptions([], [], range);

  const options = useMemo(() => {
    if (!opts.data) return [];
    return isMgr
      ? opts.data.managers.map((m) => ({ value: m.name, hint: `${m.resigned} resigned · ${m.headcount}` }))
      : opts.data.departments.map((d) => ({ value: d }));
  }, [opts.data, isMgr]);

  // One get_attrition call per selected group: full KPIs + tenure buckets each
  const groupQueries = useQueries({
    queries: s.keys.map((k) => ({
      queryKey: ['compare-group', s.tab, k, s.start, s.end],
      queryFn: async () =>
        unwrap(await supabase.rpc('get_attrition', {
          p_start: s.start, p_end: s.end,
          p_departments: isMgr ? null : [k],
          p_sub_departments: null,
          p_managers: isMgr ? [k] : null,
          p_tenure_method: 'calendar',
        })) as AttritionResult,
      staleTime: 60_000,
    })),
  });
  const loading = groupQueries.some((q) => q.isLoading);
  const groups = s.keys.map((k, i) => ({ key: k, color: PALETTE[i % PALETTE.length], data: groupQueries[i]?.data }));

  const trend = useQuery<GroupTrend>({
    queryKey: ['group-trend', s.tab, s.start, s.end, s.keys, s.gran],
    enabled: s.keys.length > 0,
    queryFn: async () => unwrap(await supabase.rpc('get_group_trend', {
      p_start: s.start, p_end: s.end, p_group_by: isMgr ? 'reporting_to' : 'department', p_keys: s.keys, p_granularity: s.gran,
    })) as GroupTrend,
    staleTime: 60_000,
  });

  const timeRows = useMemo(() => {
    if (!trend.data) return [];
    return trend.data.buckets.map((b) => {
      const row: Record<string, string | number> = { bucket: b, label: s.gran === 'month' ? format(fromISO(b)!, 'MMM yy') : format(fromISO(b)!, 'd MMM') };
      for (const g of trend.data!.groups) {
        const p = g.series.find((x) => x.bucket === b);
        row[g.key] = p ? p[s.metric] : 0;
      }
      return row;
    });
  }, [trend.data, s.gran, s.metric]);

  const barRows = groups.filter((g) => g.data).map((g) => ({ key: g.key, color: g.color, ...g.data!.kpis }));
  const noun = isMgr ? 'manager' : 'department';
  const bestPct = barRows.length ? Math.min(...barRows.map((r) => r.attrition_pct)) : null;
  const worstPct = barRows.length ? Math.max(...barRows.map((r) => r.attrition_pct)) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold"><GitCompareArrows size={20} className="text-brand-600" /> Compare</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Pick a period, then pick the {noun}s to compare side by side.</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {([['dept', 'Departments', <Building2 key="d" size={14} />], ['mgr', 'Managers', <UserCog key="m" size={14} />]] as const).map(([key, label, icon]) => (
            <button key={key} onClick={() => s.set({ tab: key, k: [] })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${s.tab === key ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'}`}>
              {icon}{label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="card p-4">
        <div className="grid gap-3 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <span className="label">Time period</span>
            <select className="input" value={s.preset} onChange={(e) => {
              const p = e.target.value as DatePreset;
              if (p === 'custom') s.set({ preset: p });
              else { const r = presetRange(p); s.set({ preset: p, start: r.start, end: r.end }); }
            }}>
              {PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
            </select>
          </div>
          <div className="lg:col-span-2"><span className="label">From</span><input type="date" className="input" value={s.start} max={s.end} onChange={(e) => e.target.value && s.set({ preset: 'custom', start: e.target.value })} /></div>
          <div className="lg:col-span-2"><span className="label">To</span><input type="date" className="input" value={s.end} min={s.start} onChange={(e) => e.target.value && s.set({ preset: 'custom', end: e.target.value })} /></div>
          <MultiSelect
            className="lg:col-span-5"
            label={`${isMgr ? 'Managers' : 'Departments'} to compare`}
            placeholder={`Select ${noun}s...`}
            options={options}
            value={s.keys}
            onChange={(v) => s.set({ k: v })}
            loading={opts.isLoading}
          />
        </div>
        <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {fmtDate(s.start)} to {fmtDate(s.end)} · {s.keys.length ? `${s.keys.length} ${noun}${s.keys.length === 1 ? '' : 's'} selected` : `choose at least one ${noun} from the dropdown`}
        </div>
      </div>

      {s.keys.length === 0 ? (
        <div className="card p-8">
          <EmptyState icon={<GitCompareArrows size={26} />} title={`Select ${noun}s to compare`}
            hint={`Use the dropdown above. ${isMgr ? 'Managers' : 'Departments'} are listed with the most resignations first.`} />
        </div>
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{s.keys.map((k) => <CardSkeleton key={k} height="h-28" />)}</div>
      ) : (
        <>
          {/* One card per selected group */}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => {
              const k = g.data?.kpis;
              const isBest = k && bestPct !== null && k.attrition_pct === bestPct && barRows.length > 1;
              const isWorst = k && worstPct !== null && k.attrition_pct === worstPct && barRows.length > 1 && worstPct !== bestPct;
              return (
                <div key={g.key} className="card relative overflow-hidden p-4" style={{ borderTopColor: g.color, borderTopWidth: 3 }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />{g.key}</div>
                    {isBest && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">lowest attrition</span>}
                    {isWorst && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] text-rose-700 dark:bg-rose-900/40 dark:text-rose-200">highest attrition</span>}
                  </div>
                  {k ? (
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div><div className="text-2xl font-semibold tabular-nums" style={{ color: g.color }}>{pct(k.attrition_pct)}</div><div className="text-[11px] text-slate-500">Attrition</div></div>
                      <div><div className="text-2xl font-semibold tabular-nums">{k.resigned}</div><div className="text-[11px] text-slate-500">Resigned</div></div>
                      <div><div className="text-2xl font-semibold tabular-nums">{k.active}</div><div className="text-[11px] text-slate-500">Total</div></div>
                    </div>
                  ) : <EmptyState title="No data" />}
                  {k && (
                    <div className="mt-2 flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Avg months worked <strong>{num(k.avg_months, 1)}</strong></span>
                      <span>Median <strong>{num(k.median_months, 1)}</strong></span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 xl:grid-cols-5">
            {/* Attrition % bars */}
            <Card className="xl:col-span-2" icon={isMgr ? <UserCog size={16} /> : <Building2 size={16} />} accent={isMgr ? 'emerald' : 'violet'}
              title={`Attrition % by ${noun}`} subtitle="Label: resigned / total">
              <div style={{ height: Math.max(200, barRows.length * 44 + 30) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barRows} layout="vertical" margin={{ top: 4, right: 90, left: 8, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} horizontal={false} />
                    <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
                    <YAxis type="category" dataKey="key" width={150} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.12)' }}
                      formatter={(v: number, _n, item) => { const r = item.payload as typeof barRows[number]; return [`${Number(v).toFixed(2)}% (${r.resigned} of ${r.active})`, 'Attrition']; }} />
                    <Bar dataKey="attrition_pct" radius={[0, 6, 6, 0]} maxBarSize={22}>
                      {barRows.map((r) => <Cell key={r.key} fill={r.color} />)}
                      <LabelList dataKey="key" position="right" content={(p) => {
                        const { x, y, width, height, index } = p as { x: number; y: number; width: number; height: number; index: number };
                        const r = barRows[index]; if (!r) return null;
                        return <text x={x + width + 6} y={y + height / 2} dy={4} fill={AXIS} fontSize={11}>{r.attrition_pct.toFixed(2)}% · {r.resigned}/{r.active}</text>;
                      }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Over time */}
            <Card className="xl:col-span-3" icon={<LineIcon size={16} />} accent="sky" title={`${METRIC_LABEL[s.metric]} over time`}
              subtitle={`${s.gran === 'month' ? 'Monthly' : 'Weekly'} · ${fmtDate(s.start)} – ${fmtDate(s.end)}`}
              actions={
                <div className="flex items-center gap-2">
                  <select className="input w-auto py-1 text-xs" value={s.metric} onChange={(e) => s.set({ metric: e.target.value })}>
                    {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
                  </select>
                  <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
                    {(['month', 'week'] as const).map((g) => (
                      <button key={g} onClick={() => s.set({ gran: g })}
                        className={`rounded-md px-2.5 py-1 ${s.gran === g ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
                        {g === 'month' ? 'Monthly' : 'Weekly'}
                      </button>
                    ))}
                  </div>
                </div>
              }>
              {trend.isLoading ? <CardSkeleton height="h-72" /> : trend.isError ? (
                <EmptyState title="Could not load the trend" hint={(trend.error as Error).message} />
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={timeRows} margin={{ top: 12, right: 16, left: -8, bottom: 0 }}>
                      <CartesianGrid stroke={GRID} vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={16} />
                      <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit={s.metric === 'attrition_pct' ? '%' : ''} allowDecimals={s.metric === 'attrition_pct'} />
                      <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} formatter={(v: number, n: string) => [s.metric === 'attrition_pct' ? `${Number(v).toFixed(2)}%` : v, n]} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {groups.map((g) => (
                        <Line key={g.key} type="monotone" dataKey={g.key} stroke={g.color} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          {/* Detail table */}
          <Card icon={<Hourglass size={16} />} accent="orange" title="Side by side" subtitle="All metrics for the selected period, plus how long the leavers had stayed.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem]">
                <thead className="border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="th">Metric</th>
                    {groups.map((g) => <th key={g.key} className="th whitespace-nowrap text-right"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.key}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['Total employees', (d: AttritionResult) => num(d.kpis.active)],
                    ['Resigned', (d: AttritionResult) => num(d.kpis.resigned)],
                    ['Attrition %', (d: AttritionResult) => pct(d.kpis.attrition_pct)],
                    ['Avg months worked (leavers)', (d: AttritionResult) => num(d.kpis.avg_months, 1)],
                    ['Median months worked', (d: AttritionResult) => num(d.kpis.median_months, 1)],
                    ...['0-2', '3-6', '7-12', '13-18', '19-24', '24+'].map((b) => [`Leavers with ${b} months tenure`, (d: AttritionResult) => num(d.tenure_buckets.find((x) => x.bucket === b)?.count ?? 0)] as const),
                    ['Top termination reason', (d: AttritionResult) => d.by_reason[0]?.key ?? '-'],
                    ['Top job title among leavers', (d: AttritionResult) => [...d.by_job_title].sort((a, b) => b.resigned - a.resigned)[0]?.key ?? '-'],
                  ] as const).map(([label, fn]) => (
                    <tr key={label} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                      <td className="td text-slate-600 dark:text-slate-300">{label}</td>
                      {groups.map((g) => <td key={g.key} className="td whitespace-nowrap text-right tabular-nums">{g.data ? fn(g.data) : '-'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

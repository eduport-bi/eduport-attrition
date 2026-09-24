import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Building2, GitCompareArrows, LineChart as LineIcon, UserCog, Hourglass, Trash2, CopyPlus } from 'lucide-react';
import { differenceInCalendarDays, subDays } from 'date-fns';
import { toISO } from '../lib/dates';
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

/** One thing being compared, with its own period. */
interface Item { id: string; key: string; preset: DatePreset; start: string; end: string }
const newId = () => Math.random().toString(36).slice(2, 8);

function withPreset(it: Item, preset: DatePreset): Item {
  if (preset === 'custom') return { ...it, preset };
  const r = presetRange(preset);
  return { ...it, preset, start: r.start, end: r.end };
}

/** All choices live in the URL so a comparison can be shared. */
function useCompareState() {
  const [sp, setSp] = useSearchParams();
  const get = (k: string, d: string) => sp.get(k) ?? d;
  const gPreset = get('preset', 'last_3_months') as DatePreset;
  const gDef = presetRange(gPreset === 'custom' ? 'last_3_months' : gPreset);
  const global = { preset: gPreset, start: get('start', gDef.start), end: get('end', gDef.end) };
  let items: Item[] = [];
  try { items = (JSON.parse(sp.get('items') ?? '[]') as Item[]).map((i) => ({ ...i, id: i.id ?? newId() })); } catch { items = []; }
  const state = {
    tab: get('tab', 'dept') as Tab,
    same: get('same', '1') === '1',
    global,
    items,
    gran: get('gran', 'month') as 'month' | 'week',
    metric: get('metric', 'attrition_pct') as Metric,
  };
  type Patch = { tab?: Tab; same?: string; preset?: string; start?: string; end?: string; gran?: string; metric?: string; items?: Item[] };
  const set = (patch: Patch) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      next.delete(k);
      if (k === 'items') { if ((v as Item[]).length) next.set('items', JSON.stringify(v)); }
      else if (v !== undefined && v !== '') next.set(k, v as string);
    }
    setSp(next, { replace: true });
  };
  return { ...state, set };
}

function PeriodControls({ value, onChange, compact = false }: { value: { preset: DatePreset; start: string; end: string }; onChange: (v: { preset: DatePreset; start: string; end: string }) => void; compact?: boolean }) {
  const inp = compact ? 'input py-1 text-xs' : 'input';
  return (
    <div className={`grid gap-2 ${compact ? 'grid-cols-3' : 'sm:grid-cols-3'}`}>
      <div>
        {!compact && <span className="label">Time period</span>}
        <select className={inp} value={value.preset} onChange={(e) => {
          const p = e.target.value as DatePreset;
          if (p === 'custom') onChange({ ...value, preset: p });
          else { const r = presetRange(p); onChange({ preset: p, start: r.start, end: r.end }); }
        }}>
          {PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
        </select>
      </div>
      <div>{!compact && <span className="label">From</span>}<input type="date" className={inp} value={value.start} max={value.end} onChange={(e) => e.target.value && onChange({ preset: 'custom', start: e.target.value, end: value.end })} /></div>
      <div>{!compact && <span className="label">To</span>}<input type="date" className={inp} value={value.end} min={value.start} onChange={(e) => e.target.value && onChange({ preset: 'custom', start: value.start, end: e.target.value })} /></div>
    </div>
  );
}

export function Compare() {
  const s = useCompareState();
  const isMgr = s.tab === 'mgr';
  const noun = isMgr ? 'manager' : 'department';
  const opts = useFilterOptions([], [], { start: s.global.start, end: s.global.end });

  // Effective period per item
  const items: Item[] = useMemo(
    () => s.items.map((it) => (s.same ? { ...it, preset: s.global.preset, start: s.global.start, end: s.global.end } : it)),
    [s.items, s.same, s.global],
  );
  const keys = [...new Set(items.map((i) => i.key))];

  const options = useMemo(() => {
    if (!opts.data) return [];
    return isMgr
      ? opts.data.managers.map((m) => ({ value: m.name, hint: `${m.resigned} resigned · ${m.headcount}` }))
      : opts.data.departments.map((d) => ({ value: d }));
  }, [opts.data, isMgr]);

  const setKeys = (next: string[]) => {
    const kept = s.items.filter((i) => next.includes(i.key));
    const added = next.filter((k) => !s.items.some((i) => i.key === k)).map((k) => ({ id: newId(), key: k, ...s.global }));
    s.set({ items: [...kept, ...added] });
  };
  const setItem = (id: string, v: { preset: DatePreset; start: string; end: string }) =>
    s.set({ items: s.items.map((i) => (i.id === id ? { ...i, ...v } : i)) });
  const removeItem = (id: string) => s.set({ items: s.items.filter((i) => i.id !== id) });
  /** Same department/manager again, pre-filled with the previous period of equal length. */
  const duplicateItem = (id: string) => {
    const src = items.find((i) => i.id === id);
    if (!src) return;
    const len = differenceInCalendarDays(fromISO(src.end)!, fromISO(src.start)!) + 1;
    const end = toISO(subDays(fromISO(src.start)!, 1));
    const start = toISO(subDays(fromISO(src.start)!, len));
    const idx = s.items.findIndex((i) => i.id === id);
    const copy: Item = { id: newId(), key: src.key, preset: 'custom', start, end };
    const next = [...s.items];
    next.splice(idx + 1, 0, copy);
    s.set({ items: next, same: '0' });
  };
  const dupKeys = new Set(items.map((i) => i.key).filter((k, i, a) => a.indexOf(k) !== i));
  const labelOf = (it: Item) => (dupKeys.has(it.key) ? `${it.key} (${format(fromISO(it.start)!, 'MMM yy')} to ${format(fromISO(it.end)!, 'MMM yy')})` : it.key);

  // One get_attrition per item (its own period)
  const groupQueries = useQueries({
    queries: items.map((it) => ({
      queryKey: ['compare-group', s.tab, it.key, it.start, it.end, it.id],
      queryFn: async () =>
        unwrap(await supabase.rpc('get_attrition', {
          p_start: it.start, p_end: it.end,
          p_departments: isMgr ? null : [it.key], p_sub_departments: null, p_managers: isMgr ? [it.key] : null,
          p_tenure_method: 'calendar',
        })) as AttritionResult,
      staleTime: 60_000,
    })),
  });
  // One trend per item
  const trendQueries = useQueries({
    queries: items.map((it) => ({
      queryKey: ['compare-trend', s.tab, it.key, it.start, it.end, s.gran, it.id],
      queryFn: async () =>
        unwrap(await supabase.rpc('get_group_trend', {
          p_start: it.start, p_end: it.end, p_group_by: isMgr ? 'reporting_to' : 'department', p_keys: [it.key], p_granularity: s.gran,
        })) as GroupTrend,
      staleTime: 60_000,
    })),
  });

  const loading = groupQueries.some((q) => q.isLoading);
  const groups = items.map((it, i) => ({ ...it, label: labelOf(it), color: PALETTE[i % PALETTE.length], data: groupQueries[i]?.data, trend: trendQueries[i]?.data }));
  const periodLabel = (it: Item) => `${fmtDate(it.start)} – ${fmtDate(it.end)}`;
  const differentPeriods = !s.same && new Set(items.map((i) => `${i.start}|${i.end}`)).size > 1;

  // Over-time rows: by date when periods match, by position ("Month 1, 2, ...") otherwise
  const timeRows = useMemo(() => {
    const series = groups.map((g) => ({ key: g.id, pts: g.trend?.groups[0]?.series ?? [] }));
    if (!series.some((x) => x.pts.length)) return [];
    if (!differentPeriods) {
      const buckets = [...new Set(series.flatMap((x) => x.pts.map((p) => p.bucket)))].sort();
      return buckets.map((b) => {
        const row: Record<string, string | number> = { label: s.gran === 'month' ? format(fromISO(b)!, 'MMM yy') : format(fromISO(b)!, 'd MMM'), full: b };
        for (const x of series) { const p = x.pts.find((q) => q.bucket === b); row[x.key] = p ? p[s.metric] : 0; }
        return row;
      });
    }
    const n = Math.max(...series.map((x) => x.pts.length));
    return Array.from({ length: n }, (_, i) => {
      const row: Record<string, string | number> = { label: `${s.gran === 'month' ? 'Month' : 'Week'} ${i + 1}`, full: '' };
      for (const x of series) { const p = x.pts[i]; row[x.key] = p ? p[s.metric] : 0; row[`${x.key}__date`] = p ? p.bucket : ''; }
      return row;
    });
  }, [groups, differentPeriods, s.gran, s.metric]);

  const barRows = groups.filter((g) => g.data).map((g) => ({ key: g.id, label: g.label, color: g.color, period: periodLabel(g), ...g.data!.kpis }));
  const bestPct = barRows.length ? Math.min(...barRows.map((r) => r.attrition_pct)) : null;
  const worstPct = barRows.length ? Math.max(...barRows.map((r) => r.attrition_pct)) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold"><GitCompareArrows size={20} className="text-brand-600" /> Compare</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Pick {noun}s, then a period for all of them or a different period for each.</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {([['dept', 'Departments', <Building2 key="d" size={14} />], ['mgr', 'Managers', <UserCog key="m" size={14} />]] as const).map(([key, label, icon]) => (
            <button key={key} onClick={() => s.set({ tab: key, items: [] })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${s.tab === key ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'}`}>
              {icon}{label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="card space-y-3 p-3">
        <div className="grid gap-3 lg:grid-cols-12">
          <MultiSelect className="lg:col-span-5" label={`${isMgr ? 'Managers' : 'Departments'} to compare`} placeholder={`Select ${noun}s...`}
            options={options} value={keys} onChange={setKeys} loading={opts.isLoading} />
          <div className="lg:col-span-7">
            <div className="mb-1 flex items-center justify-between">
              <span className="label mb-0">Period</span>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" className="h-3.5 w-3.5 accent-brand-500" checked={s.same} onChange={(e) => s.set({ same: e.target.checked ? '1' : '0' })} />
                Same period for all
              </label>
            </div>
            <PeriodControls value={s.global} onChange={(v) => s.set({ preset: v.preset, start: v.start, end: v.end })} compact />
          </div>
        </div>

        {s.items.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full min-w-[40rem]">
              <thead className="bg-slate-50 dark:bg-slate-900"><tr><th className="th">{isMgr ? 'Manager' : 'Department'}</th><th className="th">{s.same ? 'Period (shared)' : 'Preset'}</th><th className="th">From</th><th className="th">To</th><th className="th text-right">Another period / remove</th></tr></thead>
              <tbody>
                {s.items.map((it, i) => (
                  <tr key={it.id} className="border-t border-slate-100 dark:border-slate-800/60">
                    <td className="td whitespace-nowrap font-medium"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />{it.key}</td>
                    <td className="td">
                      <select className="input w-44 py-1 text-xs" disabled={s.same} value={s.same ? s.global.preset : it.preset} onChange={(e) => setItem(it.id, withPreset(it, e.target.value as DatePreset))}>
                        {PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
                      </select>
                    </td>
                    <td className="td"><input type="date" className="input w-40 py-1 text-xs" disabled={s.same} value={s.same ? s.global.start : it.start} max={it.end} onChange={(e) => e.target.value && setItem(it.id, { preset: 'custom', start: e.target.value, end: it.end })} /></td>
                    <td className="td"><input type="date" className="input w-40 py-1 text-xs" disabled={s.same} value={s.same ? s.global.end : it.end} min={it.start} onChange={(e) => e.target.value && setItem(it.id, { preset: 'custom', start: it.start, end: e.target.value })} /></td>
                    <td className="td whitespace-nowrap text-right"><button className="mr-2 text-slate-400 hover:text-brand-600" title="Add another period for this one" onClick={() => duplicateItem(it.id)} aria-label="Duplicate"><CopyPlus size={15} /></button><button className="text-slate-400 hover:text-rose-600" onClick={() => removeItem(it.id)} aria-label="Remove"><Trash2 size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {keys.length ? `${keys.length} ${noun}${keys.length === 1 ? '' : 's'} selected${s.same ? ` · ${fmtDate(s.global.start)} to ${fmtDate(s.global.end)}` : ' · each with its own period'}` : `choose at least one ${noun} from the dropdown`}
        </div>
      </div>

      {keys.length === 0 ? (
        <div className="card p-8">
          <EmptyState icon={<GitCompareArrows size={26} />} title={`Select ${noun}s to compare`} hint={`Use the dropdown above. ${isMgr ? 'Managers' : 'Departments'} are listed with the most resignations first.`} />
        </div>
      ) : loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{keys.map((k) => <CardSkeleton key={k} height="h-24" />)}</div>
      ) : (
        <>
          {/* One card per selection */}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => {
              const k = g.data?.kpis;
              const isBest = k && bestPct !== null && k.attrition_pct === bestPct && barRows.length > 1;
              const isWorst = k && worstPct !== null && k.attrition_pct === worstPct && barRows.length > 1 && worstPct !== bestPct;
              return (
                <div key={g.id} className="card relative overflow-hidden p-3" style={{ borderTopColor: g.color, borderTopWidth: 3 }}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />{g.label}</div>
                      <div className="text-[11px] text-slate-500">{periodLabel(g)}</div>
                    </div>
                    {isBest && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">lowest attrition</span>}
                    {isWorst && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] text-rose-700 dark:bg-rose-900/40 dark:text-rose-200">highest attrition</span>}
                  </div>
                  {k ? (
                    <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                      <div><div className="text-xl font-semibold tabular-nums" style={{ color: g.color }}>{pct(k.attrition_pct)}</div><div className="text-[11px] text-slate-500">Attrition</div></div>
                      <div><div className="text-xl font-semibold tabular-nums">{k.resigned}</div><div className="text-[11px] text-slate-500">Resigned</div></div>
                      <div><div className="text-xl font-semibold tabular-nums">{k.active}</div><div className="text-[11px] text-slate-500">Total</div></div>
                    </div>
                  ) : <EmptyState title="No data" />}
                  {k && (
                    <div className="mt-1.5 flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Avg months worked <strong>{num(k.avg_months, 1)}</strong></span>
                      <span>Median <strong>{num(k.median_months, 1)}</strong></span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grid gap-3 xl:grid-cols-5">
            <Card className="xl:col-span-2" icon={isMgr ? <UserCog size={16} /> : <Building2 size={16} />} accent={isMgr ? 'emerald' : 'violet'}
              title={`Attrition % by ${noun}`} subtitle="Label: resigned / total">
              <div style={{ height: Math.max(180, barRows.length * 44 + 30) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barRows} layout="vertical" margin={{ top: 4, right: 90, left: 8, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} horizontal={false} />
                    <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
                    <YAxis type="category" dataKey="label" width={150} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.12)' }}
                      formatter={(v: number, _n, item) => { const r = item.payload as typeof barRows[number]; return [`${Number(v).toFixed(2)}% (${r.resigned} of ${r.active}) · ${r.period}`, 'Attrition']; }} />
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

            <Card className="xl:col-span-3" icon={<LineIcon size={16} />} accent="sky" title={`${METRIC_LABEL[s.metric]} over time`}
              subtitle={differentPeriods ? `${s.gran === 'month' ? 'Monthly' : 'Weekly'} · periods differ, so lines are aligned by position (month 1, 2, ...). Hover for the actual dates.` : `${s.gran === 'month' ? 'Monthly' : 'Weekly'} · ${fmtDate(s.global.start)} – ${fmtDate(s.global.end)}`}
              actions={
                <div className="flex items-center gap-2">
                  <select className="input w-auto py-1 text-xs" value={s.metric} onChange={(e) => s.set({ metric: e.target.value })}>
                    {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
                  </select>
                  <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
                    {(['month', 'week'] as const).map((g) => (
                      <button key={g} onClick={() => s.set({ gran: g })} className={`rounded-md px-2.5 py-1 ${s.gran === g ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
                        {g === 'month' ? 'Monthly' : 'Weekly'}
                      </button>
                    ))}
                  </div>
                </div>
              }>
              {trendQueries.some((q) => q.isLoading) ? <CardSkeleton height="h-56" /> : timeRows.length === 0 ? <EmptyState title="Nothing to plot" /> : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={timeRows} margin={{ top: 12, right: 16, left: -8, bottom: 0 }}>
                      <CartesianGrid stroke={GRID} vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={16} />
                      <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit={s.metric === 'attrition_pct' ? '%' : ''} allowDecimals={s.metric === 'attrition_pct'} />
                      <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }}
                        formatter={(v: number, n: string, item) => {
                          const row = item.payload as Record<string, string | number>;
                          const gid = groups.find((g) => g.label === n)?.id ?? n;
                          const date = differentPeriods && row[`${gid}__date`] ? ` (${s.gran === 'month' ? format(fromISO(String(row[`${gid}__date`]))!, 'MMM yy') : fmtDate(String(row[`${gid}__date`]))})` : '';
                          return [`${s.metric === 'attrition_pct' ? `${Number(v).toFixed(2)}%` : v}${date}`, n];
                        }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {groups.map((g) => (
                        <Line key={g.id} type="monotone" dataKey={g.id} name={g.label} stroke={g.color} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          {/* Detail table */}
          <Card icon={<Hourglass size={16} />} accent="orange" title="Side by side" subtitle="All metrics for each selection and its period, plus how long the leavers had stayed.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem]">
                <thead className="border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="th">Metric</th>
                    {groups.map((g) => (
                      <th key={g.id} className="th whitespace-nowrap text-right">
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.key}
                        <div className="text-[10px] font-normal normal-case tracking-normal text-slate-400">{periodLabel(g)}</div>
                      </th>
                    ))}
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
                      {groups.map((g) => <td key={g.id} className="td whitespace-nowrap text-right tabular-nums">{g.data ? fn(g.data) : '-'}</td>)}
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

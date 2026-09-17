import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { endOfMonth, format, startOfMonth, subMonths } from 'date-fns';
import { ArrowDown, ArrowUp, Building2, GitCompareArrows, LineChart as LineIcon, UserCog } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate, fromISO, toISO } from '../lib/dates';
import { num, pct, truncate } from '../lib/format';
import { Card, CardSkeleton, EmptyState } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { useAttrition, useFilterOptions } from '../hooks/useAttrition';
import type { BreakdownRow, GroupTrend } from '../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';
const A_COLOR = '#94a3b8';
const B_COLOR = '#3b82f6';
const PALETTE = ['#3b82f6', '#f97316', '#10b981', '#8b5cf6', '#ef4444', '#14b8a6', '#ec4899', '#f59e0b', '#6366f1', '#84cc16'];

type Tab = 'dept' | 'mgr' | 'time';
type PairPreset = 'month' | 'quarter' | 'fy' | 'custom';

function fy(now: Date, offset = 0) {
  const y = (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) + offset;
  return { start: `${y}-04-01`, end: `${y + 1}-03-31` };
}

function pairFor(p: PairPreset, now = new Date()) {
  switch (p) {
    case 'month':
      return { a: { start: toISO(startOfMonth(subMonths(now, 1))), end: toISO(endOfMonth(subMonths(now, 1))) },
               b: { start: toISO(startOfMonth(now)), end: toISO(endOfMonth(now)) } };
    case 'quarter':
      return { a: { start: toISO(startOfMonth(subMonths(now, 5))), end: toISO(endOfMonth(subMonths(now, 3))) },
               b: { start: toISO(startOfMonth(subMonths(now, 2))), end: toISO(endOfMonth(now)) } };
    case 'fy':
      return { a: fy(now, -1), b: fy(now, 0) };
    default:
      return null;
  }
}

/** Filter state in the URL so a comparison can be shared. */
function useCompareState() {
  const [sp, setSp] = useSearchParams();
  const get = (k: string, d: string) => sp.get(k) ?? d;
  const preset = get('pair', 'month') as PairPreset;
  const pair = pairFor(preset === 'custom' ? 'month' : preset)!;
  const state = {
    tab: get('tab', 'dept') as Tab,
    preset,
    a: { start: get('as', pair.a.start), end: get('ae', pair.a.end) },
    b: { start: get('bs', pair.b.start), end: get('be', pair.b.end) },
    depts: sp.getAll('dept'),
    gran: get('gran', 'month') as 'month' | 'week',
    metric: get('metric', 'attrition_pct') as 'attrition_pct' | 'resigned' | 'active',
    tStart: get('ts', toISO(startOfMonth(subMonths(new Date(), 5)))),
    tEnd: get('te', toISO(endOfMonth(new Date()))),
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

function PeriodInputs({ label, color, value, onChange }: { label: string; color: string; value: { start: string; end: string }; onChange: (v: { start: string; end: string }) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <span className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />{label}</span>
      <div><span className="label">From</span><input type="date" className="input w-40" value={value.start} max={value.end} onChange={(e) => e.target.value && onChange({ ...value, start: e.target.value })} /></div>
      <div><span className="label">To</span><input type="date" className="input w-40" value={value.end} min={value.start} onChange={(e) => e.target.value && onChange({ ...value, end: e.target.value })} /></div>
    </div>
  );
}

interface Joined { key: string; aA: number; aR: number; aP: number; bA: number; bR: number; bP: number; dR: number; dP: number }

function joinRows(a: BreakdownRow[], b: BreakdownRow[]): Joined[] {
  const m = new Map<string, Joined>();
  const put = (r: BreakdownRow, side: 'a' | 'b') => {
    if (r.key === '(none)') return;
    const j = m.get(r.key) ?? { key: r.key, aA: 0, aR: 0, aP: 0, bA: 0, bR: 0, bP: 0, dR: 0, dP: 0 };
    if (side === 'a') { j.aA = r.active; j.aR = r.resigned; j.aP = r.attrition_pct; }
    else { j.bA = r.active; j.bR = r.resigned; j.bP = r.attrition_pct; }
    m.set(r.key, j);
  };
  a.forEach((r) => put(r, 'a'));
  b.forEach((r) => put(r, 'b'));
  return [...m.values()].map((j) => ({ ...j, dR: j.bR - j.aR, dP: +(j.bP - j.aP).toFixed(2) }));
}

function Delta({ v, unit = '', invert = false }: { v: number; unit?: string; invert?: boolean }) {
  if (v === 0) return <span className="text-slate-400">0{unit}</span>;
  const bad = invert ? v < 0 : v > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${bad ? 'text-rose-600' : 'text-emerald-600'}`}>
      {v > 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}{Math.abs(v)}{unit}
    </span>
  );
}

type SortKey = keyof Joined;

function CompareTable({ rows, keyLabel, aLabel, bLabel }: { rows: Joined[]; keyLabel: string; aLabel: string; bLabel: string }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'dP', dir: 'desc' });
  const sorted = useMemo(() => [...rows].sort((x, y) => {
    const a = x[sort.key], b = y[sort.key];
    const c = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
    return sort.dir === 'asc' ? c : -c;
  }), [rows, sort]);
  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`th cursor-pointer select-none whitespace-nowrap ${cls}`} onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}>
      <span className="inline-flex items-center gap-1">{label}{sort.key === key && (sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</span>
    </th>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem]">
        <thead className="border-b border-slate-200 dark:border-slate-800">
          <tr>
            <th className="th" />
            <th className="th text-center" colSpan={3}><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: A_COLOR }} />{aLabel}</span></th>
            <th className="th text-center" colSpan={3}><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: B_COLOR }} />{bLabel}</span></th>
            <th className="th text-center" colSpan={2}>Change (B − A)</th>
          </tr>
          <tr>
            {th('key', keyLabel)}
            {th('aA', 'Total', 'text-right')}{th('aR', 'Resigned', 'text-right')}{th('aP', 'Attr %', 'text-right')}
            {th('bA', 'Total', 'text-right')}{th('bR', 'Resigned', 'text-right')}{th('bP', 'Attr %', 'text-right')}
            {th('dR', 'Resigned', 'text-right')}{th('dP', 'Attr pts', 'text-right')}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
              <td className="td font-medium">{r.key}</td>
              <td className="td text-right tabular-nums">{r.aA}</td><td className="td text-right tabular-nums">{r.aR}</td><td className="td text-right tabular-nums">{pct(r.aP)}</td>
              <td className="td text-right tabular-nums">{r.bA}</td><td className="td text-right tabular-nums">{r.bR}</td><td className="td text-right tabular-nums">{pct(r.bP)}</td>
              <td className="td text-right tabular-nums"><Delta v={r.dR} /></td>
              <td className="td text-right tabular-nums"><Delta v={r.dP} unit=" pp" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PairedBars({ rows, aLabel, bLabel }: { rows: Joined[]; aLabel: string; bLabel: string }) {
  const data = [...rows].sort((x, y) => y.bP - x.bP || y.bR - x.bR).slice(0, 15);
  if (!data.length) return <EmptyState title="Nothing to compare" />;
  return (
    <div style={{ height: Math.max(240, data.length * 34 + 40) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 32, left: 8, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
          <YAxis type="category" dataKey="key" width={170} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v: string) => truncate(v, 26)} />
          <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.12)' }}
            formatter={(v: number, n: string, item) => {
              const r = item.payload as Joined;
              const side = n === aLabel ? `${r.aR} / ${r.aA}` : `${r.bR} / ${r.bA}`;
              return [`${Number(v).toFixed(2)}%  (${side})`, n];
            }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="aP" name={aLabel} fill={A_COLOR} radius={[0, 4, 4, 0]} maxBarSize={12} />
          <Bar dataKey="bP" name={bLabel} fill={B_COLOR} radius={[0, 4, 4, 0]} maxBarSize={12} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Compare() {
  const s = useCompareState();
  const opts = useFilterOptions([], []);
  const aLabel = `${fmtDate(s.a.start)} – ${fmtDate(s.a.end)}`;
  const bLabel = `${fmtDate(s.b.start)} – ${fmtDate(s.b.end)}`;
  const base = { subDepartments: [], managers: [], tenure: 'calendar' as const };
  const scopeDepts = s.tab === 'mgr' ? s.depts : [];
  const qa = useAttrition({ ...base, start: s.a.start, end: s.a.end, departments: scopeDepts });
  const qb = useAttrition({ ...base, start: s.b.start, end: s.b.end, departments: scopeDepts });

  const trend = useQuery<GroupTrend>({
    queryKey: ['group-trend', s.tStart, s.tEnd, s.depts, s.gran],
    enabled: s.tab === 'time',
    queryFn: async () => unwrap(await supabase.rpc('get_group_trend', {
      p_start: s.tStart, p_end: s.tEnd, p_group_by: 'department', p_keys: s.depts.length ? s.depts : null, p_granularity: s.gran,
    })) as GroupTrend,
    staleTime: 60_000,
  });

  const joined = useMemo(() => {
    if (!qa.data || !qb.data) return [];
    return s.tab === 'mgr' ? joinRows(qa.data.by_manager, qb.data.by_manager) : joinRows(qa.data.by_department, qb.data.by_department);
  }, [qa.data, qb.data, s.tab]);

  const kpiA = qa.data?.kpis;
  const kpiB = qb.data?.kpis;

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'dept', label: 'Departments', icon: <Building2 size={14} /> },
    { key: 'mgr', label: 'Managers', icon: <UserCog size={14} /> },
    { key: 'time', label: 'Over time', icon: <LineIcon size={14} /> },
  ];

  const deptOptions = (opts.data?.departments ?? []).map((d) => ({ value: d }));

  // Over-time chart data: one row per bucket, one column per department
  const timeRows = useMemo(() => {
    if (!trend.data) return [];
    const groups = s.depts.length ? trend.data.groups : trend.data.groups.slice(0, 8);
    return trend.data.buckets.map((b) => {
      const row: Record<string, string | number> = { bucket: b, label: s.gran === 'month' ? format(fromISO(b)!, 'MMM yy') : format(fromISO(b)!, 'd MMM') };
      for (const g of groups) {
        const p = g.series.find((x) => x.bucket === b);
        row[g.key] = p ? p[s.metric] : 0;
      }
      return row;
    });
  }, [trend.data, s.depts, s.gran, s.metric]);
  const timeGroups = trend.data ? (s.depts.length ? trend.data.groups : trend.data.groups.slice(0, 8)) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold"><GitCompareArrows size={20} className="text-brand-600" /> Compare</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Two periods side by side, or one department over time.</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => s.set({ tab: t.key })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${s.tab === t.key ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'}`}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
      </div>

      {s.tab !== 'time' ? (
        <>
          <div className="card space-y-3 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <span className="label">Preset</span>
                <select className="input w-56" value={s.preset} onChange={(e) => {
                  const p = e.target.value as PairPreset;
                  const pr = pairFor(p);
                  s.set(pr ? { pair: p, as: pr.a.start, ae: pr.a.end, bs: pr.b.start, be: pr.b.end } : { pair: p });
                }}>
                  <option value="month">This month vs last month</option>
                  <option value="quarter">Last 3 months vs previous 3</option>
                  <option value="fy">This FY vs last FY</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              {s.tab === 'mgr' && (
                <MultiSelect className="w-64" label="Department (optional)" options={deptOptions} value={s.depts} onChange={(v) => s.set({ dept: v })} loading={opts.isLoading} />
              )}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <PeriodInputs label="Period A" color={A_COLOR} value={s.a} onChange={(v) => s.set({ pair: 'custom', as: v.start, ae: v.end })} />
              <PeriodInputs label="Period B" color={B_COLOR} value={s.b} onChange={(v) => s.set({ pair: 'custom', bs: v.start, be: v.end })} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Total employees', a: kpiA?.active, b: kpiB?.active, fmt: (v?: number) => num(v), unit: '' },
              { label: 'Resigned', a: kpiA?.resigned, b: kpiB?.resigned, fmt: (v?: number) => num(v), unit: '' },
              { label: 'Attrition %', a: kpiA?.attrition_pct, b: kpiB?.attrition_pct, fmt: (v?: number) => pct(v), unit: ' pp' },
            ].map((k) => (
              <div key={k.label} className="card p-4">
                <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{k.label}</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-lg tabular-nums text-slate-500">{k.fmt(k.a)}</span>
                  <span className="text-slate-400">→</span>
                  <span className="text-2xl font-semibold tabular-nums">{k.fmt(k.b)}</span>
                  {k.a !== undefined && k.b !== undefined && <Delta v={+(k.b - k.a).toFixed(2)} unit={k.unit} />}
                </div>
                <div className="text-[11px] text-slate-400">A → B{s.tab === 'mgr' && s.depts.length ? ` · ${s.depts.join(', ')}` : ''}</div>
              </div>
            ))}
          </div>

          {qa.isLoading || qb.isLoading ? (
            <div className="grid gap-4 lg:grid-cols-2"><CardSkeleton /><CardSkeleton /></div>
          ) : (
            <div className="grid gap-4 xl:grid-cols-5">
              <Card className="xl:col-span-2" icon={s.tab === 'mgr' ? <UserCog size={16} /> : <Building2 size={16} />} accent={s.tab === 'mgr' ? 'emerald' : 'violet'}
                title={`Attrition % by ${s.tab === 'mgr' ? 'manager' : 'department'}`} subtitle="Top 15 by period B. Grey = A, blue = B.">
                <PairedBars rows={joined} aLabel="Period A" bLabel="Period B" />
              </Card>
              <Card className="xl:col-span-3" icon={<GitCompareArrows size={16} />} accent="sky" title="Side by side" subtitle="Sorted by change in attrition points. Click a heading to sort. Red = worse, green = better.">
                {joined.length ? <CompareTable rows={joined} keyLabel={s.tab === 'mgr' ? 'Manager' : 'Department'} aLabel={aLabel} bLabel={bLabel} /> : <EmptyState title="Nothing to compare" />}
              </Card>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="card flex flex-wrap items-end gap-3 p-4">
            <MultiSelect className="w-72" label="Departments" placeholder="Top 8 by resignations" options={deptOptions} value={s.depts} onChange={(v) => s.set({ dept: v })} loading={opts.isLoading} />
            <div><span className="label">From</span><input type="date" className="input w-40" value={s.tStart} max={s.tEnd} onChange={(e) => e.target.value && s.set({ ts: e.target.value })} /></div>
            <div><span className="label">To</span><input type="date" className="input w-40" value={s.tEnd} min={s.tStart} onChange={(e) => e.target.value && s.set({ te: e.target.value })} /></div>
            <div>
              <span className="label">Metric</span>
              <select className="input w-44" value={s.metric} onChange={(e) => s.set({ metric: e.target.value })}>
                <option value="attrition_pct">Attrition %</option>
                <option value="resigned">Resigned</option>
                <option value="active">Total employees</option>
              </select>
            </div>
            <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
              {(['month', 'week'] as const).map((g) => (
                <button key={g} onClick={() => s.set({ gran: g })}
                  className={`rounded-md px-3 py-1.5 ${s.gran === g ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
                  {g === 'month' ? 'Monthly' : 'Weekly'}
                </button>
              ))}
            </div>
          </div>

          {trend.isLoading ? (
            <CardSkeleton height="h-80" />
          ) : trend.isError ? (
            <div className="card p-6"><EmptyState title="Could not load" hint={(trend.error as Error).message} /></div>
          ) : !timeRows.length ? (
            <div className="card p-6"><EmptyState title="No data in this range" /></div>
          ) : (
            <>
              <Card icon={<LineIcon size={16} />} accent="sky" title={`${s.metric === 'attrition_pct' ? 'Attrition %' : s.metric === 'resigned' ? 'Resigned' : 'Total employees'} by department`}
                subtitle={`${s.gran === 'month' ? 'Monthly' : 'Weekly'} · ${fmtDate(s.tStart)} – ${fmtDate(s.tEnd)}${s.depts.length ? '' : ' · showing the 8 departments with most resignations; pick departments above to change'}`}>
                <div className="h-96">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={timeRows} margin={{ top: 12, right: 16, left: -8, bottom: 0 }}>
                      <CartesianGrid stroke={GRID} vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={16} />
                      <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit={s.metric === 'attrition_pct' ? '%' : ''} allowDecimals={s.metric === 'attrition_pct'} />
                      <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} formatter={(v: number, n: string) => [s.metric === 'attrition_pct' ? `${Number(v).toFixed(2)}%` : v, n]} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {timeGroups.map((g, i) => (
                        <Line key={g.key} type="monotone" dataKey={g.key} stroke={PALETTE[i % PALETTE.length]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card icon={<Building2 size={16} />} accent="violet" title="Per period" subtitle="Each cell: resigned / total (attrition %)">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-b border-slate-200 dark:border-slate-800">
                      <tr><th className="th">Department</th>{trend.data!.buckets.map((b) => <th key={b} className="th whitespace-nowrap text-right">{s.gran === 'month' ? format(fromISO(b)!, 'MMM yy') : format(fromISO(b)!, 'd MMM')}</th>)}<th className="th text-right">Whole range</th></tr>
                    </thead>
                    <tbody>
                      {timeGroups.map((g, i) => (
                        <tr key={g.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                          <td className="td whitespace-nowrap font-medium"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />{g.key}</td>
                          {g.series.map((p) => (
                            <td key={p.bucket} className="td whitespace-nowrap text-right text-xs tabular-nums" title={`${p.resigned} resigned of ${p.active}`}>
                              {p.resigned}/{p.active} <span className={`${p.attrition_pct >= 10 ? 'text-rose-600' : p.attrition_pct >= 5 ? 'text-amber-600' : 'text-slate-500'}`}>({p.attrition_pct}%)</span>
                            </td>
                          ))}
                          <td className="td whitespace-nowrap text-right text-xs font-medium tabular-nums">
                            {g.total_resigned}/{g.total_active} ({g.total_active ? ((g.total_resigned / g.total_active) * 100).toFixed(2) : '0.00'}%)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}

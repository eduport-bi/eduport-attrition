import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Building2, GitCompareArrows, LineChart as LineIcon, UserCog, Hourglass, Trash2, CopyPlus, Lightbulb, ArrowUp, ArrowDown, Scale } from 'lucide-react';
import { differenceInCalendarDays, subDays } from 'date-fns';
import { toISO } from '../lib/dates';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate, fromISO, presetRange, PRESET_LABELS, type DatePreset } from '../lib/dates';
import { num, pct } from '../lib/format';
import { Card, CardSkeleton, EmptyState } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { useEmployeeIndex, useFilterOptions } from '../hooks/useAttrition';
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
    base: get('base', ''),
  };
  type Patch = { tab?: Tab; same?: string; preset?: string; start?: string; end?: string; gran?: string; metric?: string; base?: string; items?: Item[] };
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

  /** Managers tab: narrow the manager list to these departments (empty = all). */
  const [deptFilter, setDeptFilter] = useState<string[]>([]);

  // Manager -> departments of their team (largest first). Uses the options list when it carries
  // departments, otherwise works it out from the employee list.
  const needIndex = isMgr && !!opts.data && !opts.data.managers.some((m) => m.departments?.length);
  const index = useEmployeeIndex(needIndex);
  const mgrDepts = useMemo(() => {
    const m = new Map<string, string[]>();
    if (!isMgr) return m;
    for (const x of opts.data?.managers ?? []) if (x.departments?.length) m.set(x.name, x.departments);
    if (m.size || !index.data) return m;
    const counts = new Map<string, Map<string, number>>();
    for (const e of index.data) {
      if (!e.reporting_to || !e.department) continue;
      const c = counts.get(e.reporting_to) ?? new Map<string, number>();
      c.set(e.department, (c.get(e.department) ?? 0) + 1);
      counts.set(e.reporting_to, c);
    }
    for (const [name, c] of counts) m.set(name, [...c].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([d]) => d));
    return m;
  }, [opts.data, index.data, isMgr]);

  const options = useMemo(() => {
    if (!opts.data) return [];
    return isMgr
      ? opts.data.managers
          .filter((m) => !deptFilter.length || (mgrDepts.get(m.name) ?? []).some((d) => deptFilter.includes(d)))
          .map((m) => {
            const d = mgrDepts.get(m.name)?.join(', ');
            return { value: m.name, keywords: d, hint: `${d ? `${d} · ` : ''}${m.resigned} resigned · ${m.headcount}` };
          })
      : opts.data.departments.map((d) => ({ value: d }));
  }, [opts.data, isMgr, mgrDepts, deptFilter]);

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
  /** Departments a manager's team sits in: from the options list, else from their own breakdown. */
  const deptsOf = (key: string) => {
    if (!isMgr) return '';
    const known = mgrDepts.get(key);
    if (known) return known.join(', ');
    const rows = groups.find((g) => g.key === key && g.data)?.data?.by_department ?? [];
    return [...rows].sort((x, y) => y.active - x.active).map((r) => r.key).filter(Boolean).join(', ');
  };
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

  // ---------- Comparison analysis ----------
  const withData = groups.filter((g) => g.data);
  const baseId = withData.some((g) => g.id === s.base) ? s.base : withData[0]?.id ?? '';
  const base = withData.find((g) => g.id === baseId);
  const bk = base?.data?.kpis;
  const delta = (g: typeof groups[number]) => {
    const k = g.data?.kpis;
    if (!k || !bk || g.id === baseId) return null;
    return {
      pp: +(k.attrition_pct - bk.attrition_pct).toFixed(2),
      resigned: k.resigned - bk.resigned,
      active: k.active - bk.active,
      avg: k.avg_months !== null && bk.avg_months !== null ? +(k.avg_months - bk.avg_months).toFixed(1) : null,
      ratio: bk.attrition_pct > 0 ? +(k.attrition_pct / bk.attrition_pct).toFixed(2) : null,
    };
  };
  const earlyShare = (g: typeof groups[number]) => {
    const t = g.data!.kpis.resigned || 0;
    if (!t) return null;
    const early = ['0-2', '3-6'].reduce((a, b) => a + (g.data!.tenure_buckets.find((x) => x.bucket === b)?.count ?? 0), 0);
    return +((early / t) * 100).toFixed(0);
  };
  // Plain-language findings
  const findings: { text: string; tone: 'bad' | 'good' | 'info' }[] = [];
  if (withData.length >= 2) {
    const sorted = [...withData].sort((a, b) => b.data!.kpis.attrition_pct - a.data!.kpis.attrition_pct);
    const hi = sorted[0], lo = sorted[sorted.length - 1];
    const gap = +(hi.data!.kpis.attrition_pct - lo.data!.kpis.attrition_pct).toFixed(2);
    const times = lo.data!.kpis.attrition_pct > 0 ? (hi.data!.kpis.attrition_pct / lo.data!.kpis.attrition_pct).toFixed(1) : null;
    findings.push({ tone: 'bad', text: `${hi.label} has the highest attrition at ${pct(hi.data!.kpis.attrition_pct)} (${hi.data!.kpis.resigned} of ${hi.data!.kpis.active}), ${gap} points above ${lo.label} at ${pct(lo.data!.kpis.attrition_pct)}${times ? `, about ${times}x` : ''}.` });
    const most = [...withData].sort((a, b) => b.data!.kpis.resigned - a.data!.kpis.resigned)[0];
    if (most.id !== hi.id) findings.push({ tone: 'info', text: `${most.label} lost the most people in absolute terms (${most.data!.kpis.resigned}), even though its rate is ${pct(most.data!.kpis.attrition_pct)}.` });
    const withAvg = withData.filter((g) => g.data!.kpis.avg_months !== null && g.data!.kpis.resigned > 0);
    if (withAvg.length >= 2) {
      const short = [...withAvg].sort((a, b) => a.data!.kpis.avg_months! - b.data!.kpis.avg_months!)[0];
      const long = [...withAvg].sort((a, b) => b.data!.kpis.avg_months! - a.data!.kpis.avg_months!)[0];
      if (short.id !== long.id) findings.push({ tone: 'info', text: `Leavers from ${short.label} stayed the shortest (${num(short.data!.kpis.avg_months, 1)} months on average) versus ${num(long.data!.kpis.avg_months, 1)} for ${long.label}.` });
    }
    const early = withData.map((g) => ({ g, share: earlyShare(g) })).filter((x) => x.share !== null).sort((a, b) => b.share! - a.share!);
    if (early.length && early[0].share! >= 50) findings.push({ tone: 'bad', text: `In ${early[0].g.label}, ${early[0].share}% of leavers left within their first 6 months, pointing at hiring or onboarding rather than long-term retention.` });
    // Same department/manager across periods
    const byKey = new Map<string, typeof withData>();
    for (const g of withData) byKey.set(g.key, [...(byKey.get(g.key) ?? []), g]);
    for (const [key, gs] of byKey) {
      if (gs.length < 2) continue;
      const seq = [...gs].sort((a, b) => a.start.localeCompare(b.start));
      const first = seq[0], last = seq[seq.length - 1];
      const d = +(last.data!.kpis.attrition_pct - first.data!.kpis.attrition_pct).toFixed(2);
      findings.push({
        tone: d > 0 ? 'bad' : d < 0 ? 'good' : 'info',
        text: `${key}: attrition ${d > 0 ? 'rose' : d < 0 ? 'fell' : 'was unchanged'} from ${pct(first.data!.kpis.attrition_pct)} (${periodLabel(first)}) to ${pct(last.data!.kpis.attrition_pct)} (${periodLabel(last)})${d !== 0 ? `, ${d > 0 ? '+' : ''}${d} points; resigned ${first.data!.kpis.resigned} to ${last.data!.kpis.resigned}` : ''}.`,
      });
    }
    const term = withData.map((g) => ({ g, share: g.data!.leavers.length ? (g.data!.leavers.filter((l) => /terminat/i.test(l.termination_type ?? '')).length / g.data!.leavers.length) * 100 : 0 })).sort((a, b) => b.share - a.share)[0];
    if (term && term.share >= 30) findings.push({ tone: 'info', text: `${term.g.label}: ${term.share.toFixed(0)}% of exits were terminations rather than resignations.` });
  }
  const DeltaChip = ({ v, unit = '', invert = false, dp = 0 }: { v: number | null; unit?: string; invert?: boolean; dp?: number }) => {
    if (v === null) return null;
    if (v === 0) return <span className="text-slate-400">same as baseline</span>;
    const bad = invert ? v < 0 : v > 0;
    return <span className={`inline-flex items-center gap-0.5 font-medium ${bad ? 'text-rose-600' : 'text-emerald-600'}`}>{v > 0 ? <ArrowUp size={11} /> : <ArrowDown size={11} />}{Math.abs(v).toFixed(dp)}{unit} vs baseline</span>;
  };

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
          <div className={`lg:col-span-5 ${isMgr ? 'grid gap-3 sm:grid-cols-2' : ''}`}>
            {isMgr && (
              <MultiSelect label="Department" placeholder="All departments"
                options={(opts.data?.departments ?? []).map((d) => ({ value: d }))} value={deptFilter} onChange={setDeptFilter} loading={opts.isLoading} />
            )}
            <MultiSelect label={`${isMgr ? 'Managers' : 'Departments'} to compare`} placeholder={`Select ${noun}s...`}
              options={options} value={keys} onChange={setKeys} loading={opts.isLoading} />
          </div>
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
                    <td className="td whitespace-nowrap font-medium"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />{it.key}{deptsOf(it.key) && <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">{deptsOf(it.key)}</span>}</td>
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
          {/* Baseline picker */}
          {withData.length >= 2 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Scale size={14} className="text-brand-600" /> Compare everything against
              <select className="input w-auto py-1 text-xs" value={baseId} onChange={(e) => s.set({ base: e.target.value })}>
                {withData.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
              <span className="text-slate-400">(the baseline)</span>
            </div>
          )}

          {/* One card per selection, with differences from the baseline */}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => {
              const k = g.data?.kpis;
              const dl = delta(g);
              const isBase = g.id === baseId && withData.length >= 2;
              const isBest = k && bestPct !== null && k.attrition_pct === bestPct && barRows.length > 1;
              const isWorst = k && worstPct !== null && k.attrition_pct === worstPct && barRows.length > 1 && worstPct !== bestPct;
              return (
                <div key={g.id} className={`card relative overflow-hidden p-3 ${isBase ? 'ring-2 ring-brand-400' : ''}`} style={{ borderTopColor: g.color, borderTopWidth: 3 }}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />{g.label}</div>
                      {deptsOf(g.key) && <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">{deptsOf(g.key)}</div>}
                      <div className="text-[11px] text-slate-500">{periodLabel(g)}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {isBase && <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[11px] text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">baseline</span>}
                      {isBest && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">lowest attrition</span>}
                      {isWorst && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] text-rose-700 dark:bg-rose-900/40 dark:text-rose-200">highest attrition</span>}
                    </div>
                  </div>
                  {k ? (
                    <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                      <div><div className="text-xl font-semibold tabular-nums" style={{ color: g.color }}>{pct(k.attrition_pct)}</div><div className="text-[11px] text-slate-500">Attrition</div>{dl && <div className="text-[11px]"><DeltaChip v={dl.pp} unit=" pp" dp={2} /></div>}</div>
                      <div><div className="text-xl font-semibold tabular-nums">{k.resigned}</div><div className="text-[11px] text-slate-500">Resigned</div>{dl && <div className="text-[11px]"><DeltaChip v={dl.resigned} /></div>}</div>
                      <div><div className="text-xl font-semibold tabular-nums">{k.active}</div><div className="text-[11px] text-slate-500">Total</div></div>
                    </div>
                  ) : <EmptyState title="No data" />}
                  {k && (
                    <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Avg months worked <strong>{num(k.avg_months, 1)}</strong> {dl && dl.avg !== null && <DeltaChip v={dl.avg} unit=" mo" invert dp={1} />}</span>
                      <span>Left within 6 months <strong>{earlyShare(g) ?? '-'}%</strong></span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {findings.length > 0 && (
            <Card icon={<Lightbulb size={16} />} accent="amber" title="What the comparison says" subtitle="Generated from the numbers below. Red = worse, green = better.">
              <ul className="space-y-1.5">
                {findings.map((fi, i) => (
                  <li key={i} className={`flex items-start gap-2 rounded-lg px-3 py-1.5 text-sm ${fi.tone === 'bad' ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200' : fi.tone === 'good' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200' : 'bg-slate-50 text-slate-700 dark:bg-slate-800/60 dark:text-slate-200'}`}>
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current" />{fi.text}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {withData.length >= 2 && (<>
            <div className="grid gap-3 xl:grid-cols-2">
              {/* 1. Attrition rate, everyone from zero, with the gap to the baseline in words */}
              <Card icon={<Scale size={16} />} accent="rose" title="Attrition rate" subtitle={`Resigned as a share of total. Compared with ${base?.label ?? 'the baseline'}.`}>
                <div className="space-y-2.5">
                  {withData.map((g) => {
                    const k = g.data!.kpis;
                    const dl = delta(g);
                    const maxPct = Math.max(...withData.map((x) => x.data!.kpis.attrition_pct), 1);
                    return (
                      <div key={g.id}>
                        <div className="mb-0.5 flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium"><span className="h-2 w-2 rounded-full" style={{ background: g.color }} />{g.label}{g.id === baseId && <span className="text-[10px] text-slate-400">(baseline)</span>}</span>
                          <span className="tabular-nums font-semibold">{pct(k.attrition_pct)} <span className="font-normal text-slate-400">({k.resigned} of {k.active})</span></span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div className="h-full rounded-full" style={{ width: `${(k.attrition_pct / maxPct) * 100}%`, background: g.color }} />
                        </div>
                        {dl && (
                          <div className={`mt-0.5 text-[11px] ${dl.pp > 0 ? 'text-rose-600' : dl.pp < 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                            {dl.pp === 0 ? `Same as ${base?.label}` : `${Math.abs(dl.pp).toFixed(1)} points ${dl.pp > 0 ? 'higher' : 'lower'} than ${base?.label}`}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>

              {/* 3. Exit types as plain counts */}
              <Card icon={<GitCompareArrows size={16} />} accent="violet" title="How they left" subtitle="Resignations, terminations and exits with no type recorded yet in icku.">
                <table className="w-full">
                  <thead className="border-b border-slate-200 dark:border-slate-800">
                    <tr><th className="th">Selection</th><th className="th text-right">Resigned</th><th className="th text-right">Terminated</th><th className="th text-right">Other / not recorded</th></tr>
                  </thead>
                  <tbody>
                    {withData.map((g) => {
                      const ls = g.data!.leavers;
                      const res = ls.filter((l) => /resign/i.test(l.termination_type ?? '')).length;
                      const term = ls.filter((l) => /terminat/i.test(l.termination_type ?? '')).length;
                      const other = ls.length - res - term;
                      const p = (n: number) => (ls.length ? ` (${Math.round((n / ls.length) * 100)}%)` : '');
                      return (
                        <tr key={g.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                          <td className="td whitespace-nowrap font-medium"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.label}</td>
                          <td className="td text-right tabular-nums">{res}<span className="text-slate-400">{p(res)}</span></td>
                          <td className="td text-right tabular-nums">{term}<span className="text-slate-400">{p(term)}</span></td>
                          <td className="td text-right tabular-nums">{other}<span className="text-slate-400">{p(other)}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            </div>
          </>)}

          <div className="grid gap-3 xl:grid-cols-5">
              {/* 2. Tenure split of the leavers, as a plain table */}
              <Card className="xl:col-span-2" icon={<Hourglass size={16} />} accent="orange" title="How long the leavers had stayed" subtitle="Number of leavers by months worked, with the share of that selection's leavers. Darkest cell = most common.">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="th">Selection</th>
                        {['0-2', '3-6', '7-12', '13-18', '19-24', '24+'].map((b) => <th key={b} className="th whitespace-nowrap text-center">{b} months</th>)}
                        <th className="th whitespace-nowrap text-right">Under 6 mo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {withData.map((g) => {
                        const total = g.data!.kpis.resigned || 0;
                        const counts = ['0-2', '3-6', '7-12', '13-18', '19-24', '24+'].map((b) => g.data!.tenure_buckets.find((x) => x.bucket === b)?.count ?? 0);
                        const maxC = Math.max(...counts, 1);
                        const share = earlyShare(g);
                        return (
                          <tr key={g.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                            <td className="td whitespace-nowrap font-medium"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.label}<div className="text-[10px] font-normal text-slate-400">{total} leavers</div></td>
                            {counts.map((c, k) => (
                              <td key={k} className="td text-center tabular-nums" style={{ background: c ? `rgba(242, 107, 33, ${0.08 + (c / maxC) * 0.32})` : undefined }}>
                                <div className={c === maxC && c > 0 ? 'font-semibold' : ''}>{c}</div>
                                <div className="text-[10px] text-slate-500">{total ? Math.round((c / total) * 100) : 0}%</div>
                              </td>
                            ))}
                            <td className={`td text-right tabular-nums font-semibold ${(share ?? 0) >= 50 ? 'text-rose-600' : (share ?? 0) >= 30 ? 'text-amber-600' : 'text-emerald-600'}`}>{share === null ? '-' : `${share}%`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Average months worked: {withData.map((g) => `${g.label} ${num(g.data!.kpis.avg_months, 1)}`).join(' · ')}.</p>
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
          <Card icon={<Hourglass size={16} />} accent="orange" title="Side by side" subtitle="Headline numbers. Green = best, red = worst, small text = difference from the baseline.">
            <div className="overflow-x-auto">
              <table className="w-full table-fixed"><colgroup><col className="w-64" />{groups.map((g) => <col key={g.id} />)}</colgroup>
                <thead className="border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="th">Metric</th>
                    {groups.map((g) => (
                      <th key={g.id} className="th whitespace-nowrap text-right align-bottom">
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.key}
                        <div className="text-[10px] font-normal normal-case tracking-normal text-slate-400">{periodLabel(g)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['Total employees', (d: AttritionResult) => d.kpis.active, 'n', 'none'],
                    ['Resigned', (d: AttritionResult) => d.kpis.resigned, 'n', 'low'],
                    ['Attrition %', (d: AttritionResult) => d.kpis.attrition_pct, 'pct', 'low'],
                    ['Avg months worked (leavers)', (d: AttritionResult) => d.kpis.avg_months, 'n1', 'high'],
                    ['Median months worked', (d: AttritionResult) => d.kpis.median_months, 'n1', 'high'],
                    ['Left within 6 months (% of leavers)', (d: AttritionResult) => { const t = d.kpis.resigned || 0; return t ? +((['0-2', '3-6'].reduce((a, b) => a + (d.tenure_buckets.find((x) => x.bucket === b)?.count ?? 0), 0) / t) * 100).toFixed(0) : null; }, 'pct0', 'low'],
                    ['Top termination reason', (d: AttritionResult) => d.by_reason[0]?.key ?? '-', 's', 'none'],
                    ['Top job title among leavers', (d: AttritionResult) => [...d.by_job_title].sort((a, b) => b.resigned - a.resigned)[0]?.key ?? '-', 's', 'none'],
                  ] as const).map(([label, fn, kind, better]) => {
                    const vals = groups.map((g) => (g.data ? fn(g.data) : null));
                    const nums = vals.filter((v): v is number => typeof v === 'number');
                    const mn = nums.length ? Math.min(...nums) : null, mx = nums.length ? Math.max(...nums) : null;
                    const baseVal = base ? fn(base.data!) : null;
                    const fmt = (v: number | string | null) => v === null ? '-' : kind === 'pct' ? pct(v as number) : kind === 'pct0' ? `${v}%` : kind === 'n1' ? num(v as number, 1) : kind === 'n' ? num(v as number) : String(v);
                    return (
                      <tr key={label} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                        <td className="td py-1 text-xs text-slate-600 dark:text-slate-300">{label}</td>
                        {groups.map((g, i) => {
                          const v = vals[i];
                          let tone = '';
                          if (typeof v === 'number' && better !== 'none' && nums.length > 1 && mn !== mx) {
                            const isBest = better === 'low' ? v === mn : v === mx;
                            const isWorst = better === 'low' ? v === mx : v === mn;
                            tone = isBest ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200' : isWorst ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200' : '';
                          }
                          const dv = typeof v === 'number' && typeof baseVal === 'number' && g.id !== baseId && withData.length >= 2 ? +(v - baseVal).toFixed(kind === 'pct' ? 2 : 1) : null;
                          return (
                            <td key={g.id} className={`td whitespace-nowrap py-1 text-right text-xs tabular-nums ${tone}`}>
                              {fmt(v)}
                              {dv !== null && dv !== 0 && <div className="text-[10px] opacity-70">{dv > 0 ? '+' : ''}{dv}{kind === 'pct' ? ' pp' : ''} vs base</div>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

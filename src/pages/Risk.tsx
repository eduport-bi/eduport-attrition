import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Brain, Building2, Download, Search, ShieldAlert, UserCog, Target, X } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { fmtDate } from '../lib/dates';
import { num } from '../lib/format';
import { downloadCsv } from '../lib/csv';
import { Card, EmptyState, Skeleton } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { EmployeeProfile } from '../components/EmployeeProfile';
import { useFilters } from '../hooks/useFilters';
import type { RiskData, RiskEmployee, RiskGroup } from '../lib/types';

const BAND: Record<string, { chip: string; bar: string }> = {
  High: { chip: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-200', bar: '#ef4444' },
  Medium: { chip: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200', bar: '#f59e0b' },
  Low: { chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200', bar: '#10b981' },
};
const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

function Tile({ label, value, sub, tone, icon, onClick, active }: { label: string; value: React.ReactNode; sub?: string; tone: string; icon: React.ReactNode; onClick?: () => void; active?: boolean }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp type={onClick ? 'button' : undefined} onClick={onClick}
      className={`card relative overflow-hidden p-4 text-left ${tone} ${onClick ? 'transition hover:-translate-y-0.5 hover:shadow-md' : ''} ${active ? 'ring-2 ring-brand-500' : ''}`}>
      <div className="flex items-start justify-between">
        <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/60 dark:bg-slate-900/40">{icon}</span>
      </div>
      <div className="mt-1 text-3xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-slate-500 dark:text-slate-400">{sub}</div>}
    </Comp>
  );
}

function GroupChart({ title, icon, accent, rows, onSelect, selected = [] }: {
  title: string; icon: React.ReactNode; accent: 'violet' | 'emerald'; rows: RiskGroup[]; onSelect?: (key: string) => void; selected?: string[];
}) {
  // Both bars drawn on the same row from zero: the larger value behind, the smaller in front.
  const data = rows
    .filter((r) => r.high + r.medium > 0)
    .slice(0, 15)
    .map((r) => ({ ...r, big: Math.max(r.high, r.medium), small: Math.min(r.high, r.medium), bigIsHigh: r.high >= r.medium }));
  const click = (d: unknown) => {
    const row = d as { key?: string };
    if (onSelect && row?.key) onSelect(row.key);
  };
  const dim = (key: string) => (selected.length && !selected.includes(key) ? 0.35 : 1);
  const BAR = 14;
  return (
    <Card icon={icon} accent={accent} title={title} subtitle="Red: high risk, amber: medium risk, both measured from zero on the same row. Top 15. Click a bar to filter the list below.">
      {data.length === 0 ? (
        <EmptyState title="No medium or high risk here" />
      ) : (
        <div style={{ height: Math.max(220, data.length * 30 + 40) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" barGap={-BAR} margin={{ top: 4, right: 56, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="key" width={160} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                content={({ active, payload, label }) => {
                  const r = active && payload && payload.length ? (payload[0].payload as RiskGroup) : null;
                  if (!r) return null;
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                      <div className="mb-1 font-medium">{label}</div>
                      <div style={{ color: BAND.High.bar }}>High: {r.high} of {r.headcount}</div>
                      <div style={{ color: BAND.Medium.bar }}>Medium: {r.medium} of {r.headcount}</div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} payload={[{ value: 'High', type: 'square', color: BAND.High.bar }, { value: 'Medium', type: 'square', color: BAND.Medium.bar }]} />
              {/* Back bar: the larger of the two */}
              <Bar dataKey="big" barSize={BAR} radius={[0, 4, 4, 0]} cursor={onSelect ? 'pointer' : undefined} onClick={click} isAnimationActive={false}>
                {data.map((d) => <Cell key={d.key} fill={d.bigIsHigh ? BAND.High.bar : BAND.Medium.bar} opacity={dim(d.key)} />)}
                <LabelList dataKey="big" position="right" content={(p) => {
                  const { x, y, width, height, index } = p as { x: number; y: number; width: number; height: number; index: number };
                  const d = data[index]; if (!d) return null;
                  return (
                    <text x={x + width + 6} y={y + height / 2} dy={4} fontSize={11} fontWeight={600}>
                      <tspan fill={BAND.High.bar}>{d.high}</tspan>
                      <tspan fill={AXIS}> / </tspan>
                      <tspan fill={BAND.Medium.bar}>{d.medium}</tspan>
                    </text>
                  );
                }} />
              </Bar>
              {/* Front bar: the smaller of the two, drawn over the same row */}
              <Bar dataKey="small" barSize={BAR} radius={[0, 4, 4, 0]} cursor={onSelect ? 'pointer' : undefined} onClick={click} isAnimationActive={false}>
                {data.map((d) => <Cell key={d.key} fill={d.bigIsHigh ? BAND.Medium.bar : BAND.High.bar} opacity={dim(d.key)} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

/** Side panel listing only the employees in one risk band. */
function RiskListDrawer({ band, rows, onClose, onPick }: { band: string | null; rows: RiskEmployee[]; onClose: () => void; onPick: (emp: string) => void }) {
  const [q, setQ] = useState('');
  if (!band) return null;
  const s = q.trim().toLowerCase();
  const list = s ? rows.filter((e) => [e.employee_number, e.full_name, e.job_title, e.department, e.reporting_to].some((v) => v && v.toLowerCase().includes(s))) : rows;
  const exportCsv = () =>
    downloadCsv(`${band.toLowerCase()}_risk_employees.csv`, list.map((e) => ({
      'Employee Number': e.employee_number, 'Full Name': e.full_name, 'Department': e.department, 'Job Title': e.job_title,
      'Reporting To': e.reporting_to, 'Risk Score': e.risk_score, 'Risk Band': e.risk_band,
      'Top Factors': e.top_factors.map((f) => `${f.direction === 'up' ? '+' : '-'} ${f.feature}`).join('; '),
    })));
  return (
    createPortal(
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-4xl flex-col bg-white shadow-2xl animate-slide-in-right lg:rounded-l-3xl dark:bg-slate-900">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="mr-auto">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <span className={`rounded-full px-2 py-0.5 text-xs ${BAND[band].chip}`}>{band}</span> risk employees
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{list.length} employee{list.length === 1 ? '' : 's'} · click a row for the full profile</p>
          </div>
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute left-2 top-2.5 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." className="input w-44 py-1.5 pl-7 text-xs" autoFocus />
          </label>
          <button className="btn-secondary py-1.5 text-xs" onClick={exportCsv} disabled={!list.length}><Download size={14} /> CSV</button>
          <button className="btn-secondary px-2 py-1.5" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>
        <div className="flex-1 overflow-auto">
          {list.length === 0 ? <EmptyState title="No employees" /> : (
            <table className="w-full min-w-[56rem]">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950">
                <tr><th className="th">Employee</th><th className="th">Department</th><th className="th">Manager</th><th className="th">Score</th><th className="th">Why</th></tr>
              </thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.employee_number} onClick={() => onPick(e.employee_number)} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/60">
                    <td className="td"><div className="font-medium">{e.full_name}</div><div className="text-xs text-slate-500">{e.employee_number} · {e.job_title}</div></td>
                    <td className="td whitespace-nowrap">{e.department}</td>
                    <td className="td whitespace-nowrap">{e.reporting_to}</td>
                    <td className="td whitespace-nowrap tabular-nums font-semibold" style={{ color: BAND[e.risk_band].bar }}>{num(e.risk_score, 0)}</td>
                    <td className="td">
                      <div className="flex flex-wrap gap-1">
                        {e.top_factors.slice(0, 3).map((f, i) => (
                          <span key={i} className={`rounded-md px-1.5 py-0.5 text-[11px] ${f.direction === 'up' ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-200' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200'}`}>
                            {f.direction === 'up' ? '▲' : '▼'} {f.feature}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </div>, document.body)
  );
}

export function Risk() {
  const { filters } = useFilters();
  const [q, setQ] = useState('');
  const [bands, setBands] = useState<string[]>(['High', 'Medium']);
  const [depts, setDepts] = useState<string[]>([]);
  const [mgrs, setMgrs] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<'High' | 'Medium' | null>(null);
  const toggleIn =(list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const [showAll, setShowAll] = useState(false);

  const data = useQuery<RiskData | null>({
    queryKey: ['attrition-risk'],
    queryFn: async () => (unwrap(await supabase.rpc('get_attrition_risk')) as RiskData | null),
    staleTime: 5 * 60_000,
  });

  const d = data.data;
  const run = d?.run;
  const deptOptions = useMemo(() => [...new Set((d?.employees ?? []).map((e) => e.department ?? '(none)'))].sort(), [d]);
  const mgrOptions = useMemo(() => [...new Set((d?.employees ?? []).map((e) => e.reporting_to ?? '(none)'))].sort(), [d]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (d?.employees ?? []).filter(
      (e) =>
        (bands.length === 0 || bands.includes(e.risk_band)) &&
        (depts.length === 0 || depts.includes(e.department ?? '(none)')) &&
        (mgrs.length === 0 || mgrs.includes(e.reporting_to ?? '(none)')) &&
        (!s || [e.employee_number, e.full_name, e.job_title, e.department, e.reporting_to].some((v) => v && v.toLowerCase().includes(s))),
    );
  }, [d, q, bands, depts, mgrs]);
  const visible = showAll ? rows : rows.slice(0, 50);

  const exportCsv = () =>
    downloadCsv(`attrition_risk_${run?.as_of ?? 'latest'}.csv`, rows.map((e) => ({
      'Employee Number': e.employee_number, 'Full Name': e.full_name, 'Department': e.department, 'Sub Department': e.sub_department,
      'Job Title': e.job_title, 'Reporting To': e.reporting_to, 'Date Joined': e.date_joined,
      'Risk Score': e.risk_score, 'Risk Band': e.risk_band, 'Previous Score': e.prev_score,
      'Top Factors': e.top_factors.map((f) => `${f.direction === 'up' ? '+' : '-'} ${f.feature}${f.value !== null ? ` (${f.value})` : ''}`).join('; '),
    })));

  if (data.isLoading) {
    return <div className="grid gap-4 md:grid-cols-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28 w-full" />)}</div>;
  }
  if (data.isError) {
    return <div className="card p-6"><EmptyState icon={<AlertTriangle size={26} />} title="Could not load risk data" hint={(data.error as Error).message} /></div>;
  }
  if (!d || !run) {
    return (
      <div className="card p-8">
        <EmptyState
          icon={<Brain size={26} />}
          title="No predictions yet"
          hint="The model runs daily at 10:00 IST on GitHub Actions (or trigger it manually in the repo's Actions tab). Once the first run finishes, this page fills in."
        />
      </div>
    );
  }

  const high = d.employees.filter((e) => e.risk_band === 'High').length;
  const medium = d.employees.filter((e) => e.risk_band === 'Medium').length;
  const newlyHigh = d.employees.filter((e) => e.risk_band === 'High' && e.prev_band && e.prev_band !== 'High').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold"><ShieldAlert size={20} className="text-rose-500" /> Resignation risk</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Predicted chance of resigning within the next {run.horizon_days} days · scored {fmtDate(run.as_of)} · model {run.model_version}
          </p>
        </div>
        <span className="rounded-md bg-amber-50 px-2.5 py-1 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Indicative only. Use as a prompt for a conversation, not as a decision.
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="High risk" value={high} sub={`${newlyHigh} newly high since ${d.previous_as_of ? fmtDate(d.previous_as_of) : 'last run'} · click to list`}
          tone="bg-rose-50 dark:bg-rose-950/30" icon={<ShieldAlert size={18} className="text-rose-600" />} onClick={() => setPanel('High')} />
        <Tile label="Medium risk" value={medium} sub={`of ${d.employees.length} current employees · click to list`}
          tone="bg-amber-50 dark:bg-amber-950/30" icon={<AlertTriangle size={18} className="text-amber-600" />} onClick={() => setPanel('Medium')} />
        <Tile label="Model accuracy (AUC)" value={run.val_auc === null ? '-' : num(run.val_auc, 2)}
          sub="1.0 = perfect, 0.5 = coin toss, on held-out weeks" tone="bg-sky-50 dark:bg-sky-950/30" icon={<Target size={18} className="text-sky-600" />} />
        <Tile label="Hit rate in top 10%" value={run.val_precision_top10 === null ? '-' : `${num(run.val_precision_top10 * 100, 0)}%`}
          sub={`caught ${run.val_recall_top10 === null ? '-' : num(run.val_recall_top10 * 100, 0)}% of leavers · trained on ${run.train_positives ?? '-'} exits`}
          tone="bg-violet-50 dark:bg-violet-950/30" icon={<Brain size={18} className="text-violet-600" />} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <GroupChart title="Risk by department" icon={<Building2 size={16} />} accent="violet" rows={d.by_department}
          selected={depts} onSelect={(k) => setDepts(toggleIn(depts, k))} />
        <GroupChart title="Risk by manager" icon={<UserCog size={16} />} accent="emerald" rows={d.by_manager}
          selected={mgrs} onSelect={(k) => setMgrs(toggleIn(mgrs, k))} />
      </div>

      <Card
        icon={<ShieldAlert size={16} />}
        accent="rose"
        title={`Employees (${rows.length})`}
        subtitle="Highest risk first. Click a row for the employee's full profile and leave history."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelect label="" placeholder="All bands" className="w-36" options={['High', 'Medium', 'Low'].map((b) => ({ value: b }))} value={bands} onChange={setBands} />
            <MultiSelect label="" placeholder="All departments" className="w-48" options={deptOptions.map((x) => ({ value: x }))} value={depts} onChange={setDepts} />
            <MultiSelect label="" placeholder="All managers" className="w-44" options={mgrOptions.map((x) => ({ value: x }))} value={mgrs} onChange={setMgrs} />
            <label className="relative">
              <Search size={14} className="pointer-events-none absolute left-2 top-2.5 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." className="input w-44 py-1.5 pl-7 text-xs" />
            </label>
            <button className="btn-secondary py-1.5 text-xs" onClick={exportCsv} disabled={!rows.length}><Download size={14} /> CSV</button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState title="No employees match" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem]">
              <thead className="border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="th">Employee</th><th className="th">Department</th><th className="th">Manager</th>
                  <th className="th">Risk</th><th className="th">Change</th><th className="th">Why (top factors)</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((e) => (
                  <tr key={e.employee_number} onClick={() => setSelected(e.employee_number)}
                    className="cursor-pointer border-b border-slate-100 hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/60">
                    <td className="td">
                      <div className="font-medium">{e.full_name}</div>
                      <div className="text-xs text-slate-500">{e.employee_number} · {e.job_title} · joined {fmtDate(e.date_joined)}</div>
                    </td>
                    <td className="td whitespace-nowrap">{e.department}<div className="text-xs text-slate-500">{e.sub_department}</div></td>
                    <td className="td whitespace-nowrap">{e.reporting_to}</td>
                    <td className="td whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="inline-block h-2 w-20 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                          <span className="block h-full" style={{ width: `${e.risk_score}%`, background: BAND[e.risk_band].bar }} />
                        </span>
                        <span className="w-10 text-right tabular-nums font-semibold">{num(e.risk_score, 0)}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${BAND[e.risk_band].chip}`}>{e.risk_band}</span>
                      </div>
                    </td>
                    <td className="td whitespace-nowrap text-xs tabular-nums">
                      {e.prev_score === null ? <span className="text-slate-400">new</span> : (
                        <span className={`inline-flex items-center gap-0.5 ${e.risk_score - e.prev_score > 0 ? 'text-rose-600' : e.risk_score - e.prev_score < 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                          {e.risk_score - e.prev_score > 0 ? <ArrowUpRight size={12} /> : e.risk_score - e.prev_score < 0 ? <ArrowDownRight size={12} /> : null}
                          {num(Math.abs(e.risk_score - e.prev_score), 0)}
                        </span>
                      )}
                    </td>
                    <td className="td">
                      <div className="flex flex-wrap gap-1">
                        {e.top_factors.slice(0, 4).map((f, i) => (
                          <span key={i} title={`impact ${f.impact}`}
                            className={`rounded-md px-1.5 py-0.5 text-[11px] ${f.direction === 'up' ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-200' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200'}`}>
                            {f.direction === 'up' ? '▲' : '▼'} {f.feature}{f.value !== null ? `: ${f.value}` : ''}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 50 && (
              <button className="mt-2 text-xs text-brand-600 hover:underline" onClick={() => setShowAll((s) => !s)}>
                {showAll ? 'Show top 50' : `Show all ${rows.length}`}
              </button>
            )}
          </div>
        )}
      </Card>

      {run.feature_importance && run.feature_importance.length > 0 && (
        <Card icon={<Brain size={16} />} accent="violet" title="What the model relies on most" subtitle="Overall importance across all employees (gain). Red/green chips per person above show the direction for that individual.">
          <div className="flex flex-wrap gap-2">
            {run.feature_importance.map((f, i) => (
              <span key={f.feature} className="rounded-full bg-slate-100 px-3 py-1 text-xs dark:bg-slate-800">
                <span className="mr-1 text-slate-400">{i + 1}</span>{f.feature}
              </span>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Trained on {run.train_rows} employee-week snapshots ({run.snapshots} weeks) with {run.train_positives} resignations. {run.notes}
          </p>
        </Card>
      )}

      <RiskListDrawer band={panel} rows={d.employees.filter((e) => e.risk_band === panel)} onClose={() => setPanel(null)} onPick={setSelected} />
      <EmployeeProfile employeeNumber={selected} tenure={filters.tenure} onClose={() => setSelected(null)} />
    </div>
  );
}

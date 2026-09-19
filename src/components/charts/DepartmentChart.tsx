import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Building2 } from 'lucide-react';
import { Card, EmptyState } from '../ui/States';
import { truncate } from '../../lib/format';
import type { BreakdownRow } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';
/** Severity colour: red >= 20%, orange >= 10%, amber >= 5%, else blue. */
export function severityColor(pct: number): string {
  if (pct >= 20) return '#ef4444';
  if (pct >= 10) return '#f97316';
  if (pct >= 5) return '#f59e0b';
  return '#3b82f6';
}

type Metric = 'pct' | 'count';

interface Props {
  data: BreakdownRow[];
  onSelect: (department: string) => void;
  selected: string[];
}

/** Horizontal bar chart of attrition per department, with % and resigned/active on every bar. */
export function DepartmentChart({ data, onSelect, selected }: Props) {
  const [metric, setMetric] = useState<Metric>('pct');
  const rows = [...data.filter((d) => d.key !== '(none)')].sort((a, b) =>
    metric === 'pct' ? b.attrition_pct - a.attrition_pct || b.resigned - a.resigned : b.resigned - a.resigned || b.attrition_pct - a.attrition_pct,
  );
  const height = Math.max(200, rows.length * 24 + 30);
  const label = (r: BreakdownRow) => `${r.attrition_pct.toFixed(2)}%  ·  ${r.resigned} / ${r.active}`;

  return (
    <Card
      icon={<Building2 size={16} />}
      accent="violet"
      title="Attrition by department"
      subtitle="Label: attrition % · resigned / active. Red ≥ 20%, orange ≥ 10%, amber ≥ 5%. Click a bar to filter."
      actions={
        <div className="inline-flex rounded-lg border border-slate-300 text-xs dark:border-slate-700">
          {(['pct', 'count'] as Metric[]).map((m) => (
            <button
              key={m}
              onClick={() => setMetric(m)}
              className={`px-2.5 py-1 first:rounded-l-lg last:rounded-r-lg ${metric === m ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
            >
              {m === 'pct' ? 'Attrition %' : 'Resigned count'}
            </button>
          ))}
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState title="No departments in scope" />
      ) : (
        <div className="max-h-[18rem] overflow-y-auto">
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 130, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: AXIS, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                unit={metric === 'pct' ? '%' : ''}
                allowDecimals={metric === 'pct'}
              />
              <YAxis type="category" dataKey="key" width={170} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false}
                tickFormatter={(v: string) => truncate(v, 26)} />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(_v: number, _n, item) => {
                  const r = item.payload as BreakdownRow;
                  return [`${r.resigned} resigned of ${r.active} active  =  ${r.attrition_pct.toFixed(2)}%`, r.key];
                }}
                labelFormatter={() => ''}
              />
              <Bar
                dataKey={metric === 'pct' ? 'attrition_pct' : 'resigned'}
                name={metric === 'pct' ? 'Attrition %' : 'Resigned'}
                radius={[0, 4, 4, 0]}
                maxBarSize={14}
                cursor="pointer"
                onClick={(d: unknown) => {
                  const row = d as { key?: string };
                  if (row?.key) onSelect(row.key);
                }}
                fill="#5a86ff"
                shape={(props: unknown) => {
                  const p = props as { x: number; y: number; width: number; height: number; payload: BreakdownRow };
                  const on = selected.length === 0 || selected.includes(p.payload.key);
                  return <rect x={p.x} y={p.y} width={Math.max(p.width, 0)} height={p.height} rx={4} fill={on ? severityColor(p.payload.attrition_pct) : '#cbd5e1'} opacity={on ? 0.9 : 0.6} />;
                }}
              >
                <LabelList
                  dataKey="key"
                  position="right"
                  content={(props) => {
                    const { x, y, width, height, index } = props as { x: number; y: number; width: number; height: number; index: number };
                    const r = rows[index];
                    if (!r) return null;
                    return (
                      <text x={x + width + 6} y={y + height / 2} dy={4} fill={AXIS} fontSize={11} fontVariant="tabular-nums">
                        {label(r)}
                      </text>
                    );
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        </div>
      )}
    </Card>
  );
}

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, EmptyState } from '../ui/States';
import { truncate } from '../../lib/format';
import type { BreakdownRow } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

interface Props {
  data: BreakdownRow[];
  onSelect: (department: string) => void;
  selected: string[];
}

/** Sorted horizontal bar chart. Click a bar to filter the dashboard to that department. */
export function DepartmentChart({ data, onSelect, selected }: Props) {
  const rows = data.filter((d) => d.key !== '(none)');
  const height = Math.max(240, rows.length * 28 + 40);
  return (
    <Card title="Attrition by department" subtitle="Sorted by attrition %. Click a bar to filter.">
      {rows.length === 0 ? (
        <EmptyState title="No departments in scope" />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 40, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
              <YAxis type="category" dataKey="key" width={170} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false}
                tickFormatter={(v: string) => truncate(v, 26)} />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(v: number, _n, item) => {
                  const r = item.payload as BreakdownRow;
                  return [`${Number(v).toFixed(2)}%  (${r.resigned} of ${r.active})`, 'Attrition'];
                }}
              />
              <Bar
                dataKey="attrition_pct"
                name="Attrition %"
                radius={[0, 4, 4, 0]}
                maxBarSize={20}
                cursor="pointer"
                onClick={(d: unknown) => {
                  const row = d as { key?: string };
                  if (row?.key) onSelect(row.key);
                }}
                fill="#5a86ff"
                shape={(props: unknown) => {
                  const p = props as { x: number; y: number; width: number; height: number; payload: BreakdownRow };
                  const on = selected.length === 0 || selected.includes(p.payload.key);
                  return <rect x={p.x} y={p.y} width={Math.max(p.width, 0)} height={p.height} rx={4} fill={on ? '#5a86ff' : '#cbd5e1'} />;
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

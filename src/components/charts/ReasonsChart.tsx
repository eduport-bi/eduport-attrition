import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, EmptyState } from '../ui/States';
import { truncate } from '../../lib/format';
import type { ReasonRow } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

export function ReasonsChart({ data }: { data: ReasonRow[] }) {
  const rows = data.slice(0, 10);
  const height = Math.max(200, rows.length * 30 + 30);
  return (
    <Card title="Top termination reasons" subtitle="Leavers in period, top 10">
      {rows.length === 0 ? (
        <EmptyState title="No leavers in range" />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 40, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="key" width={170} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false}
                tickFormatter={(v: string) => truncate(v, 26)} />
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(v: number, _n, item) => [`${v} (${(item.payload as ReasonRow).share_pct}%)`, 'Leavers']} />
              <Bar dataKey="count" name="Leavers" fill="#f59e0b" radius={[0, 4, 4, 0]} maxBarSize={20}>
                <LabelList dataKey="count" position="right" style={{ fill: AXIS, fontSize: 12 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

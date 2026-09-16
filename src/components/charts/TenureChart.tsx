import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, EmptyState } from '../ui/States';
import type { TenureBucket } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';

export function TenureChart({ data }: { data: TenureBucket[] }) {
  const total = data.reduce((a, b) => a + b.count, 0);
  return (
    <Card title="Tenure of leavers" subtitle="Months worked at exit, bucketed">
      {total === 0 ? (
        <EmptyState title="No leavers in range" />
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 16, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="bucket" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit=" mo" />
              <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(v: number) => [`${v} (${total ? ((v / total) * 100).toFixed(1) : 0}%)`, 'Leavers']} />
              <Bar dataKey="count" name="Leavers" fill="#8eb1ff" radius={[4, 4, 0, 0]} maxBarSize={56}>
                <LabelList dataKey="count" position="top" style={{ fill: AXIS, fontSize: 12 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Hourglass } from 'lucide-react';
import { Card, EmptyState } from '../ui/States';
import type { TenureBucket } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';
/** Short stays are the problem, so the scale runs red -> teal. */
const BUCKET_COLOR: Record<string, string> = {
  '0-2': '#ef4444',
  '3-6': '#f97316',
  '7-12': '#f59e0b',
  '13-18': '#84cc16',
  '19-24': '#10b981',
  '24+': '#14b8a6',
};

interface Props {
  data: TenureBucket[];
  /** Admin-only: click a bar to list the leavers in that bucket. */
  onSelect?: (bucket: string) => void;
}

export function TenureChart({ data, onSelect }: Props) {
  const total = data.reduce((a, b) => a + b.count, 0);
  return (
    <Card
      icon={<Hourglass size={16} />}
      accent="orange"
      title="Tenure of leavers"
      subtitle={`Months worked at exit, bucketed.${onSelect ? ' Click a bar to see the employees by department.' : ''}`}
    >
      {total === 0 ? (
        <EmptyState title="No leavers in range" />
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 16, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="bucket" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} unit=" mo" />
              <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
                cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(v: number) => [`${v} (${total ? ((v / total) * 100).toFixed(1) : 0}%)`, 'Leavers']}
              />
              <Bar
                dataKey="count"
                name="Leavers"
                radius={[6, 6, 0, 0]}
                maxBarSize={56}
                cursor={onSelect ? 'pointer' : undefined}
                onClick={(d: unknown) => {
                  const row = d as { bucket?: string; count?: number };
                  if (onSelect && row?.bucket && (row.count ?? 0) > 0) onSelect(row.bucket);
                }}
              >
                {data.map((d) => <Cell key={d.bucket} fill={BUCKET_COLOR[d.bucket] ?? '#8eb1ff'} />)}
                <LabelList dataKey="count" position="top" style={{ fill: AXIS, fontSize: 12, fontWeight: 600 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

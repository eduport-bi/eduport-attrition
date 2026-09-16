import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { MessageSquareText } from 'lucide-react';
import { Card, EmptyState } from '../ui/States';
import { truncate } from '../../lib/format';
import type { ReasonRow } from '../../lib/types';

const AXIS = '#94a3b8';
const GRID = 'rgba(148,163,184,0.25)';
const PALETTE = ['#f59e0b', '#ef4444', '#8b5cf6', '#3b82f6', '#10b981', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16'];

interface Props {
  data: ReasonRow[];
  /** Admin-only: click a reason to list the leavers who gave it. */
  onSelect?: (reason: string) => void;
}

export function ReasonsChart({ data, onSelect }: Props) {
  const rows = data.slice(0, 10);
  const height = Math.max(200, rows.length * 30 + 30);
  return (
    <Card
      icon={<MessageSquareText size={16} />}
      accent="pink"
      title="Top termination reasons"
      subtitle={`Leavers in period, top 10.${onSelect ? ' Click a bar to see who.' : ''}`}
    >
      {rows.length === 0 ? (
        <EmptyState title="No termination reasons recorded" hint="Reasons come from the icku export upload; the daily sync does not carry them." />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 48, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="key" width={170} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false}
                tickFormatter={(v: string) => truncate(v, 26)} />
              <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.15)' }}
                formatter={(v: number, _n, item) => [`${v} (${(item.payload as ReasonRow).share_pct}%)`, 'Leavers']} />
              <Bar
                dataKey="count"
                name="Leavers"
                radius={[0, 6, 6, 0]}
                maxBarSize={20}
                cursor={onSelect ? 'pointer' : undefined}
                onClick={(d: unknown) => {
                  const row = d as { key?: string };
                  if (onSelect && row?.key && row.key !== '(not recorded)') onSelect(row.key);
                }}
              >
                {rows.map((r, i) => <Cell key={r.key} fill={PALETTE[i % PALETTE.length]} />)}
                <LabelList dataKey="count" position="right" style={{ fill: AXIS, fontSize: 12, fontWeight: 600 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

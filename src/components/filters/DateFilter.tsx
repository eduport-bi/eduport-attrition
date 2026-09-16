import { MultiSelect } from './MultiSelect';
import { PRESET_LABELS, monthList, type DatePreset } from '../../lib/dates';
import type { Filters } from '../../hooks/useFilters';

interface Props {
  filters: Filters;
  range: { start: string; end: string };
  onChange: (patch: Partial<Filters>) => void;
}

const PRESET_ORDER: DatePreset[] = ['this_month', 'last_month', 'last_3_months', 'last_6_months', 'this_fy', 'months', 'custom'];

export function DateFilter({ filters, range, onChange }: Props) {
  const months = monthList('2025-05');
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-[10rem] flex-1">
        <span className="label">Period</span>
        <select
          className="input"
          value={filters.preset}
          onChange={(e) => {
            const preset = e.target.value as DatePreset;
            if (preset === 'custom') onChange({ preset, start: range.start, end: range.end });
            else onChange({ preset });
          }}
        >
          {PRESET_ORDER.map((p) => (
            <option key={p} value={p}>{PRESET_LABELS[p]}</option>
          ))}
        </select>
      </div>

      {filters.preset === 'months' && (
        <MultiSelect
          className="min-w-[12rem] flex-1"
          label="Months"
          placeholder="Select months"
          options={months.map((m) => ({ value: m }))}
          value={filters.months}
          onChange={(v) => onChange({ months: v })}
        />
      )}

      {filters.preset === 'custom' && (
        <>
          <div className="min-w-[9rem] flex-1">
            <span className="label">From</span>
            <input type="date" className="input" value={filters.start} max={filters.end}
              onChange={(e) => e.target.value && onChange({ start: e.target.value })} />
          </div>
          <div className="min-w-[9rem] flex-1">
            <span className="label">To</span>
            <input type="date" className="input" value={filters.end} min={filters.start}
              onChange={(e) => e.target.value && onChange({ end: e.target.value })} />
          </div>
        </>
      )}
    </div>
  );
}

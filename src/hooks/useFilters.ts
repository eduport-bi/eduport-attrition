import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { monthsToRange, presetRange, type DatePreset } from '../lib/dates';
import type { TenureMethod } from '../lib/types';

export interface Filters {
  departments: string[];
  subDepartments: string[];
  managers: string[];
  preset: DatePreset;
  months: string[]; // used when preset === 'months'
  start: string; // used when preset === 'custom'
  end: string;
  tenure: TenureMethod;
  /** false = leave out employees reporting to a training-team manager. Default true. */
  includeTraining: boolean;
}

const PRESETS: DatePreset[] = ['this_month', 'last_month', 'last_3_months', 'last_6_months', 'this_fy', 'months', 'custom'];
const TENURES: TenureMethod[] = ['calendar', 'completed', 'days'];
export const DEFAULT_PRESET: DatePreset = 'last_3_months';

/**
 * Filter state lives entirely in the URL query string so any view is shareable.
 *   ?dept=A&dept=B&sub=X&mgr=Y&preset=custom&start=2026-04-01&end=2026-05-31&tenure=calendar&tt=0
 */
export function useFilters() {
  const [params, setParams] = useSearchParams();

  const filters = useMemo<Filters>(() => {
    const presetRaw = params.get('preset') as DatePreset | null;
    const preset = presetRaw && PRESETS.includes(presetRaw) ? presetRaw : DEFAULT_PRESET;
    const tenureRaw = params.get('tenure') as TenureMethod | null;
    const def = presetRange(preset);
    return {
      departments: params.getAll('dept'),
      subDepartments: params.getAll('sub'),
      managers: params.getAll('mgr'),
      preset,
      months: params.getAll('month'),
      start: params.get('start') ?? def.start,
      end: params.get('end') ?? def.end,
      tenure: tenureRaw && TENURES.includes(tenureRaw) ? tenureRaw : 'calendar',
      includeTraining: params.get('tt') !== '0',
    };
  }, [params]);

  /** Effective inclusive date range derived from preset / months / custom. */
  const range = useMemo(() => {
    if (filters.preset === 'custom') {
      const s = filters.start;
      const e = filters.end;
      return s <= e ? { start: s, end: e } : { start: e, end: s };
    }
    if (filters.preset === 'months') {
      return monthsToRange(filters.months) ?? presetRange(DEFAULT_PRESET);
    }
    return presetRange(filters.preset);
  }, [filters]);

  const update = useCallback(
    (patch: Partial<Filters>) => {
      const next = new URLSearchParams(params);
      const setList = (key: string, values?: string[]) => {
        if (values === undefined) return;
        next.delete(key);
        values.forEach((v) => next.append(key, v));
      };
      setList('dept', patch.departments);
      setList('sub', patch.subDepartments);
      setList('mgr', patch.managers);
      setList('month', patch.months);
      if (patch.preset !== undefined) {
        if (patch.preset === DEFAULT_PRESET) next.delete('preset');
        else next.set('preset', patch.preset);
        if (patch.preset !== 'custom') {
          next.delete('start');
          next.delete('end');
        }
        if (patch.preset !== 'months') next.delete('month');
      }
      if (patch.start !== undefined) next.set('start', patch.start);
      if (patch.end !== undefined) next.set('end', patch.end);
      if (patch.tenure !== undefined) {
        if (patch.tenure === 'calendar') next.delete('tenure');
        else next.set('tenure', patch.tenure);
      }
      if (patch.includeTraining !== undefined) {
        if (patch.includeTraining) next.delete('tt');
        else next.set('tt', '0');
      }
      // Cascade: changing departments clears sub-departments and managers,
      // changing sub-departments clears managers.
      if (patch.departments !== undefined) {
        next.delete('sub');
        next.delete('mgr');
      } else if (patch.subDepartments !== undefined) {
        next.delete('mgr');
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const reset = useCallback(() => setParams(new URLSearchParams(), { replace: true }), [setParams]);

  const isDefault =
    !filters.departments.length &&
    !filters.subDepartments.length &&
    !filters.managers.length &&
    filters.preset === DEFAULT_PRESET &&
    filters.tenure === 'calendar' &&
    filters.includeTraining;

  return { filters, range, update, reset, isDefault };
}

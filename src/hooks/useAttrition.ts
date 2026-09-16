import { useQuery } from '@tanstack/react-query';
import { supabase, unwrap } from '../lib/supabase';
import type { AttritionResult, FilterOptions, TenureMethod } from '../lib/types';

export interface AttritionParams {
  start: string;
  end: string;
  departments: string[];
  subDepartments: string[];
  managers: string[];
  tenure: TenureMethod;
}

const orNull = (a: string[]) => (a.length ? a : null);

/** All metric math happens in Postgres (get_attrition). This hook only fetches + caches. */
export function useAttrition(p: AttritionParams) {
  return useQuery<AttritionResult>({
    queryKey: ['attrition', p],
    queryFn: async () =>
      unwrap(
        await supabase.rpc('get_attrition', {
          p_start: p.start,
          p_end: p.end,
          p_departments: orNull(p.departments),
          p_sub_departments: orNull(p.subDepartments),
          p_managers: orNull(p.managers),
          p_tenure_method: p.tenure,
        }),
      ) as AttritionResult,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

export function useFilterOptions(departments: string[], subDepartments: string[]) {
  return useQuery<FilterOptions>({
    queryKey: ['filter-options', departments, subDepartments],
    queryFn: async () =>
      unwrap(
        await supabase.rpc('get_filter_options', {
          p_departments: orNull(departments),
          p_sub_departments: orNull(subDepartments),
        }),
      ) as FilterOptions,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
}

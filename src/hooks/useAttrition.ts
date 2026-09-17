import { useQuery } from '@tanstack/react-query';
import { supabase, unwrap } from '../lib/supabase';
import type { AttritionResult, DailyPoint, FilterOptions, JoinCohorts, SyncState, TenureMethod } from '../lib/types';

/** Leavers in the period grouped by the month/quarter they joined. */
export function useJoinCohorts(p: AttritionParams, granularity: 'month' | 'quarter') {
  return useQuery<JoinCohorts>({
    queryKey: ['join-cohorts', p, granularity],
    queryFn: async () =>
      unwrap(
        await supabase.rpc('get_join_cohorts', {
          p_start: p.start,
          p_end: p.end,
          p_departments: orNull(p.departments),
          p_sub_departments: orNull(p.subDepartments),
          p_managers: orNull(p.managers),
          p_granularity: granularity,
          p_tenure_method: p.tenure,
        }),
      ) as JoinCohorts,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

/** Day-wise trend; only fetched when the chart is in Day mode. */
export function useDailyTrend(p: AttritionParams, enabled: boolean) {
  return useQuery<DailyPoint[]>({
    queryKey: ['daily-trend', p.start, p.end, p.departments, p.subDepartments, p.managers],
    enabled,
    queryFn: async () =>
      (unwrap(
        await supabase.rpc('get_daily_trend', {
          p_start: p.start,
          p_end: p.end,
          p_departments: orNull(p.departments),
          p_sub_departments: orNull(p.subDepartments),
          p_managers: orNull(p.managers),
        }),
      ) as DailyPoint[] | null) ?? [],
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

/** Last HR-database sync status (null until the sync has been set up). */
export function useSyncStatus() {
  return useQuery<SyncState | null>({
    queryKey: ['sync-status'],
    queryFn: async () => {
      const res = await supabase.rpc('get_sync_status');
      // Function does not exist yet (sync SQL not run) -> treat as "no sync configured"
      if (res.error) return null;
      return (res.data as SyncState | null) ?? null;
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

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

export function useFilterOptions(departments: string[], subDepartments: string[], range?: { start: string; end: string }) {
  return useQuery<FilterOptions>({
    queryKey: ['filter-options', departments, subDepartments, range?.start, range?.end],
    queryFn: async () =>
      unwrap(
        await supabase.rpc('get_filter_options', {
          p_departments: orNull(departments),
          p_sub_departments: orNull(subDepartments),
          p_start: range?.start ?? null,
          p_end: range?.end ?? null,
        }),
      ) as FilterOptions,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
}

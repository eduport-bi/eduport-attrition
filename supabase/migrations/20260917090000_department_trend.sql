-- =====================================================================
-- Compare page: attrition per department (or manager) per month/week.
-- Same definitions as get_attrition, bucketed by calendar month or
-- Monday-based week, clipped to [p_start, p_end]. Run in SQL editor.
--   p_group_by: 'department' | 'reporting_to'
--   p_keys: which departments/managers to include (null = all)
-- =====================================================================

create or replace function public.get_group_trend(
  p_start       date,
  p_end         date,
  p_group_by    text   default 'department',
  p_keys        text[] default null,
  p_granularity text   default 'month'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if public.current_app_role() is null then
    raise exception 'Access pending' using errcode = '42501';
  end if;
  if p_group_by not in ('department', 'reporting_to') then
    raise exception 'Invalid group';
  end if;
  if p_granularity not in ('month', 'week') then
    raise exception 'Invalid granularity';
  end if;

  with pop as (
    select e.date_joined, e.exit_date,
           case when p_group_by = 'department' then e.department else e.reporting_to end as grp
    from public.scoped_employees() e
    where (p_keys is null or (case when p_group_by = 'department' then e.department else e.reporting_to end) = any (p_keys))
  ),
  buckets as (
    select greatest(b::date, p_start) as bs,
           least((b + (case when p_granularity = 'month' then interval '1 month' else interval '1 week' end) - interval '1 day')::date, p_end) as be,
           b::date as bucket_start
    from generate_series(
      case when p_granularity = 'month' then date_trunc('month', p_start) else date_trunc('week', p_start) end,
      case when p_granularity = 'month' then date_trunc('month', p_end)   else date_trunc('week', p_end)   end,
      case when p_granularity = 'month' then interval '1 month' else interval '1 week' end) g(b)
  ),
  grps as (select distinct grp from pop where grp is not null),
  cells as (
    select b.bucket_start, g.grp,
           (select count(*) from pop p where p.grp = g.grp and p.date_joined <= b.be and (p.exit_date is null or p.exit_date >= b.bs)) as active,
           (select count(*) from pop p where p.grp = g.grp and p.exit_date between b.bs and b.be) as resigned
    from buckets b cross join grps g
  )
  select jsonb_build_object(
    'granularity', p_granularity,
    'buckets', (select jsonb_agg(to_char(bucket_start, 'YYYY-MM-DD') order by bucket_start) from buckets),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', grp,
        'total_active', ta, 'total_resigned', tr,
        'series', s) order by tr desc, grp)
      from (
        select grp,
               (select count(*) from pop p where p.grp = c.grp and p.date_joined <= p_end and (p.exit_date is null or p.exit_date >= p_start)) ta,
               sum(resigned) tr,
               jsonb_agg(jsonb_build_object(
                 'bucket', to_char(bucket_start, 'YYYY-MM-DD'),
                 'active', active, 'resigned', resigned,
                 'attrition_pct', case when active > 0 then round(resigned::numeric / active * 100, 2) else 0 end
               ) order by bucket_start) s
        from cells c group by grp) x), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;

grant execute on function public.get_group_trend(date, date, text, text[], text) to authenticated;

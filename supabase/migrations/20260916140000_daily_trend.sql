-- =====================================================================
-- Day-wise trend for the dashboard's trend chart.
-- For each day in [p_start, p_end]:
--   resigned      = exits on that day
--   active        = headcount on that day (joined <= day, not exited before day)
--   cum_resigned  = exits from p_start up to that day
--   cum_pct       = cum_resigned / active-in-period * 100  (same denominator as the KPI)
-- Same filters and access scope as get_attrition. Run in the SQL editor.
-- =====================================================================

create or replace function public.get_daily_trend(
  p_start           date,
  p_end             date,
  p_departments     text[] default null,
  p_sub_departments text[] default null,
  p_managers        text[] default null
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with pop as (
    select e.date_joined, e.exit_date
    from public.scoped_employees() e
    where public.current_app_role() is not null
      and (p_departments     is null or e.department     = any (p_departments))
      and (p_sub_departments is null or e.sub_department = any (p_sub_departments))
      and (p_managers        is null or e.reporting_to   = any (p_managers))
  ),
  period_active as (
    select count(*) as n from pop
    where date_joined <= p_end and (exit_date is null or exit_date >= p_start)
  ),
  days as (
    select d::date as day from generate_series(p_start, p_end, interval '1 day') g(d)
  ),
  per_day as (
    select
      d.day,
      (select count(*) from pop p where p.exit_date = d.day) as resigned,
      (select count(*) from pop p where p.date_joined <= d.day and (p.exit_date is null or p.exit_date >= d.day)) as active
    from days d
  ),
  cum as (
    select
      day, resigned, active,
      sum(resigned) over (order by day) as cum_resigned
    from per_day
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'day', to_char(day, 'YYYY-MM-DD'),
    'resigned', resigned,
    'active', active,
    'cum_resigned', cum_resigned,
    'cum_pct', case when (select n from period_active) > 0
                    then round(cum_resigned::numeric / (select n from period_active) * 100, 2) else 0 end
  ) order by day), '[]'::jsonb)
  from cum;
$$;

grant execute on function public.get_daily_trend(date, date, text[], text[], text[]) to authenticated;

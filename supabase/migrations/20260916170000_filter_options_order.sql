-- =====================================================================
-- Filter options: manager list ordered by number of resignations in the
-- selected period (desc), then name. Departments / sub-departments too.
-- Replaces get_filter_options with period parameters (old one dropped).
-- Run in the Supabase SQL editor.
-- =====================================================================

drop function if exists public.get_filter_options(text[], text[]);

create or replace function public.get_filter_options(
  p_departments     text[] default null,
  p_sub_departments text[] default null,
  p_start           date   default null,
  p_end             date   default null
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with base as (
    select e.*,
           (p_start is not null and p_end is not null and e.exit_date between p_start and p_end) as is_leaver
    from public.scoped_employees() e
  ),
  in_dept as (
    select * from base where (p_departments is null or department = any (p_departments))
  ),
  deps as (
    select department as name,
           count(*) filter (where is_leaver) as resigned,
           min(d.sort_order) as sort_order
    from base b left join public.departments d on d.name = b.department
    where department is not null
    group by department
  ),
  subs as (
    select sub_department as name, count(*) filter (where is_leaver) as resigned
    from in_dept where sub_department is not null group by sub_department
  ),
  mgrs as (
    select reporting_to as name, count(*) as headcount, count(*) filter (where is_leaver) as resigned
    from in_dept
    where reporting_to is not null
      and (p_sub_departments is null or sub_department = any (p_sub_departments))
    group by reporting_to
  )
  select jsonb_build_object(
    'departments',     coalesce((select jsonb_agg(name order by resigned desc, sort_order nulls last, name) from deps), '[]'::jsonb),
    'sub_departments', coalesce((select jsonb_agg(name order by resigned desc, name) from subs), '[]'::jsonb),
    'managers',        coalesce((select jsonb_agg(jsonb_build_object('name', name, 'headcount', headcount, 'resigned', resigned)
                                                   order by resigned desc, headcount desc, name) from mgrs), '[]'::jsonb),
    'min_date',        (select min(date_joined) from base),
    'max_date',        (select greatest(max(date_joined), max(exit_date)) from base)
  );
$$;

grant execute on function public.get_filter_options(text[], text[], date, date) to authenticated;

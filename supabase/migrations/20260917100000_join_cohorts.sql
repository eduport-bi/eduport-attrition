-- =====================================================================
-- Joining-cohort analysis: of the people who resigned in [p_start,p_end],
-- when did they join? Per joining month/quarter:
--   cohort_size   = joined in that cohort AND active in the period
--   resigned      = joined in that cohort AND exit_date in the period
--   attrition_pct = resigned / cohort_size
--   avg_months    = average months worked of those leavers
-- Also extends get_employee_list with a joining-date window for drill-down.
-- Run in the Supabase SQL editor.
-- =====================================================================

create or replace function public.get_join_cohorts(
  p_start           date,
  p_end             date,
  p_departments     text[] default null,
  p_sub_departments text[] default null,
  p_managers        text[] default null,
  p_granularity     text   default 'month',     -- 'month' | 'quarter'
  p_tenure_method   text   default 'calendar'
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with pop as (
    select e.*,
           case when p_granularity = 'quarter'
                then date_trunc('quarter', e.date_joined)::date
                else date_trunc('month', e.date_joined)::date end as cohort
    from public.scoped_employees() e
    where public.current_app_role() is not null
      and (p_departments     is null or e.department     = any (p_departments))
      and (p_sub_departments is null or e.sub_department = any (p_sub_departments))
      and (p_managers        is null or e.reporting_to   = any (p_managers))
      and e.date_joined <= p_end
      and (e.exit_date is null or e.exit_date >= p_start)      -- active in period
  ),
  agg as (
    select cohort,
           count(*) as cohort_size,
           count(*) filter (where exit_date between p_start and p_end) as resigned,
           round(avg(public.months_worked(date_joined, exit_date, p_tenure_method))
                 filter (where exit_date between p_start and p_end)::numeric, 1) as avg_months
    from pop group by cohort
  )
  select jsonb_build_object(
    'granularity', p_granularity,
    'cohorts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'cohort', to_char(cohort, 'YYYY-MM-DD'),
        'label', case when p_granularity = 'quarter'
                      then 'Q' || extract(quarter from cohort)::text || ' ' || to_char(cohort, 'YY')
                      else to_char(cohort, 'Mon YY') end,
        'cohort_end', case when p_granularity = 'quarter'
                           then (cohort + interval '3 months' - interval '1 day')::date
                           else (cohort + interval '1 month' - interval '1 day')::date end,
        'cohort_size', cohort_size,
        'resigned', resigned,
        'attrition_pct', case when cohort_size > 0 then round(resigned::numeric / cohort_size * 100, 2) else 0 end,
        'avg_months', avg_months
      ) order by cohort)
      from agg), '[]'::jsonb),
    'total_resigned', (select count(*) from pop where exit_date between p_start and p_end)
  );
$$;

grant execute on function public.get_join_cohorts(date, date, text[], text[], text[], text, text) to authenticated;

-- Drill-down: add joined-between window
drop function if exists public.get_employee_list(date, date, text, text[], text[], text[], text, text, text, text, text);

create or replace function public.get_employee_list(
  p_start           date,
  p_end             date,
  p_kind            text,
  p_departments     text[] default null,
  p_sub_departments text[] default null,
  p_managers        text[] default null,
  p_job_title       text   default null,
  p_department      text   default null,
  p_reporting_to    text   default null,
  p_tenure_method   text   default 'calendar',
  p_tenure_bucket   text   default null,
  p_joined_from     date   default null,
  p_joined_to       date   default null
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when not public.is_admin() then null else coalesce((
    select jsonb_agg(jsonb_build_object(
      'employee_number', e.employee_number,
      'full_name', e.full_name,
      'work_email', e.work_email,
      'job_title', e.job_title,
      'department', e.department,
      'sub_department', e.sub_department,
      'reporting_to', e.reporting_to,
      'location', e.location,
      'worker_type', e.worker_type,
      'employment_status', e.employment_status,
      'date_joined', e.date_joined,
      'exit_date', e.exit_date,
      'months', m.months,
      'tenure', public.tenure_label(m.months),
      'termination_type', e.termination_type,
      'termination_reason', e.termination_reason,
      'is_leaver', (e.exit_date between p_start and p_end)
    ) order by e.department, (e.exit_date between p_start and p_end) desc, e.exit_date, e.full_name)
    from public.employees e
    cross join lateral (
      select case when e.exit_date is not null
                  then public.months_worked(e.date_joined, e.exit_date, p_tenure_method) end as months
    ) m
    where (p_departments     is null or e.department     = any (p_departments))
      and (p_sub_departments is null or e.sub_department = any (p_sub_departments))
      and (p_managers        is null or e.reporting_to   = any (p_managers))
      and (p_job_title       is null or coalesce(e.job_title, '(none)')    = p_job_title)
      and (p_department      is null or coalesce(e.department, '(none)')   = p_department)
      and (p_reporting_to    is null or coalesce(e.reporting_to, '(none)') = p_reporting_to)
      and (p_tenure_bucket   is null or public.tenure_bucket(m.months) = p_tenure_bucket)
      and (p_joined_from     is null or e.date_joined >= p_joined_from)
      and (p_joined_to       is null or e.date_joined <= p_joined_to)
      and case p_kind
            when 'resigned' then e.exit_date between p_start and p_end
            else e.date_joined <= p_end and (e.exit_date is null or e.exit_date >= p_start)
          end
  ), '[]'::jsonb) end;
$$;

grant execute on function public.get_employee_list(date, date, text, text[], text[], text[], text, text, text, text, text, date, date) to authenticated;

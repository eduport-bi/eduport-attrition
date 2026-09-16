-- =====================================================================
-- Drill-down: add an optional tenure-bucket filter so clicking a bar in
-- "Tenure of leavers" lists exactly those employees.
-- Replaces get_employee_list (the old signature is dropped to avoid an
-- ambiguous overload). Run in the Supabase SQL editor.
-- =====================================================================

drop function if exists public.get_employee_list(date, date, text, text[], text[], text[], text, text, text, text);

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
  p_tenure_bucket   text   default null      -- '0-2','3-6','7-12','13-18','19-24','24+'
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
      and case p_kind
            when 'resigned' then e.exit_date between p_start and p_end
            else e.date_joined <= p_end and (e.exit_date is null or e.exit_date >= p_start)
          end
  ), '[]'::jsonb) end;
$$;

grant execute on function public.get_employee_list(date, date, text, text[], text[], text[], text, text, text, text, text) to authenticated;

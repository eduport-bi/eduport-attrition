-- =====================================================================
-- Admin-only employee detail: profile + leave taken (from the icku HR
-- database via the hr_src foreign schema, table leave_request).
-- Requires hr_source_01_connect.sql to have been run.
-- Run in the Supabase SQL editor. Idempotent.
-- =====================================================================

create or replace function public.get_employee_detail(p_employee_number text, p_tenure_method text default 'calendar')
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_emp     jsonb;
  v_leave   jsonb;
  v_months  int;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  select jsonb_build_object(
      'employee_number', e.employee_number,
      'full_name', e.full_name,
      'work_email', e.work_email,
      'gender', e.gender,
      'location', e.location,
      'department', e.department,
      'sub_department', e.sub_department,
      'job_title', e.job_title,
      'reporting_to', e.reporting_to,
      'worker_type', e.worker_type,
      'time_type', e.time_type,
      'employment_status', e.employment_status,
      'exit_status', e.exit_status,
      'termination_type', e.termination_type,
      'termination_reason', e.termination_reason,
      'resignation_note', e.resignation_note,
      'date_joined', e.date_joined,
      'exit_date', e.exit_date,
      'months_worked', public.months_worked(e.date_joined, coalesce(e.exit_date, current_date), p_tenure_method),
      'tenure', public.tenure_label(public.months_worked(e.date_joined, coalesce(e.exit_date, current_date), p_tenure_method)),
      'is_current', e.exit_date is null
    ), public.months_worked(e.date_joined, coalesce(e.exit_date, current_date), p_tenure_method)
    into v_emp, v_months
  from public.employees e
  where e.employee_number = p_employee_number;

  if v_emp is null then
    raise exception 'Employee % not found', p_employee_number;
  end if;

  -- Leave from the HR database. Approved requests count towards totals;
  -- the request list also shows pending / rejected for context.
  begin
    with lr as (
      select leave_type_name, from_date, to_date, days_spent, status, is_approved, is_paid_leave, leave_year, is_half_day
      from hr_src.leave_request
      where employee_number = p_employee_number or employee_number_key = p_employee_number
    )
    select jsonb_build_object(
      'total_days',    coalesce((select sum(days_spent) from lr where is_approved), 0),
      'total_requests', (select count(*) from lr),
      'approved_requests', (select count(*) from lr where is_approved),
      'pending_requests', (select count(*) from lr where status ilike 'pending%'),
      'rejected_requests', (select count(*) from lr where status ilike 'reject%'),
      'paid_days',     coalesce((select sum(days_spent) from lr where is_approved and coalesce(is_paid_leave, true)), 0),
      'unpaid_days',   coalesce((select sum(days_spent) from lr where is_approved and is_paid_leave = false), 0),
      'days_per_month', case when v_months > 0
                              then round((coalesce((select sum(days_spent) from lr where is_approved), 0) / v_months)::numeric, 2)
                              else null end,
      'by_type', coalesce((
        select jsonb_agg(jsonb_build_object('type', leave_type_name, 'days', d, 'requests', c) order by d desc)
        from (select leave_type_name, sum(days_spent) d, count(*) c from lr where is_approved group by 1) t), '[]'::jsonb),
      'by_year', coalesce((
        select jsonb_agg(jsonb_build_object('year', leave_year, 'days', d) order by leave_year)
        from (select leave_year, sum(days_spent) d from lr where is_approved group by 1) t), '[]'::jsonb),
      'requests', coalesce((
        select jsonb_agg(jsonb_build_object(
          'type', leave_type_name, 'from', from_date, 'to', to_date, 'days', days_spent,
          'status', status, 'approved', is_approved, 'paid', is_paid_leave, 'half_day', is_half_day
        ) order by from_date desc)
        from (select * from lr order by from_date desc limit 100) r), '[]'::jsonb)
    ) into v_leave;
  exception when others then
    v_leave := jsonb_build_object('error', sqlerrm);
  end;

  return jsonb_build_object('employee', v_emp, 'leave', v_leave);
end;
$$;

grant execute on function public.get_employee_detail(text, text) to authenticated;

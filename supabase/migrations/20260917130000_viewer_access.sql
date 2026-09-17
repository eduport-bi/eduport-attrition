-- =====================================================================
-- Viewers get the same read access as admins (drill-downs, employee
-- detail, attendance, risk). Only Upload / Users remain admin-only.
-- Department-restricted viewers still only see their departments
-- (scoped_employees()). Run in the SQL editor; replaces 4 functions.
-- =====================================================================

-- Helper: any signed-in app user (admin or viewer)
create or replace function public.has_app_access()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.current_app_role() is not null;
$$;
grant execute on function public.has_app_access() to authenticated;

-- 1. Employee lists behind KPIs / charts
drop function if exists public.get_employee_list(date, date, text, text[], text[], text[], text, text, text, text, text, date, date);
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
  select case when not public.has_app_access() then null else coalesce((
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
    from public.scoped_employees() e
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

-- 2. Employee detail (profile + leave): access check + scope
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
  if not public.has_app_access() then
    raise exception 'Access pending' using errcode = '42501';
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
  from public.scoped_employees() e
  where e.employee_number = p_employee_number;

  if v_emp is null then
    raise exception 'Employee % not found or not in your departments', p_employee_number;
  end if;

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

-- 3. Attendance: swap the admin check for the access check and add a scope check.
--    (Body unchanged otherwise; see 20260917120000_employee_attendance.sql.)
create or replace function public.get_employee_attendance(
  p_employee_number text,
  p_month           date default date_trunc('month', current_date)::date,
  p_late_grace_min  int  default 0,
  p_early_grace_min int  default 0
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_start   date := date_trunc('month', p_month)::date;
  v_end     date := least((date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date, current_date);
  v_shift   text;
  v_ref_in  numeric;
  v_ref_out numeric;
  v_peers   int;
  v_source  text := 'shift policy';
  v_days    jsonb;
  v_sum     jsonb;
  v_prev    jsonb;
begin
  if not public.has_app_access() then
    raise exception 'Access pending' using errcode = '42501';
  end if;
  if not exists (select 1 from public.scoped_employees() e where e.employee_number = p_employee_number) then
    raise exception 'Employee % not found or not in your departments', p_employee_number;
  end if;

  begin
    select shift_policy into v_shift
    from hr_src.employee_directory
    where employee_number = p_employee_number or employee_number_key = p_employee_number
    limit 1;

    select start_min, end_min into v_ref_in, v_ref_out from public.shift_minutes(v_shift);

    if v_ref_in is null then
      v_source := 'peer average';
      select percentile_cont(0.5) within group (order by a.check_in_min),
             percentile_cont(0.5) within group (order by a.check_out_min),
             count(distinct a.employee_number)
        into v_ref_in, v_ref_out, v_peers
      from hr_src.attendance_day a
      join hr_src.employee_directory d
        on d.employee_number = a.employee_number
      where (v_shift is null or d.shift_policy = v_shift)
        and a.work_date >= current_date - 90
        and coalesce(a.has_attendance_record, false)
        and not coalesce(a.is_voided, false)
        and a.check_in_min is not null;
    end if;

    with days as (
      select a.work_date, a.attendance_status, a.check_in_min, a.check_out_min, a.hours_worked,
             coalesce(a.has_attendance_record, false) as has_record,
             coalesce(a.missed_checkout_detected, false) as missed_checkout,
             coalesce(a.hr_override_lop_days, 0) + coalesce(a.missed_checkout_lop_days, 0) as lop_days,
             (a.check_in_min is not null and v_ref_in is not null and a.check_in_min > v_ref_in + p_late_grace_min) as is_late,
             (a.check_out_min is not null and v_ref_out is not null and a.check_out_min < v_ref_out - p_early_grace_min
              and not coalesce(a.missed_checkout_detected, false)) as is_early,
             (extract(isodow from a.work_date) in (6, 7)) as is_weekend
      from hr_src.attendance_day a
      where (a.employee_number = p_employee_number or a.employee_number_key = p_employee_number)
        and a.work_date between v_start and v_end
        and not coalesce(a.is_voided, false)
    )
    select
      coalesce(jsonb_agg(jsonb_build_object(
        'date', to_char(work_date, 'YYYY-MM-DD'), 'status', attendance_status, 'in_min', check_in_min, 'out_min', check_out_min,
        'hours', round(hours_worked::numeric, 2), 'has_record', has_record, 'missed_checkout', missed_checkout,
        'lop_days', lop_days, 'late', is_late, 'early', is_early, 'weekend', is_weekend
      ) order by work_date), '[]'::jsonb),
      jsonb_build_object(
        'days_present', count(*) filter (where has_record),
        'days_absent', count(*) filter (where not has_record and not is_weekend and attendance_status !~* 'holiday|week'),
        'late_logins', count(*) filter (where is_late),
        'early_logouts', count(*) filter (where is_early),
        'missed_checkouts', count(*) filter (where missed_checkout),
        'lop_days', coalesce(sum(lop_days), 0),
        'avg_in_min', round(avg(check_in_min) filter (where has_record)::numeric, 0),
        'avg_out_min', round(avg(check_out_min) filter (where has_record and not missed_checkout)::numeric, 0),
        'avg_hours', round(avg(hours_worked) filter (where has_record)::numeric, 2),
        'total_hours', round(coalesce(sum(hours_worked) filter (where has_record), 0)::numeric, 1)
      )
      into v_days, v_sum
    from days;

    with pd as (
      select coalesce(a.has_attendance_record, false) as has_record,
             (a.check_in_min is not null and v_ref_in is not null and a.check_in_min > v_ref_in + p_late_grace_min) as is_late,
             (a.check_out_min is not null and v_ref_out is not null and a.check_out_min < v_ref_out - p_early_grace_min
              and not coalesce(a.missed_checkout_detected, false)) as is_early,
             coalesce(a.missed_checkout_detected, false) as missed_checkout, a.hours_worked
      from hr_src.attendance_day a
      where (a.employee_number = p_employee_number or a.employee_number_key = p_employee_number)
        and a.work_date >= (v_start - interval '1 month')::date and a.work_date < v_start
        and not coalesce(a.is_voided, false)
    )
    select jsonb_build_object(
      'days_present', count(*) filter (where has_record),
      'late_logins', count(*) filter (where is_late),
      'early_logouts', count(*) filter (where is_early),
      'missed_checkouts', count(*) filter (where missed_checkout),
      'avg_hours', round(avg(hours_worked) filter (where has_record)::numeric, 2)
    ) into v_prev from pd;
  exception when others then
    return jsonb_build_object('error', sqlerrm);
  end;

  return jsonb_build_object(
    'month', to_char(v_start, 'YYYY-MM'),
    'from', v_start, 'to', v_end,
    'shift_policy', v_shift,
    'reference', jsonb_build_object('in_min', round(v_ref_in::numeric, 0), 'out_min', round(v_ref_out::numeric, 0), 'peers', v_peers,
                                    'source', v_source, 'late_grace_min', p_late_grace_min, 'early_grace_min', p_early_grace_min),
    'summary', v_sum,
    'previous', v_prev,
    'days', v_days
  );
end;
$$;

-- 4. Risk page: viewers see it too, scoped to their departments
create or replace function public.get_attrition_risk()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with run as (
    select * from public.attrition_model_runs order by as_of desc, id desc limit 1
  ),
  prev_run as (
    select r.* from public.attrition_model_runs r, run
    where r.as_of < run.as_of order by r.as_of desc, r.id desc limit 1
  ),
  cur as (
    select k.*, e.full_name, e.department, e.sub_department, e.job_title, e.reporting_to, e.date_joined,
           p.risk_score as prev_score, p.risk_band as prev_band
    from public.attrition_risk k
    join run on k.run_id = run.id
    join public.scoped_employees() e on e.employee_number = k.employee_number
    left join public.attrition_risk p on p.employee_number = k.employee_number and p.run_id = (select id from prev_run)
    where e.exit_date is null
  )
  select case when not public.has_app_access() then null else jsonb_build_object(
    'run', (select to_jsonb(run) from run),
    'previous_as_of', (select as_of from prev_run),
    'employees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_number', employee_number, 'full_name', full_name, 'department', department,
        'sub_department', sub_department, 'job_title', job_title, 'reporting_to', reporting_to,
        'date_joined', date_joined, 'risk_score', risk_score, 'risk_band', risk_band,
        'prev_score', prev_score, 'prev_band', prev_band, 'top_factors', top_factors
      ) order by risk_score desc)
      from cur), '[]'::jsonb),
    'by_department', coalesce((
      select jsonb_agg(jsonb_build_object('key', department, 'headcount', n, 'high', h, 'medium', m, 'avg_score', a)
                       order by h desc, m desc, a desc)
      from (select coalesce(department, '(none)') department, count(*) n,
                   count(*) filter (where risk_band = 'High') h,
                   count(*) filter (where risk_band = 'Medium') m,
                   round(avg(risk_score), 1) a
            from cur group by 1) x), '[]'::jsonb),
    'by_manager', coalesce((
      select jsonb_agg(jsonb_build_object('key', reporting_to, 'headcount', n, 'high', h, 'medium', m, 'avg_score', a)
                       order by h desc, m desc, a desc)
      from (select coalesce(reporting_to, '(none)') reporting_to, count(*) n,
                   count(*) filter (where risk_band = 'High') h,
                   count(*) filter (where risk_band = 'Medium') m,
                   round(avg(risk_score), 1) a
            from cur group by 1) x), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('as_of', as_of, 'high', high_count, 'medium', medium_count,
                                          'scored', employees_scored, 'auc', val_auc) order by as_of)
      from (select distinct on (as_of) * from public.attrition_model_runs order by as_of desc, id desc limit 60) h), '[]'::jsonb)
  ) end;
$$;

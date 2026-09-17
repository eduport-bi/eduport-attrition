-- =====================================================================
-- Admin-only: one employee's attendance for a month (from the icku
-- attendance_day table via hr_src), with late-login / early-logout counts.
-- "Late" / "early" are judged against the typical check-in / check-out of
-- everyone on the same shift policy over the last 90 days (+10 / -30 min).
-- Requires hr_source_01_connect.sql. Run in the SQL editor.
-- =====================================================================

-- Parse "10:00 AM-6:00 PM" style shift names into minutes since midnight.
create or replace function public.shift_minutes(p_shift text)
returns table (start_min int, end_min int)
language sql immutable
as $$
  with m as (
    select regexp_match(coalesce(p_shift, ''), '(\d{1,2}):(\d{2})\s*([AaPp][Mm])\s*[-–to]+\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])') as r
  )
  select
    ((r[1]::int % 12) + case when upper(r[3]) = 'PM' then 12 else 0 end) * 60 + r[2]::int,
    ((r[4]::int % 12) + case when upper(r[6]) = 'PM' then 12 else 0 end) * 60 + r[5]::int
  from m where r is not null;
$$;

create or replace function public.get_employee_attendance(
  p_employee_number text,
  p_month           date default date_trunc('month', current_date)::date,
  p_late_grace_min  int  default 0,     -- strict: any login after the shift start is late
  p_early_grace_min int  default 0      -- strict: any logout before the shift end is early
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
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  begin
    select shift_policy into v_shift
    from hr_src.employee_directory
    where employee_number = p_employee_number or employee_number_key = p_employee_number
    limit 1;

    -- Official times from the shift policy name, e.g. "10:00 AM-6:00 PM"
    select start_min, end_min into v_ref_in, v_ref_out from public.shift_minutes(v_shift);

    -- Fallback: typical times of peers on the same shift policy (last 90 days)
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

    -- Day rows for the month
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

    -- Previous month summary for comparison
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

grant execute on function public.get_employee_attendance(text, date, int, int) to authenticated;

-- =====================================================================
-- Step 3: sync employees from the HR database (hr_src.employee_directory)
-- into public.employees, on a schedule and on demand.
-- Run in the Supabase SQL editor AFTER hr_source_01_connect.sql.
-- Idempotent; re-run whenever this file changes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Sync state (single row) shown in the dashboard header
-- ---------------------------------------------------------------------
create table if not exists public.sync_state (
  id               int primary key default 1 check (id = 1),
  last_run_at      timestamptz,
  last_success_at  timestamptz,
  source_as_of_ist timestamp,        -- max(updated_at_ist) in the HR directory
  last_result      jsonb,
  last_error       text
);
insert into public.sync_state (id) values (1) on conflict do nothing;

alter table public.sync_state enable row level security;
drop policy if exists sync_state_select on public.sync_state;
create policy sync_state_select on public.sync_state
  for select to authenticated using (public.current_app_role() is not null);
grant select on public.sync_state to authenticated;

-- ---------------------------------------------------------------------
-- The sync itself. Runs as postgres (security definer) so it can read the
-- foreign schema and bypass RLS on employees.
--   * upserts by employee_number
--   * only rewrites rows whose data actually changed
--   * never touches termination_reason / resignation_note (not in the HR
--     directory; they come from the manual icku export upload)
--   * rows without an employee number or joining date are rejected + logged
-- ---------------------------------------------------------------------
create or replace function public.sync_employees_from_hr()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_inserted  int := 0;
  v_updated   int := 0;
  v_total     int := 0;
  v_rejected  int := 0;
  v_errors    jsonb := '[]'::jsonb;
  v_as_of     timestamp;
  v_result    jsonb;
begin
  -- Pull the directory once over the FDW, then work locally.
  drop table if exists _src;
  create temp table _src on commit drop as
  select
    coalesce(nullif(trim(d.employee_number), ''), nullif(trim(d.employee_number_key), '')) as employee_number,
    d.employee_id,
    nullif(trim(d.full_name), '')                 as full_name,
    coalesce(nullif(trim(d.email), ''), nullif(trim(d.eduport_email), '')) as work_email,
    nullif(trim(d.gender), '')                    as gender,
    nullif(trim(d.work_location), '')             as location,
    nullif(trim(d.department_name), '')           as department_raw,
    nullif(trim(d.sub_department), '')            as sub_department,
    nullif(trim(d.job_title), '')                 as job_title,
    d.manager_employee_id,
    nullif(trim(d.reporting_manager_emp_no), '')  as reporting_manager_emp_no,
    nullif(trim(d.worker_type), '')               as worker_type,
    nullif(trim(d.time_type), '')                 as time_type,
    nullif(trim(d.employment_status), '')         as employment_status,
    nullif(trim(d.exit_status), '')               as exit_status,
    nullif(trim(d.termination_type), '')          as termination_type,
    d.joined_on                                   as date_joined,
    d.exit_date,
    d.updated_at_ist
  from hr_src.employee_directory d;

  select count(*), max(updated_at_ist) into v_total, v_as_of from _src;

  -- Resolve manager display name (by id first, then by employee number)
  alter table _src add column reporting_to text;
  update _src s
     set reporting_to = coalesce(
       (select m.full_name from _src m where m.employee_id = s.manager_employee_id and s.manager_employee_id is not null limit 1),
       (select m.full_name from _src m where m.employee_number = s.reporting_manager_emp_no and s.reporting_manager_emp_no is not null limit 1))
   where true;  -- safeupdate (enabled for API sessions) rejects UPDATE without WHERE

  -- Reject invalid rows
  select count(*),
         coalesce(jsonb_agg(jsonb_build_object(
           'employee_number', employee_number, 'employee_id', employee_id,
           'reason', case when employee_number is null then 'Missing Employee Number'
                          when date_joined is null then 'Missing joined_on'
                          else 'exit_date before joined_on' end)), '[]'::jsonb)
    into v_rejected, v_errors
  from _src
  where employee_number is null or date_joined is null
     or (exit_date is not null and exit_date < date_joined);

  delete from _src
  where employee_number is null or date_joined is null
     or (exit_date is not null and exit_date < date_joined);

  -- De-duplicate on employee_number (keep most recently updated)
  delete from _src a using _src b
  where a.employee_number = b.employee_number
    and (a.updated_at_ist < b.updated_at_ist
         or (a.updated_at_ist is not distinct from b.updated_at_ist and a.employee_id < b.employee_id));

  -- Snapshot of current values for change tracking (old -> new after the upsert)
  drop table if exists _before;
  create temp table _before on commit drop as
  select e.* from public.employees e where e.employee_number in (select employee_number from _src);

  with up as (
    insert into public.employees as e (
      employee_number, full_name, work_email, gender, location,
      department_raw, sub_department, job_title, reporting_to, reporting_manager_emp_no,
      worker_type, time_type, employment_status, exit_status, termination_type,
      date_joined, exit_date
    )
    select
      employee_number, full_name, work_email, gender, location,
      department_raw, sub_department, job_title, reporting_to, reporting_manager_emp_no,
      worker_type, time_type, employment_status, exit_status, termination_type,
      date_joined, exit_date
    from _src
    on conflict (employee_number) do update set
      full_name = excluded.full_name,
      work_email = excluded.work_email,
      gender = excluded.gender,
      location = excluded.location,
      department_raw = excluded.department_raw,
      sub_department = excluded.sub_department,
      job_title = excluded.job_title,
      reporting_to = excluded.reporting_to,
      reporting_manager_emp_no = excluded.reporting_manager_emp_no,
      worker_type = excluded.worker_type,
      time_type = excluded.time_type,
      employment_status = excluded.employment_status,
      exit_status = excluded.exit_status,
      termination_type = excluded.termination_type,
      date_joined = excluded.date_joined,
      exit_date = excluded.exit_date,
      updated_at = now()
    where (e.full_name, e.work_email, e.gender, e.location, e.department_raw, e.sub_department,
           e.job_title, e.reporting_to, e.reporting_manager_emp_no, e.worker_type, e.time_type,
           e.employment_status, e.exit_status, e.termination_type, e.date_joined, e.exit_date)
          is distinct from
          (excluded.full_name, excluded.work_email, excluded.gender, excluded.location,
           excluded.department_raw, excluded.sub_department, excluded.job_title, excluded.reporting_to,
           excluded.reporting_manager_emp_no, excluded.worker_type, excluded.time_type,
           excluded.employment_status, excluded.exit_status, excluded.termination_type,
           excluded.date_joined, excluded.exit_date)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
    into v_inserted, v_updated
  from up;

  -- Change tracking: field-level old -> new for updated rows, plus first appearances
  begin
    insert into public.employee_changes (changed_at, source, employee_number, field, old_value, new_value)
    select now(), 'sync', b.employee_number, k, to_jsonb(b) ->> k, to_jsonb(e) ->> k
    from _before b
    join public.employees e on e.employee_number = b.employee_number
    cross join unnest(array['full_name','department_raw','sub_department','job_title','reporting_to',
                            'employment_status','exit_status','termination_type','exit_date','date_joined',
                            'worker_type','time_type','location','work_email']) as k
    where (to_jsonb(b) ->> k) is distinct from (to_jsonb(e) ->> k);

    insert into public.employee_changes (changed_at, source, employee_number, field, old_value, new_value)
    select now(), 'sync', s.employee_number, 'new_employee', null,
           coalesce(s.full_name, '') || ' · ' || coalesce(s.department_raw, '') || ' · joined ' || s.date_joined::text
    from _src s
    where not exists (select 1 from _before b where b.employee_number = s.employee_number);
  exception when undefined_table then
    null;  -- employee_changes not created yet; tracking is optional
  end;

  v_result := jsonb_build_object(
    'source', 'hr_src.employee_directory',
    'rows_total', v_total,
    'rows_inserted', v_inserted,
    'rows_updated', v_updated,
    'rows_unchanged', v_total - v_rejected - v_inserted - v_updated,
    'rows_rejected', v_rejected,
    'source_as_of_ist', v_as_of,
    'ran_at', now()
  );

  -- Only write an import_log row when something actually changed (keeps the
  -- "Recent imports" list readable).
  if v_inserted + v_updated + v_rejected > 0 then
    insert into public.import_log (uploaded_by, file_name, rows_total, rows_inserted, rows_updated, rows_rejected, errors)
    values (auth.uid(), 'HR database sync', v_total, v_inserted, v_updated, v_rejected, v_errors);
  end if;

  update public.sync_state
     set last_run_at = now(), last_success_at = now(), source_as_of_ist = v_as_of,
         last_result = v_result, last_error = null
   where id = 1;

  return v_result;
exception when others then
  -- Record the failure without re-raising, so the state row survives the
  -- transaction (a re-raise would roll it back under pg_cron).
  update public.sync_state
     set last_run_at = now(), last_error = sqlerrm
   where id = 1;
  return jsonb_build_object('error', sqlerrm, 'ran_at', now());
end;
$$;

-- Admin-triggered "Sync now" from the web app
create or replace function public.sync_employees_now()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can trigger a sync' using errcode = '42501';
  end if;
  v := public.sync_employees_from_hr();
  if v ? 'error' then
    raise exception 'Sync failed: %', v->>'error';
  end if;
  return v;
end;
$$;

-- Read-only status for the header ("Data as of ...")
create or replace function public.get_sync_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public.current_app_role() is null then null else
    (select to_jsonb(s) from public.sync_state s where id = 1) end;
$$;

revoke all on function public.sync_employees_from_hr() from anon, authenticated, public;
grant execute on function public.sync_employees_now(), public.get_sync_status() to authenticated;

-- ---------------------------------------------------------------------
-- Schedule: daily at 09:00 IST = 03:30 UTC (pg_cron runs in UTC, as postgres)
-- ---------------------------------------------------------------------
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'hr-employee-sync';
select cron.schedule('hr-employee-sync', '30 3 * * *', $$select public.sync_employees_from_hr();$$);

-- Run once right now and show the result
select public.sync_employees_from_hr();

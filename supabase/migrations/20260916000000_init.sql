-- =====================================================================
-- Eduport Attrition Dashboard — initial schema
-- Run in Supabase SQL editor (or `supabase db push`). Idempotent.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------

-- Canonical department list (reference + dropdown ordering)
create table if not exists public.departments (
  name        text primary key,
  sort_order  int  not null
);

-- Old HRMS department names -> current canonical names
create table if not exists public.department_mapping (
  raw_name        text primary key,
  canonical_name  text not null,
  updated_at      timestamptz not null default now()
);

create table if not exists public.employees (
  employee_number            text primary key,
  full_name                  text,
  work_email                 text,
  gender                     text,
  location                   text,
  business_unit              text,
  department_raw             text,
  department                 text,          -- canonical (derived by trigger)
  sub_department             text,
  job_title                  text,
  reporting_to               text,
  reporting_manager_emp_no   text,
  worker_type                text,
  time_type                  text,
  employment_status          text,
  exit_status                text,
  termination_type           text,
  termination_reason         text,
  resignation_note           text,
  date_joined                date not null,
  exit_date                  date,
  updated_at                 timestamptz not null default now(),
  constraint employees_exit_after_join check (exit_date is null or exit_date >= date_joined)
);

create index if not exists employees_department_idx     on public.employees (department);
create index if not exists employees_sub_department_idx on public.employees (sub_department);
create index if not exists employees_reporting_to_idx   on public.employees (reporting_to);
create index if not exists employees_date_joined_idx    on public.employees (date_joined);
create index if not exists employees_exit_date_idx      on public.employees (exit_date);

create table if not exists public.import_log (
  id             bigint generated always as identity primary key,
  uploaded_by    uuid references auth.users (id) on delete set null,
  file_name      text,
  rows_total     int not null default 0,
  rows_inserted  int not null default 0,
  rows_updated   int not null default 0,
  rows_rejected  int not null default 0,
  errors         jsonb not null default '[]'::jsonb,
  created_at     timestamptz not null default now()
);

create table if not exists public.app_users (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  role                 text not null check (role in ('admin', 'viewer')),
  allowed_departments  text[] null,      -- null = all departments
  created_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Seed data
-- ---------------------------------------------------------------------

insert into public.departments (name, sort_order) values
  ('Director''s Office', 1),
  ('Tech Department', 2),
  ('Sales Department', 3),
  ('Academic Support - Online', 4),
  ('Payment Department', 5),
  ('Mentorship (Online)', 6),
  ('Academic Support - Offline', 7),
  ('Academic Content', 8),
  ('Creative Department', 9),
  ('Digital marketing', 10),
  ('Faculties Regular (Online)', 11),
  ('Studio and Broadcasting', 12),
  ('Operations (Online)', 13),
  ('Finance', 14),
  ('Customer Relations and Quality Assurance', 15),
  ('Human Resource', 16),
  ('Marketing', 17),
  ('Category Management', 18),
  ('Business Intelligence Unit', 19),
  ('Residential School', 20),
  ('Hostel Management', 21),
  ('Mentorship (Offline)', 22),
  ('Facility Management', 23),
  ('House keeping and Maintenance', 24),
  ('Operations (Offline)', 25),
  ('Food and Beverage Management', 26),
  ('Faculties Regular (Offline)', 27),
  ('Security and Safety', 28),
  ('Product', 29),
  ('Eduport Plus', 30),
  ('Engineering', 31),
  ('Finance (Offline)', 32)
on conflict (name) do nothing;

insert into public.department_mapping (raw_name, canonical_name) values
  ('Sales', 'Sales Department'),
  ('CEO''s office', 'Director''s Office')
on conflict (raw_name) do nothing;

-- ---------------------------------------------------------------------
-- 3. Auth helper functions (security definer so RLS policies can call
--    them without recursing into app_users' own policies)
-- ---------------------------------------------------------------------

create or replace function public.current_app_role()
returns text
language sql stable security definer
set search_path = public
as $$
  select role from public.app_users where user_id = auth.uid();
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select role = 'admin' from public.app_users where user_id = auth.uid()), false);
$$;

create or replace function public.my_allowed_departments()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select allowed_departments from public.app_users where user_id = auth.uid();
$$;

-- Profile for the logged-in user (used by the frontend to route to
-- "Access pending" vs dashboard).
create or replace function public.get_my_profile()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'email', (select email from auth.users where id = auth.uid()),
    'role', (select role from public.app_users where user_id = auth.uid()),
    'allowed_departments', (select allowed_departments from public.app_users where user_id = auth.uid())
  );
$$;

-- ---------------------------------------------------------------------
-- 4. Department mapping triggers
-- ---------------------------------------------------------------------

create or replace function public.canonical_department(p_raw text)
returns text
language sql stable
set search_path = public
as $$
  select coalesce((select canonical_name from public.department_mapping where raw_name = p_raw), p_raw);
$$;

create or replace function public.employees_set_department()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.department := public.canonical_department(new.department_raw);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists employees_set_department_trg on public.employees;
create trigger employees_set_department_trg
before insert or update of department_raw on public.employees
for each row execute function public.employees_set_department();

-- When a mapping changes, re-derive department for affected employees.
create or replace function public.department_mapping_reapply()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    update public.employees
       set department = new.canonical_name
     where department_raw = new.raw_name;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and (tg_op = 'DELETE' or old.raw_name <> new.raw_name) then
    update public.employees
       set department = public.canonical_department(department_raw)
     where department_raw = old.raw_name;
  end if;
  return null;
end;
$$;

drop trigger if exists department_mapping_reapply_trg on public.department_mapping;
create trigger department_mapping_reapply_trg
after insert or update or delete on public.department_mapping
for each row execute function public.department_mapping_reapply();

-- ---------------------------------------------------------------------
-- 5. Row level security
-- ---------------------------------------------------------------------

alter table public.departments        enable row level security;
alter table public.department_mapping enable row level security;
alter table public.employees          enable row level security;
alter table public.import_log         enable row level security;
alter table public.app_users          enable row level security;

-- departments: read for authenticated, write for admin
drop policy if exists departments_select on public.departments;
create policy departments_select on public.departments
  for select to authenticated using (true);
drop policy if exists departments_admin_write on public.departments;
create policy departments_admin_write on public.departments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- department_mapping: read for authenticated, write for admin
drop policy if exists department_mapping_select on public.department_mapping;
create policy department_mapping_select on public.department_mapping
  for select to authenticated using (true);
drop policy if exists department_mapping_admin_write on public.department_mapping;
create policy department_mapping_admin_write on public.department_mapping
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- employees: select for any app user (admin/viewer), restricted to allowed_departments when set
drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees
  for select to authenticated
  using (
    public.current_app_role() is not null
    and (
      public.my_allowed_departments() is null
      or department = any (public.my_allowed_departments())
    )
  );
drop policy if exists employees_admin_insert on public.employees;
create policy employees_admin_insert on public.employees
  for insert to authenticated with check (public.is_admin());
drop policy if exists employees_admin_update on public.employees;
create policy employees_admin_update on public.employees
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists employees_admin_delete on public.employees;
create policy employees_admin_delete on public.employees
  for delete to authenticated using (public.is_admin());

-- import_log: read for authenticated app users, write for admin
drop policy if exists import_log_select on public.import_log;
create policy import_log_select on public.import_log
  for select to authenticated using (public.current_app_role() is not null);
drop policy if exists import_log_admin_write on public.import_log;
create policy import_log_admin_write on public.import_log
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- app_users: users can read their own row; admins read/write all
drop policy if exists app_users_select_self on public.app_users;
create policy app_users_select_self on public.app_users
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists app_users_admin_write on public.app_users;
create policy app_users_admin_write on public.app_users
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 6. Tenure helpers
-- ---------------------------------------------------------------------
-- Three methods, because the reference Google Sheet uses two of them:
--   'calendar'  : (year*12+month) difference, ignores day-of-month.
--                 Matches the sheet's leaver list + tenure buckets.
--   'completed' : whole months completed (like Excel DATEDIF "m").
--                 Matches the sheet's Avg / Median KPI cells.
--   'days'      : round((exit - joined) / 30.44)  (spec formula).

create or replace function public.months_worked(p_joined date, p_exit date, p_method text default 'calendar')
returns int
language sql immutable
as $$
  select case
    when p_joined is null or p_exit is null then null
    when p_method = 'completed' then
      (extract(year from age(p_exit, p_joined)) * 12 + extract(month from age(p_exit, p_joined)))::int
    when p_method = 'days' then
      round((p_exit - p_joined) / 30.44)::int
    else
      ((extract(year from p_exit) - extract(year from p_joined)) * 12
       + (extract(month from p_exit) - extract(month from p_joined)))::int
  end;
$$;

create or replace function public.tenure_label(p_months int)
returns text
language sql immutable
as $$
  select case when p_months is null then null
              else (p_months / 12)::text || ' Year ' || (p_months % 12)::text || ' Month' end;
$$;

create or replace function public.tenure_bucket(p_months int)
returns text
language sql immutable
as $$
  select case
    when p_months is null then null
    when p_months <= 2  then '0-2'
    when p_months <= 6  then '3-6'
    when p_months <= 12 then '7-12'
    when p_months <= 18 then '13-18'
    when p_months <= 24 then '19-24'
    else '24+' end;
$$;

-- ---------------------------------------------------------------------
-- 7. Import RPC (admin only, security definer, idempotent upsert)
-- ---------------------------------------------------------------------
-- p_rows: array of objects with snake_case keys and ISO dates (YYYY-MM-DD).
-- p_rejected: client-side rejected rows [{row, employee_number, reason}]
-- Only rows whose data actually changed are counted as "updated".

create or replace function public.import_employees(
  p_rows       jsonb,
  p_file_name  text  default null,
  p_rejected   jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_inserted   int := 0;
  v_updated    int := 0;
  v_unchanged  int := 0;
  v_rejected   int := 0;
  v_errors     jsonb := coalesce(p_rejected, '[]'::jsonb);
  v_log_id     bigint;
  r            record;
begin
  if not public.is_admin() then
    raise exception 'Only admins can import employees' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;

  drop table if exists _import_rows;
  create temp table _import_rows on commit drop as
  select
    nullif(trim(x.employee_number), '')          as employee_number,
    nullif(trim(x.full_name), '')                as full_name,
    nullif(trim(x.work_email), '')               as work_email,
    nullif(trim(x.gender), '')                   as gender,
    nullif(trim(x.location), '')                 as location,
    nullif(trim(x.business_unit), '')            as business_unit,
    nullif(trim(x.department_raw), '')           as department_raw,
    nullif(trim(x.sub_department), '')           as sub_department,
    nullif(trim(x.job_title), '')                as job_title,
    nullif(trim(x.reporting_to), '')             as reporting_to,
    nullif(trim(x.reporting_manager_emp_no), '') as reporting_manager_emp_no,
    nullif(trim(x.worker_type), '')              as worker_type,
    nullif(trim(x.time_type), '')                as time_type,
    nullif(trim(x.employment_status), '')        as employment_status,
    nullif(trim(x.exit_status), '')              as exit_status,
    nullif(trim(x.termination_type), '')         as termination_type,
    nullif(trim(x.termination_reason), '')       as termination_reason,
    nullif(trim(x.resignation_note), '')         as resignation_note,
    x.date_joined,
    x.exit_date,
    x.ord
  from jsonb_to_recordset(p_rows) as x(
    employee_number text, full_name text, work_email text, gender text, location text,
    business_unit text, department_raw text, sub_department text, job_title text,
    reporting_to text, reporting_manager_emp_no text, worker_type text, time_type text,
    employment_status text, exit_status text, termination_type text, termination_reason text,
    resignation_note text, date_joined date, exit_date date, ord int
  );

  -- Server-side validation (belt and braces; the client already filtered these)
  for r in
    select * from _import_rows
    where employee_number is null
       or date_joined is null
       or (exit_date is not null and exit_date < date_joined)
  loop
    v_rejected := v_rejected + 1;
    v_errors := v_errors || jsonb_build_object(
      'row', r.ord,
      'employee_number', r.employee_number,
      'reason', case
        when r.employee_number is null then 'Missing Employee Number'
        when r.date_joined is null then 'Missing/invalid Date Joined'
        else 'Exit Date is before Date Joined' end);
  end loop;

  delete from _import_rows
  where employee_number is null
     or date_joined is null
     or (exit_date is not null and exit_date < date_joined);

  -- Duplicate employee numbers within the file: keep the last occurrence
  delete from _import_rows a
  using _import_rows b
  where a.employee_number = b.employee_number and a.ord < b.ord;

  with up as (
    insert into public.employees as e (
      employee_number, full_name, work_email, gender, location, business_unit,
      department_raw, sub_department, job_title, reporting_to, reporting_manager_emp_no,
      worker_type, time_type, employment_status, exit_status, termination_type,
      termination_reason, resignation_note, date_joined, exit_date
    )
    select
      employee_number, full_name, work_email, gender, location, business_unit,
      department_raw, sub_department, job_title, reporting_to, reporting_manager_emp_no,
      worker_type, time_type, employment_status, exit_status, termination_type,
      termination_reason, resignation_note, date_joined, exit_date
    from _import_rows
    on conflict (employee_number) do update set
      full_name = excluded.full_name,
      work_email = excluded.work_email,
      gender = excluded.gender,
      location = excluded.location,
      business_unit = excluded.business_unit,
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
      termination_reason = excluded.termination_reason,
      resignation_note = excluded.resignation_note,
      date_joined = excluded.date_joined,
      exit_date = excluded.exit_date,
      updated_at = now()
    where (e.full_name, e.work_email, e.gender, e.location, e.business_unit, e.department_raw,
           e.sub_department, e.job_title, e.reporting_to, e.reporting_manager_emp_no,
           e.worker_type, e.time_type, e.employment_status, e.exit_status, e.termination_type,
           e.termination_reason, e.resignation_note, e.date_joined, e.exit_date)
          is distinct from
          (excluded.full_name, excluded.work_email, excluded.gender, excluded.location,
           excluded.business_unit, excluded.department_raw, excluded.sub_department,
           excluded.job_title, excluded.reporting_to, excluded.reporting_manager_emp_no,
           excluded.worker_type, excluded.time_type, excluded.employment_status,
           excluded.exit_status, excluded.termination_type, excluded.termination_reason,
           excluded.resignation_note, excluded.date_joined, excluded.exit_date)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
    into v_inserted, v_updated
  from up;

  select count(*) - v_inserted - v_updated into v_unchanged from _import_rows;

  insert into public.import_log (uploaded_by, file_name, rows_total, rows_inserted, rows_updated, rows_rejected, errors)
  values (auth.uid(), p_file_name,
          jsonb_array_length(p_rows) + jsonb_array_length(coalesce(p_rejected, '[]'::jsonb)),
          v_inserted, v_updated, v_rejected, v_errors)
  returning id into v_log_id;

  return jsonb_build_object(
    'import_id', v_log_id,
    'rows_total', jsonb_array_length(p_rows) + jsonb_array_length(coalesce(p_rejected, '[]'::jsonb)),
    'rows_inserted', v_inserted,
    'rows_updated', v_updated,
    'rows_unchanged', v_unchanged,
    'rows_rejected', v_rejected,
    'errors', v_errors
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Filter options RPC (cascading)
-- ---------------------------------------------------------------------
-- Security definer (no RLS inside), so it applies the caller's
-- allowed_departments explicitly via scoped_employees().

create or replace function public.scoped_employees()
returns setof public.employees
language sql stable security definer
set search_path = public
as $$
  select e.*
  from public.employees e
  where public.current_app_role() is not null
    and (public.my_allowed_departments() is null
         or e.department = any (public.my_allowed_departments()));
$$;

create or replace function public.get_filter_options(
  p_departments     text[] default null,
  p_sub_departments text[] default null
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with base as (
    select * from public.scoped_employees() e
    where (p_departments is null or e.department = any (p_departments))
  ),
  deps as (
    select e.department as name, min(d.sort_order) as sort_order
    from public.scoped_employees() e
    left join public.departments d on d.name = e.department
    where e.department is not null
    group by e.department
  ),
  subs as (
    select distinct sub_department as name from base where sub_department is not null
  ),
  mgrs as (
    select reporting_to as name, count(*) as headcount
    from base
    where reporting_to is not null
      and (p_sub_departments is null or sub_department = any (p_sub_departments))
    group by reporting_to
  )
  select jsonb_build_object(
    'departments',     coalesce((select jsonb_agg(name order by sort_order nulls last, name) from deps), '[]'::jsonb),
    'sub_departments', coalesce((select jsonb_agg(name order by name) from subs), '[]'::jsonb),
    'managers',        coalesce((select jsonb_agg(jsonb_build_object('name', name, 'headcount', headcount) order by name) from mgrs), '[]'::jsonb),
    'min_date',        (select min(date_joined) from public.scoped_employees()),
    'max_date',        (select greatest(max(date_joined), max(exit_date)) from public.scoped_employees())
  );
$$;

-- ---------------------------------------------------------------------
-- 9. Metrics RPC
-- ---------------------------------------------------------------------
-- Definitions (match the reference Google Sheet):
--   active in period (incl. resigned): date_joined <= p_end AND (exit_date IS NULL OR exit_date >= p_start)
--   resigned: exit_date BETWEEN p_start AND p_end
--   attrition % = resigned / active * 100 (2 dp)
-- Security definer; access scope enforced via scoped_employees().

create or replace function public.get_attrition(
  p_start           date,
  p_end             date,
  p_departments     text[] default null,
  p_sub_departments text[] default null,
  p_managers        text[] default null,
  p_tenure_method   text   default 'calendar'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_active   int;
  v_resigned int;
  v_avg      numeric;
  v_median   numeric;
  v_buckets  jsonb;
  v_trend    jsonb;
  v_by_dept  jsonb;
  v_by_mgr   jsonb;
  v_by_reason jsonb;
  v_by_title jsonb;
  v_leavers  jsonb;
begin
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'Invalid date range';
  end if;
  if p_tenure_method not in ('calendar', 'completed', 'days') then
    raise exception 'Invalid tenure method: %', p_tenure_method;
  end if;
  if public.current_app_role() is null then
    raise exception 'Access pending: ask an admin to grant you a role' using errcode = '42501';
  end if;

  -- Scoped population (filters applied) with period flags
  drop table if exists _pop;
  create temp table _pop on commit drop as
  select
    e.*,
    (e.date_joined <= p_end and (e.exit_date is null or e.exit_date >= p_start))  as is_active,
    (e.exit_date between p_start and p_end)                                        as is_leaver,
    case when e.exit_date is not null
         then public.months_worked(e.date_joined, e.exit_date, p_tenure_method) end as months
  from public.scoped_employees() e
  where (p_departments     is null or e.department     = any (p_departments))
    and (p_sub_departments is null or e.sub_department = any (p_sub_departments))
    and (p_managers        is null or e.reporting_to   = any (p_managers));

  select count(*) filter (where is_active), count(*) filter (where is_leaver)
    into v_active, v_resigned
  from _pop;

  select round(avg(months)::numeric, 1), percentile_cont(0.5) within group (order by months)
    into v_avg, v_median
  from _pop where is_leaver;

  -- Tenure buckets (fixed order, zero-filled)
  select jsonb_agg(jsonb_build_object('bucket', b.bucket, 'count', coalesce(c.cnt, 0)) order by b.ord)
    into v_buckets
  from (values ('0-2',1),('3-6',2),('7-12',3),('13-18',4),('19-24',5),('24+',6)) as b(bucket, ord)
  left join (
    select public.tenure_bucket(months) as bucket, count(*) as cnt
    from _pop where is_leaver group by 1
  ) c on c.bucket = b.bucket;

  -- Monthly trend (months clipped to the selected range)
  select jsonb_agg(jsonb_build_object(
           'month', to_char(m.ms, 'YYYY-MM'),
           'active', m.active,
           'resigned', m.resigned,
           'attrition_pct', case when m.active > 0 then round(m.resigned::numeric / m.active * 100, 2) else 0 end,
           'avg_months', m.avg_months,
           'median_months', m.median_months
         ) order by m.ms)
    into v_trend
  from (
    select
      g.ms,
      (select count(*) from _pop p
        where p.date_joined <= least((g.ms + interval '1 month' - interval '1 day')::date, p_end)
          and (p.exit_date is null or p.exit_date >= greatest(g.ms::date, p_start))) as active,
      (select count(*) from _pop p
        where p.exit_date between greatest(g.ms::date, p_start)
                              and least((g.ms + interval '1 month' - interval '1 day')::date, p_end)) as resigned,
      (select round(avg(months)::numeric, 1) from _pop p
        where p.exit_date between greatest(g.ms::date, p_start)
                              and least((g.ms + interval '1 month' - interval '1 day')::date, p_end)) as avg_months,
      (select percentile_cont(0.5) within group (order by months) from _pop p
        where p.exit_date between greatest(g.ms::date, p_start)
                              and least((g.ms + interval '1 month' - interval '1 day')::date, p_end)) as median_months
    from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') as g(ms)
  ) m;

  -- Breakdown: by department
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', coalesce(department, '(none)'), 'active', a, 'resigned', r,
           'attrition_pct', case when a > 0 then round(r::numeric / a * 100, 2) else 0 end
         ) order by (case when a > 0 then r::numeric / a else 0 end) desc, r desc, department), '[]'::jsonb)
    into v_by_dept
  from (select department, count(*) filter (where is_active) a, count(*) filter (where is_leaver) r
        from _pop where is_active group by department) d;

  -- Breakdown: by manager (reporting_to)
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', coalesce(reporting_to, '(none)'), 'active', a, 'resigned', r,
           'attrition_pct', case when a > 0 then round(r::numeric / a * 100, 2) else 0 end
         ) order by (case when a > 0 then r::numeric / a else 0 end) desc, r desc, reporting_to), '[]'::jsonb)
    into v_by_mgr
  from (select reporting_to, count(*) filter (where is_active) a, count(*) filter (where is_leaver) r
        from _pop where is_active group by reporting_to) d;

  -- Breakdown: termination reason (leavers only)
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', coalesce(termination_reason, '(not recorded)'), 'count', c,
           'share_pct', case when v_resigned > 0 then round(c::numeric / v_resigned * 100, 2) else 0 end
         ) order by c desc, termination_reason), '[]'::jsonb)
    into v_by_reason
  from (select termination_reason, count(*) c from _pop where is_leaver group by termination_reason) d;

  -- Breakdown: by job title
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', coalesce(job_title, '(none)'), 'active', a, 'resigned', r,
           'attrition_pct', case when a > 0 then round(r::numeric / a * 100, 2) else 0 end
         ) order by (case when a > 0 then r::numeric / a else 0 end) desc, r desc, job_title), '[]'::jsonb)
    into v_by_title
  from (select job_title, count(*) filter (where is_active) a, count(*) filter (where is_leaver) r
        from _pop where is_active group by job_title) d;

  -- Leaver list
  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_number', employee_number,
           'full_name', full_name,
           'job_title', job_title,
           'department', department,
           'sub_department', sub_department,
           'reporting_to', reporting_to,
           'date_joined', date_joined,
           'exit_date', exit_date,
           'months', months,
           'tenure', public.tenure_label(months),
           'termination_type', termination_type,
           'termination_reason', termination_reason
         ) order by exit_date, employee_number), '[]'::jsonb)
    into v_leavers
  from _pop where is_leaver;

  return jsonb_build_object(
    'period', jsonb_build_object('start', p_start, 'end', p_end),
    'tenure_method', p_tenure_method,
    'kpis', jsonb_build_object(
      'active', v_active,
      'resigned', v_resigned,
      'attrition_pct', case when v_active > 0 then round(v_resigned::numeric / v_active * 100, 2) else 0 end,
      'avg_months', v_avg,
      'median_months', v_median
    ),
    'tenure_buckets', v_buckets,
    'monthly_trend', coalesce(v_trend, '[]'::jsonb),
    'by_department', v_by_dept,
    'by_manager', v_by_mgr,
    'by_reason', v_by_reason,
    'by_job_title', v_by_title,
    'leavers', v_leavers
  );
end;
$$;

-- Admin helpers for the Upload / Mappings pages (RPCs are not subject to
-- the PostgREST max-rows cap that plain table selects are).
create or replace function public.list_employee_numbers()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select case when public.is_admin()
              then coalesce(array_agg(employee_number), '{}'::text[]) end
  from public.employees;
$$;

create or replace function public.get_department_rollup()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public.is_admin() then coalesce((
    select jsonb_agg(jsonb_build_object(
             'department_raw', coalesce(department_raw, '(blank)'),
             'department', coalesce(department, '(blank)'),
             'headcount', c) order by department_raw)
    from (select department_raw, department, count(*) c
          from public.employees group by 1, 2) d
  ), '[]'::jsonb) end;
$$;

-- ---------------------------------------------------------------------
-- 10. User management RPCs (admin only)
-- ---------------------------------------------------------------------

create or replace function public.list_app_users()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public.is_admin() then
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', u.id, 'email', u.email, 'role', a.role,
        'allowed_departments', a.allowed_departments,
        'last_sign_in_at', u.last_sign_in_at,
        'created_at', u.created_at
      ) order by (a.role is null), u.email)
      from auth.users u
      left join public.app_users a on a.user_id = u.id
    ), '[]'::jsonb)
  else null end;
$$;

-- Grant/update access by e-mail. The person must have signed up first.
create or replace function public.upsert_app_user(
  p_email               text,
  p_role                text,
  p_allowed_departments text[] default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage users' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'viewer') then
    raise exception 'Invalid role';
  end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then
    raise exception 'No auth user with e-mail %. Ask them to sign up first.', p_email;
  end if;
  insert into public.app_users (user_id, role, allowed_departments)
  values (v_uid, p_role, p_allowed_departments)
  on conflict (user_id) do update
    set role = excluded.role, allowed_departments = excluded.allowed_departments;
  return jsonb_build_object('user_id', v_uid, 'email', p_email, 'role', p_role, 'allowed_departments', p_allowed_departments);
end;
$$;

create or replace function public.remove_app_user(p_user_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage users' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot remove your own access';
  end if;
  delete from public.app_users where user_id = p_user_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Grants (anon gets nothing; authenticated gets RPCs + tables via RLS)
-- ---------------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;

grant usage on schema public to authenticated;
grant select on public.departments, public.department_mapping, public.employees, public.import_log, public.app_users to authenticated;
grant insert, update, delete on public.departments, public.department_mapping, public.app_users to authenticated; -- RLS restricts to admin

grant execute on function public.current_app_role(), public.is_admin(), public.my_allowed_departments(),
  public.get_my_profile(), public.canonical_department(text),
  public.months_worked(date, date, text), public.tenure_label(int), public.tenure_bucket(int),
  public.import_employees(jsonb, text, jsonb),
  public.scoped_employees(), public.get_filter_options(text[], text[]),
  public.list_employee_numbers(), public.get_department_rollup(),
  public.get_attrition(date, date, text[], text[], text[], text),
  public.list_app_users(), public.upsert_app_user(text, text, text[]), public.remove_app_user(uuid)
to authenticated;

-- =====================================================================
-- "Include training team" filter on the dashboard.
-- Training team = employees whose reporting manager is listed in
-- public.training_team_managers. When the dashboard sends the request
-- header  x-exclude-training: 1  (checkbox unticked), scoped_employees()
-- leaves those employees out, so every KPI, chart, dropdown and drill-down
-- that reads through it agrees. No header = everyone included (default).
-- =====================================================================

create table if not exists public.training_team_managers (
  manager_name text primary key,
  added_at     timestamptz not null default now()
);
alter table public.training_team_managers enable row level security;   -- read only through the functions below

insert into public.training_team_managers (manager_name) values ('Harit B Unni')
on conflict do nothing;

-- True when the current API request asked to leave the training team out.
create or replace function public.exclude_training_requested()
returns boolean
language sql stable
as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-exclude-training', '') = '1';
$$;

create or replace function public.scoped_employees()
returns setof public.employees
language sql stable security definer
set search_path = public
as $$
  select e.*
  from public.employees e
  where public.current_app_role() is not null
    and (public.my_allowed_departments() is null
         or e.department = any (public.my_allowed_departments()))
    and (not public.exclude_training_requested()
         or e.reporting_to is null
         or e.reporting_to not in (select manager_name from public.training_team_managers));
$$;

-- Names shown in the checkbox tooltip
create or replace function public.get_training_managers()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select case when public.has_app_access()
              then coalesce(array_agg(manager_name order by manager_name), '{}'::text[])
              else '{}'::text[] end
  from public.training_team_managers;
$$;
grant execute on function public.get_training_managers() to authenticated;

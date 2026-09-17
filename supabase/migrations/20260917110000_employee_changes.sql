-- =====================================================================
-- Change history: every field the HR sync changes on an employee is
-- recorded as old -> new, so "what changed today?" can be answered.
-- Run this, THEN re-run supabase/hr_source_03_sync.sql (updated sync).
-- =====================================================================

create table if not exists public.employee_changes (
  id               bigint generated always as identity primary key,
  changed_at       timestamptz not null default now(),
  source           text not null,                 -- 'sync' | 'upload'
  employee_number  text not null,
  field            text not null,                 -- 'new_employee' for first appearance
  old_value        text,
  new_value        text
);
create index if not exists employee_changes_changed_at_idx on public.employee_changes (changed_at desc);
create index if not exists employee_changes_emp_idx on public.employee_changes (employee_number);

alter table public.employee_changes enable row level security;
revoke all on public.employee_changes from anon, authenticated;

-- Admin-only: changes since a timestamp, newest first, with names
create or replace function public.get_recent_changes(p_since timestamptz default now() - interval '7 days', p_limit int default 500)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when not public.is_admin() then null else coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'changed_at', c.changed_at, 'source', c.source,
      'employee_number', c.employee_number, 'full_name', e.full_name,
      'department', e.department, 'job_title', e.job_title,
      'field', c.field, 'old_value', c.old_value, 'new_value', c.new_value
    ) order by c.changed_at desc, c.employee_number, c.field)
    from (select * from public.employee_changes where changed_at >= p_since order by changed_at desc limit p_limit) c
    left join public.employees e on e.employee_number = c.employee_number
  ), '[]'::jsonb) end;
$$;

grant execute on function public.get_recent_changes(timestamptz, int) to authenticated;

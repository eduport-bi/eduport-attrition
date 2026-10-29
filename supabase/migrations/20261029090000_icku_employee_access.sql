-- =====================================================================
-- Access check used by the `icku-employee` Edge Function, which now serves
-- the attendance and leave sections of an employee profile from the ICKU
-- partner API (the hr_src Postgres link was retired by ICKU).
-- Viewers restricted to departments can only look up people in them.
-- =====================================================================

create or replace function public.can_view_employee(p_employee_number text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.scoped_employees() where employee_number = p_employee_number);
$$;
grant execute on function public.can_view_employee(text) to authenticated;

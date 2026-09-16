-- =====================================================================
-- Acceptance test vs the reference Google Sheet
-- Department = Mentorship (Online), period 2026-04-01 .. 2026-05-31
-- Expected (sheet): active 167, resigned 26, attrition 15.57%,
--                   avg months 4.0, median 3, buckets 0-2: 9, 3-6: 13, 7-12: 4
-- Run in the Supabase SQL editor while logged in as an admin
-- (the SQL editor runs as postgres, so RLS is bypassed there).
-- =====================================================================

-- 1. Headline numbers for each tenure method
select m as tenure_method,
       (r->'kpis'->>'active')::int          as active,
       (r->'kpis'->>'resigned')::int        as resigned,
       (r->'kpis'->>'attrition_pct')::numeric as attrition_pct,
       (r->'kpis'->>'avg_months')::numeric  as avg_months,
       (r->'kpis'->>'median_months')::numeric as median_months,
       (select string_agg(b->>'bucket' || ': ' || (b->>'count'), ', ' order by o)
          from jsonb_array_elements(r->'tenure_buckets') with ordinality as t(b, o)) as buckets
from unnest(array['calendar','completed','days']) as m,
     lateral (select public.get_attrition('2026-04-01','2026-05-31', array['Mentorship (Online)'], null, null, m) as r) x;

-- 2. Per-employee months under each method, so any difference from the sheet
--    can be traced to specific people.
select employee_number, full_name, job_title, date_joined, exit_date,
       public.months_worked(date_joined, exit_date, 'calendar')  as months_calendar,
       public.months_worked(date_joined, exit_date, 'completed') as months_completed,
       public.months_worked(date_joined, exit_date, 'days')      as months_days_30_44,
       round((exit_date - date_joined) / 30.44, 2)               as exact_days_30_44
from public.employees
where department = 'Mentorship (Online)'
  and exit_date between '2026-04-01' and '2026-05-31'
order by exit_date, employee_number;

-- 3. Active population (should be 167). Anyone here who is NOT in the sheet's
--    "Total Active Count Inc Resigned" (or vice versa) explains an active-count gap.
select employee_number, full_name, date_joined, exit_date, employment_status, department_raw
from public.employees
where department = 'Mentorship (Online)'
  and date_joined <= '2026-05-31'
  and (exit_date is null or exit_date >= '2026-04-01')
order by employee_number;

-- 4. Raw department names that roll up to Mentorship (Online) via mappings
--    (if the sheet used a different roll-up, the active count will differ).
select department_raw, count(*)
from public.employees
where department = 'Mentorship (Online)'
group by 1 order by 2 desc;

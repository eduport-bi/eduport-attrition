-- =====================================================================
-- Attrition risk predictions (written by ml/train_predict.py on GitHub
-- Actions). Admin-only read via get_attrition_risk(). Run in SQL editor.
-- =====================================================================

create table if not exists public.attrition_model_runs (
  id                   bigint generated always as identity primary key,
  as_of                date not null,
  model_version        text not null,
  horizon_days         int  not null,
  train_rows           int,
  train_positives      int,
  snapshots            int,
  val_auc              numeric,
  val_avg_precision    numeric,
  val_precision_top10  numeric,
  val_recall_top10     numeric,
  feature_importance   jsonb,
  employees_scored     int,
  high_count           int,
  medium_count         int,
  notes                text,
  created_at           timestamptz not null default now()
);

create table if not exists public.attrition_risk (
  as_of            date not null,
  employee_number  text not null,
  probability      numeric not null,
  risk_score       numeric not null,          -- 0..100
  risk_band        text not null check (risk_band in ('High','Medium','Low')),
  top_factors      jsonb not null default '[]'::jsonb,
  features         jsonb,
  run_id           bigint references public.attrition_model_runs (id) on delete cascade,
  primary key (as_of, employee_number)
);
create index if not exists attrition_risk_as_of_idx on public.attrition_risk (as_of desc);

alter table public.attrition_model_runs enable row level security;
alter table public.attrition_risk       enable row level security;
-- No direct table access for app users; everything goes through the RPC below.
revoke all on public.attrition_model_runs, public.attrition_risk from anon, authenticated;

-- Latest run + scores for current employees (admin only)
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
    join public.employees e on e.employee_number = k.employee_number
    left join public.attrition_risk p on p.employee_number = k.employee_number and p.run_id = (select id from prev_run)
    where e.exit_date is null
  )
  select case when not public.is_admin() then null else jsonb_build_object(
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

grant execute on function public.get_attrition_risk() to authenticated;

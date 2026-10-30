-- =====================================================================
-- Local mirror of ICKU attendance and approved leave, filled daily from the
-- partner API by the Edge Function `icku-attendance-sync`. The risk model
-- (ml/train_predict.py) reads these instead of the retired hr_src link.
-- ICKU's own records start in August 2026, so the mirror grows from there.
--
-- >>> Replace <SYNC_SECRET> with the SYNC_SECRET Edge Function secret.
-- =====================================================================

create table if not exists public.attendance_days (
  employee_number text    not null,
  work_date       date    not null,
  state           text    not null,        -- present | absent | on-leave | week-off | holiday
  clock_in_min    integer,                 -- minutes after midnight
  clock_out_min   integer,
  hours           numeric(6,2),
  half_day        boolean not null default false,
  source          text,                    -- Biometric | Web Check-in | Regularization
  synced_at       timestamptz not null default now(),
  primary key (employee_number, work_date)
);
create index if not exists attendance_days_date_idx on public.attendance_days (work_date);

create table if not exists public.leave_days (
  employee_number text    not null,
  leave_date      date    not null,
  half            boolean not null default false,
  half_period     text,                    -- forenoon | afternoon
  until           date,                    -- end of the unbroken run of approved leave
  synced_at       timestamptz not null default now(),
  primary key (employee_number, leave_date)
);
create index if not exists leave_days_date_idx on public.leave_days (leave_date);

-- Service role only (no policies): the dashboard reads attendance live from the API.
alter table public.attendance_days enable row level security;
alter table public.leave_days      enable row level security;

create table if not exists public.attendance_sync_state (
  id            int primary key default 1,
  last_run_at   timestamptz,
  last_date     date,
  last_result   jsonb,
  last_error    text
);
insert into public.attendance_sync_state (id) values (1) on conflict do nothing;
alter table public.attendance_sync_state enable row level security;

-- Daily at 09:15 IST, after the 09:00 employee sync
select cron.unschedule(jobid) from cron.job where jobname = 'icku-attendance-sync';
select cron.schedule(
  'icku-attendance-sync',
  '45 3 * * *',
  $$
  select net.http_post(
    url     := 'https://sbdqdbgwqpndedegggxb.supabase.co/functions/v1/icku-attendance-sync',
    headers := '{"Content-Type":"application/json","x-sync-secret":"<SYNC_SECRET>"}'::jsonb,
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

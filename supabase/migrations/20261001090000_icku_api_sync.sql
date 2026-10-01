-- =====================================================================
-- Switch the daily employee sync from the Postgres link (hr_src) to the
-- ICKU partner API, served by the Edge Function `icku-sync`.
--   * employees.source tells where a row came from
--   * the old hr-employee-sync cron job is removed
--   * a new cron job calls the Edge Function daily at 09:00 IST
--
-- >>> Replace <SYNC_SECRET> below with the same value you store as the
-- >>> Edge Function secret SYNC_SECRET (any long random string).
-- =====================================================================

alter table public.employees add column if not exists source text;   -- 'icku_roster' | 'keka_register' | 'upload'

create extension if not exists pg_net;
create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname in ('hr-employee-sync', 'icku-api-sync');

select cron.schedule(
  'icku-api-sync',
  '30 3 * * *',   -- 09:00 IST
  $$
  select net.http_post(
    url     := 'https://sbdqdbgwqpndedegggxb.supabase.co/functions/v1/icku-sync',
    headers := '{"Content-Type":"application/json","x-sync-secret":"<SYNC_SECRET>"}'::jsonb,
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Helpful view of the last few cron runs (run manually when checking)
-- select jobname, status, return_message, start_time from cron.job_run_details
--   join cron.job using (jobid) where jobname = 'icku-api-sync' order by start_time desc limit 5;

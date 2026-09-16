-- =====================================================================
-- Step 1: connect this Supabase project to the read-only HR database
-- (schema "da") using postgres_fdw. Run in the Supabase SQL editor.
--
-- >>> Replace <HR_DB_PASSWORD> below with the da_reader password before
-- >>> running. Nothing else needs editing.
-- =====================================================================

create extension if not exists postgres_fdw;

-- Foreign server = the HR database (Supabase pooler, session mode, SSL)
drop server if exists hr_src cascade;
create server hr_src
  foreign data wrapper postgres_fdw
  options (
    host    'aws-0-ap-northeast-1.pooler.supabase.com',
    port    '5432',
    dbname  'postgres',
    sslmode 'require',
    fetch_size '1000'
  );

-- Credentials used by postgres (the role that runs the sync) to log in there
create user mapping for postgres
  server hr_src
  options (user 'da_reader.wmhibwkcscbvdiroymrr', password '<HR_DB_PASSWORD>');

-- Mirror the remote "da" schema locally as foreign tables under hr_src
create schema if not exists hr_src;
import foreign schema da from server hr_src into hr_src;

-- Lock it down: only the sync job (running as postgres) reads it.
revoke all on schema hr_src from anon, authenticated, public;
revoke all on all tables in schema hr_src from anon, authenticated, public;

-- ---------------------------------------------------------------------
-- Discovery: what did we get? Copy the output of these two queries back
-- so the sync mapping can be written against the real column names.
-- ---------------------------------------------------------------------
select foreign_table_name as table_name
from information_schema.foreign_tables
where foreign_table_schema = 'hr_src'
order by 1;

select table_name, ordinal_position as pos, column_name, data_type
from information_schema.columns
where table_schema = 'hr_src'
order by table_name, ordinal_position;

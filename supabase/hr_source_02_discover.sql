-- Compact view of the HR source schema: one row per table with its columns.
-- Run in the Supabase SQL editor, then Export > CSV (or copy the cells) and
-- paste the result back.
select
  c.table_name,
  count(*) as n_cols,
  string_agg(c.column_name || ':' || c.data_type, ', ' order by c.ordinal_position) as columns
from information_schema.columns c
where c.table_schema = 'hr_src'
group by c.table_name
order by c.table_name;

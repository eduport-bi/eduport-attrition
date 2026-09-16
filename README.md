# Eduport Attrition Dashboard

Employee attrition analytics for Eduport Academy, fed by the icku HRMS
"All Employees Master Data" export.

- **Database / auth / API:** Supabase (Postgres + RLS + RPC). All metric math runs in Postgres.
- **Frontend:** React + Vite + TypeScript + Tailwind + Recharts, hosted on Cloudflare Pages.
- **Security:** only the anon key is in the browser. Every table has RLS; writes go through
  `security definer` RPCs that check `is_admin()`. PII columns are stripped in the browser before upload.

---

## 1. Project layout

```
supabase/migrations/20260916000000_init.sql   schema, RLS, RPCs, seeds
supabase/acceptance_test.sql                  checks against the reference Google Sheet
public/_redirects                             SPA routing for Cloudflare Pages
src/lib/supabase.ts                           Supabase client (anon key)
src/lib/parseExport.ts                        CSV/XLSX parser + PII stripping
src/lib/dates.ts                              DD-Mon-YYYY parsing, presets, month lists
src/hooks/useFilters.ts                       filter state <-> URL query params
src/hooks/useAttrition.ts                     React Query wrappers for the RPCs
src/hooks/useAuth.tsx                         session + app_users profile
src/components/filters/*                      FilterBar, MultiSelect, DateFilter
src/components/charts/*                       Trend, Tenure, Department, Reasons, BreakdownTable
src/components/LeaverTable.tsx                sortable / searchable / paginated / CSV export
src/pages/{Dashboard,Upload,Mappings,Users,Login,AccessPending}.tsx
```

---

## 2. Supabase setup (one time)

1. **Create a project** at <https://supabase.com/dashboard> (region: closest to Kerala, e.g. Mumbai / `ap-south-1`).
2. **Run the migration**
   - Dashboard: *SQL Editor* > *New query* > paste the whole of
     `supabase/migrations/20260916000000_init.sql` > *Run*. It is idempotent; re-running is safe.
   - or CLI: `supabase link --project-ref <ref>` then `supabase db push`.
3. **Auth provider**
   - *Authentication* > *Providers* > **Email**: enabled (default). Keep "Confirm email" on.
   - Optional **Google**: enable it, paste the OAuth client id/secret from Google Cloud Console,
     and add `https://<ref>.supabase.co/auth/v1/callback` as an authorised redirect URI in Google.
     Then set `VITE_ENABLE_GOOGLE_AUTH=true` in the frontend env.
4. **URL configuration** (*Authentication* > *URL Configuration*)
   - Site URL: `https://<your-pages-domain>.pages.dev` (or your custom domain)
   - Redirect URLs: add `https://<your-pages-domain>.pages.dev/**` and `http://localhost:5173/**`
5. **First admin**
   - Sign up once through the app's login page (or *Authentication* > *Users* > *Add user*).
   - In *SQL Editor* run:

     ```sql
     insert into public.app_users (user_id, role)
     select id, 'admin' from auth.users where email = 'bi_team@eduport.ai'
     on conflict (user_id) do update set role = 'admin', allowed_departments = null;
     ```

   - From then on, admins manage everyone else on the **Users** page.
6. Copy **Project URL** and **anon public key** from *Project Settings* > *API*.

---

## 3. Local development

```bash
npm i
cp .env.example .env.local     # fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev                    # http://localhost:5173
npm run build                  # type-check + production build into dist/
```

---

## 4. Cloudflare Pages deployment

Live site: **https://eduport-attrition.pages.dev**

### Option A: deploy from this machine (current setup)

The project was created with Wrangler (the Cloudflare CLI) because the GitHub app connection
looped. Deploy any time with:

```bash
npm run deploy
```

First time on a new machine: `npx wrangler login` (approve in the browser). Env vars come from
`.env.local` at build time, so keep that file filled in.

### Option B: connect GitHub for automatic deploys (optional)

In Cloudflare > Workers & Pages > eduport-attrition > Settings > Builds, connect the GitHub repo
and set the env vars there. Then every push to `main` redeploys. Steps as originally planned:

1. Push this folder to a GitHub repo.
2. Cloudflare dashboard > *Workers & Pages* > *Create* > *Pages* > *Connect to Git* > pick the repo.
3. Build settings
   - Framework preset: **Vite** (or None)
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Root directory: `/` (or the sub-folder if the repo has more than this app)
4. *Environment variables* (Production **and** Preview):
   - `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = anon public key
   - `VITE_ENABLE_GOOGLE_AUTH` = `true` (optional)
   - `NODE_VERSION` = `20`
5. *Save and Deploy*. `public/_redirects` (`/* /index.html 200`) makes deep links work.
6. Optional: *Custom domains* > add e.g. `attrition.eduport.ai`, then put that domain in the
   Supabase Site URL / Redirect URLs (step 2.4).

---

## 5a. Automatic sync from the HR database (preferred)

The icku HR data is available as a read-only Postgres database (schema `da`, table
`employee_directory`). The dashboard's Supabase project reads it directly with `postgres_fdw`
and a `pg_cron` job copies employees into `public.employees` daily at 09:00 IST (03:30 UTC).

Setup (once, in the Supabase SQL editor):

1. `supabase/hr_source_01_connect.sql` — replace `<HR_DB_PASSWORD>` with the `da_reader`
   password, run. Creates the foreign server, user mapping and the `hr_src` schema of foreign tables.
2. `supabase/hr_source_03_sync.sql` — run as is. Creates `sync_employees_from_hr()`,
   the admin RPC `sync_employees_now()`, `get_sync_status()`, the `sync_state` table, schedules
   the cron job `hr-employee-sync` (`30 3 * * *`, i.e. 09:00 IST) and runs the first sync.

Behaviour:

- Upsert by employee number; only changed rows are rewritten; rows without employee number or
  joining date are rejected and logged in `import_log` (file name "HR database sync").
- `termination_reason` and `resignation_note` are **not** in the HR directory, so the sync never
  overwrites them. Upload the icku export occasionally to fill them.
- The header shows "Data as of <max updated_at_ist> IST". Admins get a **Sync now** button on the
  Upload page. Failures are recorded in `sync_state.last_error` and shown there.
- To change the password later: `alter user mapping for postgres server hr_src options (set password '<new>');`
- To pause: `select cron.unschedule('hr-employee-sync');`

## 5b. Manual refresh (fallback)

1. In icku: *Employees* > *All Employees Master Data* > export as CSV or XLSX
   (include relieved employees).
2. Open the dashboard as an admin > **Upload** > drop the file.
3. Check the preview: row count, new vs existing, and the rejected rows list
   (missing Employee Number, unparseable date, exit date before joining date).
   The PII columns that were stripped are listed. Nothing is written yet.
4. *Confirm import*. Rows are upserted by `Employee Number`; unchanged rows are left alone, so
   re-uploading the same file is a no-op. The run is recorded in `import_log`.
5. If the HRMS renamed a department, **Mappings** shows raw names that are neither canonical nor
   mapped. Add a mapping (raw -> canonical) and history rolls up immediately.

---

## 6. Metric definitions (`get_attrition`)

| Metric | Definition |
| --- | --- |
| Active (incl. resigned) | `date_joined <= p_end AND (exit_date IS NULL OR exit_date >= p_start)` |
| Resigned | `exit_date BETWEEN p_start AND p_end` |
| Attrition % | resigned / active x 100, 2 dp |
| Months worked (leavers) | see tenure method below |
| Tenure label | `X Year Y Month` from months |
| Buckets | 0-2, 3-6, 7-12, 13-18, 19-24, 24+ months |
| Monthly trend | same definitions per calendar month, clipped to the selected range |

### Tenure method

The reference Google Sheet uses **two different formulas** in the same tab, so the RPC takes a
`p_tenure_method` parameter (also a dropdown in the filter bar):

| Method | Formula | Matches in the sheet |
| --- | --- | --- |
| `calendar` (default) | `(year(exit)-year(joined))*12 + (month(exit)-month(joined))` | Leaver list "No of Months", Tenure buckets |
| `completed` | whole months completed, like Excel `DATEDIF(...,"m")` | Avg Months Worked, Median Months Worked |
| `days` | `round((exit - joined) / 30.44)` | (the formula in the original spec) |

For Mentorship (Online), 2026-04-01 to 2026-05-31:

| | calendar | completed | days/30.44 | Sheet |
| --- | --- | --- | --- | --- |
| Buckets 0-2 / 3-6 / 7-12 | 9 / 13 / 4 | 10 / 12 / 4 | 7 / 15 / 4 | 9 / 13 / 4 |
| Avg months | 4.5 | 4.0 | 4.5 | 4.0 |
| Median months | 4 | 3 | 4 | 3 |

(Computed from the 26 leavers listed in the sheet.) The 13 leavers whose month count differs
between `calendar` and `completed` are the ones whose exit day-of-month is earlier than their
joining day-of-month: EP1585, EP1659, EP1770, EP1787, EP1902, EP1939, EP2027, EP2032, EP2035,
EP2147, EP2172, EP2210, EP2291.

Run `supabase/acceptance_test.sql` after the first import to see the per-employee comparison.

---

## 7. Roles

| | viewer | admin |
| --- | --- | --- |
| Dashboard | yes (optionally limited to `allowed_departments`) | yes |
| Upload / Mappings / Users | no | yes |

Users who sign up but have no `app_users` row see **Access pending**.

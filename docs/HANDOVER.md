# Eduport Attrition Dashboard — handover

Last updated: 2 November 2026. Owner: BI team (bi_team@eduport.ai).

Credentials are **not** in this file. They live in `handover/SECRETS.md` (git-ignored, kept
by the BI team) and in the places listed under "Where each secret lives".

---

## 1. What it is

A web dashboard showing employee attrition for Eduport Academy: headcount, resignations,
attrition %, tenure of leavers, trends, department / manager / job-title breakdowns, joining-cohort
analysis, exit types, a Compare page, per-employee profiles (leave and attendance), and an
XGBoost resignation-risk score refreshed daily.

| Thing | Where |
|---|---|
| Live site | https://eduport-attrition.pages.dev |
| Preview site (check here before going live) | https://preview.eduport-attrition.pages.dev |
| Source code | https://github.com/vishnudaspeduport-a11y/eduport-attrition (branch `main`) |
| Database / auth / functions | Supabase project `sbdqdbgwqpndedegggxb` (Tokyo) — https://supabase.com/dashboard/project/sbdqdbgwqpndedegggxb |
| SQL editor | https://supabase.com/dashboard/project/sbdqdbgwqpndedegggxb/sql/new |
| Hosting | Cloudflare Pages project `eduport-attrition` (account `ee558dc2a8ca2f421731d9b046ae5731`) |
| HR data | ICKU partner API, https://icku.eduport.in/partner/v1 (grant "BI Team") |
| Risk model runs | GitHub Actions workflow "Attrition risk model" in the repo |

Do not touch the Cloudflare project / Worker `eduportsales` — that is the separate Sales
Performance app.

## 2. Architecture

```
ICKU partner API ──(daily, Edge Functions)──▶ Supabase Postgres ──(RPCs over RLS)──▶ React site on Cloudflare Pages
      │                                            ▲
      └──(live, per profile)── icku-employee ──────┘
                                                   │
GitHub Actions (python, xgboost) ◀── reads employees + attendance mirror; writes attrition_risk
```

* **Frontend**: React 18 + Vite + TypeScript + Tailwind + Recharts + React Query. Static build
  deployed to Cloudflare Pages with wrangler. Talks to Supabase with the publishable (anon) key only.
* **Backend**: Supabase Postgres. All reads go through `security definer` RPC functions that apply
  the caller's role and department scope. Row-level security blocks direct table access.
* **Edge Functions** (Deno, in `supabase/functions/`):
  * `icku-sync` — roster + Keka exit register → `public.employees`. Runs 09:00 IST daily, or on "Sync now".
  * `icku-attendance-sync` — one day of whole-company attendance + approved leave → `attendance_days`, `leave_days`. Runs 09:15 IST daily.
  * `icku-employee` — live attendance (one month) or leave summary for one employee, for the profile popup. Called by the site with the user's login.
* **Risk model**: `ml/train_predict.py`, run by `.github/workflows/attrition-risk.yml` at 10:00 IST daily
  (and on any push touching `ml/**`). Writes `attrition_model_runs` and `attrition_risk`.

## 3. Daily schedule (IST)

| Time | Job | Where it is defined |
|---|---|---|
| 09:00 | `icku-api-sync` cron → `icku-sync` function | pg_cron job (migration `20261001090000_icku_api_sync.sql`) |
| 09:15 | `icku-attendance-sync` cron → function of the same name | pg_cron job (migration `20261030090000_attendance_mirror.sql`) |
| 10:00 | Attrition risk model (GitHub Actions, cron `30 4 * * *` UTC) | `.github/workflows/attrition-risk.yml` |

pg_cron uses UTC: 09:00 IST = `30 3 * * *`. To see recent cron runs:

```sql
select jobname, status, return_message, start_time
from cron.job_run_details join cron.job using (jobid)
order by start_time desc limit 20;
```

## 4. Data sources and what each provides

### ICKU partner API (primary)
* Base URL `https://icku.eduport.in/partner/v1` (moved from icku.onrender.com on 17 Oct 2026).
* Auth: `Authorization: Bearer <ICKU_API_KEY>`. Grant "BI Team", **key expires 2027-03-31**. Check with `GET /me`.
* Scopes held: `employee:read`, `former-employee:read`, `attendance:read`, `leave:read`, `compoff:read`,
  `salary:sales-department:read`, `salary-history:sales-department:read`.
* Endpoints used: `/employees?status=all` (roster, paged), `/former-employees` (Keka exit register, 2023-08 onward),
  `/attendance?date=` (whole company, one day), `/employees/{id}/attendance?from&to`, `/presence?ids=`,
  `/leave/on-leave?date=`, `/employees/{id}/leave/balances?year=`, `/salaries/sales-department[/history]`.
* Rate limit 120 requests/min per grant. The API doc the ICKU team supplied is `partner-api.md` (keep a copy with this handover).
* Not published by the API, by design: termination reasons, lateness/penalties, leave type of a specific day,
  salaries outside Sales Department, bank/PAN details.

### Keka exit register (via the API)
Historic leavers who never had an ICKU account (about 1,820 people, exits from 26 Aug 2023). Loaded by `icku-sync`
with `source = 'keka_register'`. Provides `termination_type` (Resignation / Termination). Personal e-mails are
deliberately not stored.

### Manual export upload (optional)
Data & sync page → Upload. Accepts the HR export (xlsx/csv) and fills `termination_reason` / `resignation_note`,
which the API does not publish. Nothing else depends on it.

### Retired: direct Postgres link to the icku database (`hr_src` foreign schema)
Switched off by ICKU in Oct 2026. Files `supabase/hr_source_0*.sql` are kept for history only. Nothing reads it now.

## 5. Supabase

### Tables (public schema)
| Table | Purpose |
|---|---|
| `employees` | One row per employee (pk `employee_number`, e.g. `EP884`). `source` = icku_roster / keka_register / upload. |
| `departments`, `department_mapping` | Department list. Mapping is intentionally empty — departments are shown exactly as ICKU names them. |
| `app_users` | Dashboard roles: `admin` or `viewer`, optional `allowed_departments`. |
| `viewer_allowlist` | E-mails admins have granted viewer access to (Users page). |
| `sync_state`, `attendance_sync_state` | Last run / result / error of the two syncs. |
| `import_log` | History of syncs and uploads. |
| `attendance_days`, `leave_days` | Mirror of ICKU attendance and approved leave from 1 Aug 2026 (ICKU has nothing earlier). Service role only. |
| `attrition_model_runs`, `attrition_risk` | Risk model output. |
| `employee_changes` | Optional change log table; not shown in the UI. |

### RPCs the site calls
`get_attrition`, `get_filter_options`, `get_daily_trend`, `get_group_trend`, `get_join_cohorts`, `get_employee_list`,
`get_employee_detail`, `get_attrition_risk`, `get_department_rollup`, `list_employee_numbers`, `get_sync_status`,
`get_my_profile`, `claim_viewer_access`, `touch_last_seen`, `list_app_users`, `upsert_viewer`, `remove_viewer`,
`upsert_app_user`, `remove_app_user`, `import_employees`, `can_view_employee` (used by the `icku-employee` function).

### Migrations
`supabase/migrations/*.sql`, in timestamp order. They have been applied by pasting into the SQL editor (there is no
`supabase db push` link set up). To rebuild from scratch: run them in order, replacing `<SYNC_SECRET>` in the two cron
migrations with the real value. `20260916000000_init.sql` is the schema; later files add features.

### Edge Function secrets
Set with the Supabase CLI (`npx.cmd supabase secrets set NAME=value --project-ref sbdqdbgwqpndedegggxb`) or in
Dashboard → Edge Functions → Secrets:

| Secret | Used by |
|---|---|
| `ICKU_API_KEY` | all three functions |
| `ICKU_BASE_URL` | all three (currently `https://icku.eduport.in/partner/v1`) |
| `SYNC_SECRET` | `icku-sync`, `icku-attendance-sync` — must equal the value inside the two pg_cron jobs |

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.

### Deploying a function
```bash
npx.cmd supabase login                      # once per machine (browser code)
npx.cmd supabase functions deploy icku-sync --project-ref sbdqdbgwqpndedegggxb --no-verify-jwt
npx.cmd supabase functions deploy icku-attendance-sync --project-ref sbdqdbgwqpndedegggxb --no-verify-jwt
npx.cmd supabase functions deploy icku-employee --project-ref sbdqdbgwqpndedegggxb
```
(`npx.cmd`, not `npx`, because PowerShell's execution policy blocks `npx.ps1`.)

### Auth settings that must stay as they are
* Authentication → Sign In / Providers → **Allow new users to sign up: ON** and **Anonymous sign-ins: ON**.
  Viewers sign in anonymously and then claim access by e-mail; turning either off breaks viewer login
  ("Signups not allowed for this instance").
* Admin users are created in Authentication → Users with **Auto Confirm** (the project's e-mail sending hits
  "email rate limit exceeded" otherwise). Set/reset their password there.

## 6. Access model

| Role | How they get in | What they see |
|---|---|---|
| Admin | E-mail + password ("Admin sign in" on the login page). Rows in `app_users` with role `admin`. | Everything, plus Data & sync and Users pages. |
| Viewer | Type their e-mail on the login page. No password. Must be on the allowlist (Users page). | All dashboard pages and drill-downs. Optionally limited to departments. |

Admins today: vishnudasp.eduport@gmail.com and bi_team@eduport.ai. To add an admin: create the user in Supabase
Auth (auto-confirm), then on the Users page or in SQL `select public.upsert_app_user('<email>', 'admin', null);`.

## 7. Frontend

* Code in `src/`: `pages/` (Dashboard, Compare, Risk, Upload = "Data & sync", Users, Login), `components/`,
  `hooks/` (React Query), `lib/` (supabase client, types, dates, CSV parsing).
* Env: `.env.local` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key). The build is done
  locally, so these are not set in Cloudflare.
* Rule we follow: **publish to preview first, look at it, then publish to live.**

```bash
npm install
npm run build
# preview
npx wrangler pages deploy dist --project-name eduport-attrition --branch preview --commit-dirty=true
# live (only after checking preview)
npx wrangler pages deploy dist --project-name eduport-attrition --branch main --commit-dirty=true
```
Set `CLOUDFLARE_ACCOUNT_ID=ee558dc2a8ca2f421731d9b046ae5731` in the environment; `npx wrangler login` once per machine.
Cloudflare Pages is **not** connected to GitHub (the GitHub app connect flow looped), so pushing to GitHub does not
deploy anything — wrangler does.

## 8. Metric definitions

* **Active (Total employees)** in a period: `date_joined <= end AND (exit_date IS NULL OR exit_date >= start)`.
* **Resigned**: `exit_date BETWEEN start AND end`.
* **Attrition %** = resigned / active × 100.
* **Tenure methods**: `calendar` (default; matches the HR sheet's leaver list and buckets), `completed` (Excel DATEDIF;
  matches the sheet's Avg/Median), `days` (round(days/30.44)). Buckets 0–2, 3–6, 7–12, 13–18, 19–24, 24+ months.
* **Exit type** comes from the Keka register (`termination_type`). **Termination reason** only from uploads.
* Attendance in a profile: late = login after the official shift start from ICKU `/presence`, early = logout before
  shift end, grace 0 minutes. Flexi-shift staff have no official times, so late/early are not assessed.
* Leave in a profile: used days per type per leave year (April–March) from ICKU balances. Request-level history and
  leave type per day are not published by the API.

## 9. Risk model

* Trains on 3-day snapshots over the last 2 years of employee history; label = resigns within H days
  (H ∈ {45, 60, 90}, best on time-based validation kept); small parameter grid; 3-seed ensemble; SHAP top factors.
* Attendance / leave features come from the mirror tables and are "unknown" for snapshot dates before the mirror
  has 30 days of history (ICKU attendance exists only from Aug 2026), so they strengthen over time.
* GitHub secret `SUPABASE_DB_PASSWORD` (preferred) or `SUPABASE_DB_URL` is the only configuration.
  Connection goes through the session pooler `aws-0-ap-northeast-1.pooler.supabase.com`, user `postgres.sbdqdbgwqpndedegggxb`.
* Output appears on the Risk page: bands High (top 10 %), Medium (next 20 %), Low; each person has top factors.
* GitHub e-mails the repo owner only when a run **fails**. No mail = it ran.

## 10. Routine operations

| Task | How |
|---|---|
| Give someone viewer access | Users page → add e-mail (optionally restrict departments). They then log in with that e-mail. |
| Refresh data now | Data & sync → Sync now (admin). Shows grant, key expiry, counts, and any Keka-vs-ICKU disagreements. |
| Backfill / re-pull attendance | `POST https://sbdqdbgwqpndedegggxb.supabase.co/functions/v1/icku-attendance-sync` with header `x-sync-secret` and body `{"from":"2026-08-01","max_days":30}`; repeat with the returned `next_from` until it is null. |
| Rotate the ICKU key | Get the new key from the ICKU admin console, then `npx.cmd supabase secrets set ICKU_API_KEY=<new> --project-ref sbdqdbgwqpndedegggxb`. No redeploy needed. |
| ICKU changes address | `npx.cmd supabase secrets set ICKU_BASE_URL=<new base> --project-ref sbdqdbgwqpndedegggxb`. |
| Change the sync time | `select cron.schedule('icku-api-sync','30 3 * * *', ...)` — re-run the schedule statement from the migration with a new cron expression (UTC). |
| Re-run the model manually | GitHub → Actions → Attrition risk model → Run workflow. |
| Export something from ICKU (e.g. salaries) | Scripts can call the API directly with the key; see `exports/` conventions (that folder is git-ignored because it holds salary data). |

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Sync failed: … 401" on Data & sync | ICKU key revoked/expired. Rotate it (see above). Check `GET /me`. |
| Profile shows "Leave/Attendance unavailable: …" | `icku-employee` function error. Check Supabase → Edge Functions → logs. If "Access check failed", the `can_view_employee` RPC is missing (migration `20261029090000`). |
| "This e-mail has not been given access" | Add it on the Users page. |
| "Signups not allowed for this instance" | Re-enable sign-ups / anonymous sign-ins in Supabase Auth settings. |
| "email rate limit exceeded" when creating an admin | Create the user in the Supabase dashboard with Auto Confirm instead. |
| "UPDATE requires a WHERE clause" in SQL | The `safeupdate` extension is on for API sessions; add `where true`. |
| Risk model mail "All jobs have failed" | Open the run; usual causes are a DB password change (update the GitHub secret) or a schema change in the mirror tables. |
| Numbers differ from the HR sheet | Check the tenure method and that the period is the same. Acceptance query: `supabase/acceptance_test.sql`. |
| Someone shows Working but has left | Compare the Keka register and ICKU roster; the sync reports these as "disagreements" and does not resolve them. Ask HR to fix ICKU. |

## 12. Known gaps / backlog

* **Previous salary / revisions**: now available from `/salaries/sales-department/history` (added by ICKU late Oct 2026);
  the BDE salary export in `exports/` still has that column blank.
* Salary data is limited to Sales Department by the key's scopes (7 BDEs sit in Eduport Plus and are excluded).
* Termination reasons require the manual HR export upload.
* Attendance history begins Aug 2026; the model's attendance signals need months to mature.
* `employee_changes` change-log exists in SQL but is not surfaced in the UI (removed on request).
* The ICKU key and the old `da_reader` database password were pasted into chat during setup; rotate both when convenient.

## 13. File map

```
src/                     React app (pages, components, hooks, lib)
public/                  logo.png, icon.svg
supabase/migrations/     schema + RPCs, applied via the SQL editor
supabase/functions/      icku-sync, icku-attendance-sync, icku-employee (Deno Edge Functions)
supabase/hr_source_*.sql retired Postgres-link setup (history only)
supabase/checks/         ad-hoc verification queries
ml/train_predict.py      risk model; ml/requirements.txt
.github/workflows/       attrition-risk.yml
docs/HANDOVER.md         this file
handover/SECRETS.md      credentials (git-ignored; BI team keeps it)
exports/                 generated Excel exports (git-ignored)
```

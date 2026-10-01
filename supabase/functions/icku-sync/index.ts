// Supabase Edge Function: pull the roster and Keka's exit register from the
// ICKU partner API and upsert into public.employees.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets):
//   ICKU_API_KEY   the partner API key (never in the repo or the browser)
//   SYNC_SECRET    shared secret the pg_cron job sends in x-sync-secret
// Callers: the daily cron (x-sync-secret) or an admin user (their JWT).
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = Deno.env.get("ICKU_BASE_URL") ?? "https://icku.onrender.com/partner/v1";
const KEY = Deno.env.get("ICKU_API_KEY") ?? "";
const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

type Roster = {
  employeeId: string; employeeNumber: string; name: string | null; email: string | null; jobTitle: string | null;
  department: { id: string; name: string } | null; location: string | null; employmentType: string | null;
  reportsTo: string | null; status: string; joinedOn: string | null; exitDate: string | null; updatedAt: string;
};
type Former = {
  employeeNumber: string; employeeId: string | null; name: string; jobTitle: string | null; department: string | null;
  subDepartment: string | null; location: string | null; joinedOn: string | null; noticeGivenOn: string | null;
  exitDate: string; exitType: string | null; reportingManager: string | null; email: string | null; updatedAt: string;
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function icku<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${KEY}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) {
    throw new Error(`ICKU ${path} -> ${res.status}: ${body?.error?.message ?? res.statusText}`);
  }
  return body.data as T;
}

/** Follow nextCursor until null. */
async function pageAll<T>(path: string, listKey: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const sep = path.includes("?") ? "&" : "?";
    const data = await icku<Record<string, unknown>>(`${path}${sep}pageSize=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...((data[listKey] as T[]) ?? []));
    cursor = (data.nextCursor as string | null) ?? null;
    if (!cursor) break;
  }
  return out;
}

const clean = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const started = new Date();

  // ---- who is calling?
  const secret = req.headers.get("x-sync-secret");
  let caller = "cron";
  if (!(SYNC_SECRET && secret === SYNC_SECRET)) {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Not authorised" }, 401);
    const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
    const { data: isAdmin, error } = await asUser.rpc("is_admin");
    if (error || !isAdmin) return json({ error: "Admins only" }, 403);
    const { data: prof } = await asUser.rpc("get_my_profile");
    caller = (prof as { email?: string } | null)?.email ?? "admin";
  }
  if (!KEY) return json({ error: "ICKU_API_KEY secret is not set in Supabase" }, 500);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  const result: Record<string, unknown> = { source: "icku partner API", caller, ran_at: started.toISOString() };

  try {
    // ---- what does this key hold?
    const me = await icku<{ grant: string; expiresOn: string; scopes: { name: string }[] }>("/me");
    const scopes = new Set(me.scopes.map((s) => s.name));
    result.grant = me.grant;
    result.key_expires_on = me.expiresOn;
    result.scopes = [...scopes];
    if (!scopes.has("employee:read")) throw new Error("This key does not hold employee:read; ask the ICKU admin to add it.");

    // ---- roster (current + exited ICKU accounts)
    const roster = await pageAll<Roster>("/employees?status=all", "employees");
    const byNumber = new Map(roster.map((r) => [r.employeeNumber || r.employeeId, r]));
    const nameOf = (ep: string | null) => (ep ? byNumber.get(ep)?.name ?? null : null);
    const rosterRows = roster
      .filter((r) => (r.employeeNumber || r.employeeId) && r.joinedOn)
      .map((r) => ({
        employee_number: r.employeeNumber || r.employeeId,
        full_name: clean(r.name),
        work_email: clean(r.email),
        job_title: clean(r.jobTitle),
        department_raw: clean(r.department?.name),
        location: clean(r.location),
        worker_type: clean(r.employmentType),
        reporting_manager_emp_no: clean(r.reportsTo),
        reporting_to: nameOf(r.reportsTo),
        employment_status: r.status === "Working" ? "Working" : "Exited",
        exit_status: r.status === "Working" ? null : "Exited",
        date_joined: r.joinedOn,
        exit_date: r.exitDate,
        source: "icku_roster",
        updated_at: new Date().toISOString(),
      }));
    result.roster_total = roster.length;
    result.roster_skipped_no_join_date = roster.length - rosterRows.length;

    // ---- Keka exit register (history)
    let formerRows: Record<string, unknown>[] = [];
    let typeOnly: Record<string, unknown>[] = [];
    const disagreements: { employee_number: string; name: string; keka_exit: string }[] = [];
    if (scopes.has("former-employee:read")) {
      const former = await pageAll<Former>("/former-employees", "formerEmployees");
      result.former_total = former.length;
      for (const f of former) {
        const inRoster = byNumber.get(f.employeeNumber);
        if (inRoster) {
          // Roster owns status/dates; Keka contributes the exit type. Flag disagreements, do not resolve them.
          typeOnly.push({ employee_number: f.employeeNumber, termination_type: clean(f.exitType) });
          if (inRoster.status === "Working") disagreements.push({ employee_number: f.employeeNumber, name: f.name, keka_exit: f.exitDate });
          continue;
        }
        if (!f.joinedOn) continue;
        formerRows.push({
          employee_number: f.employeeNumber,
          full_name: clean(f.name),
          job_title: clean(f.jobTitle),
          department_raw: clean(f.department),
          sub_department: clean(f.subDepartment),
          location: clean(f.location),
          reporting_to: clean(f.reportingManager),
          employment_status: "Exited",
          exit_status: "Exited",
          termination_type: clean(f.exitType),
          date_joined: f.joinedOn,
          exit_date: f.exitDate,
          source: "keka_register",
          updated_at: new Date().toISOString(),
        });
      }
      // Keka 'email' is a personal mailbox for most leavers: deliberately not stored.
      typeOnly = typeOnly.filter((t) => t.termination_type);
    } else {
      result.former_note = "Key lacks former-employee:read; history not pulled. Ask the ICKU admin to tick it.";
    }
    result.former_imported = formerRows.length;
    result.disagreements = disagreements;

    // ---- write (chunked upserts; untouched columns like termination_reason are preserved)
    const chunk = <T,>(a: T[], n = 400) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
    const upsert = async (rows: Record<string, unknown>[]) => {
      for (const part of chunk(rows)) {
        const { error } = await admin.from("employees").upsert(part, { onConflict: "employee_number" });
        if (error) throw new Error(`employees upsert: ${error.message}`);
      }
    };
    await upsert(rosterRows);
    await upsert(formerRows);
    if (typeOnly.length) {
      // only fill termination_type where the row exists (roster people): update one by one in bulk via upsert of minimal rows
      for (const part of chunk(typeOnly)) {
        const { error } = await admin.from("employees").upsert(part, { onConflict: "employee_number", ignoreDuplicates: false });
        if (error) throw new Error(`termination_type upsert: ${error.message}`);
      }
    }

    const { count } = await admin.from("employees").select("*", { count: "exact", head: true });
    result.employees_total_after = count;
    const asOf = roster.map((r) => r.updatedAt).sort().slice(-1)[0] ?? null;

    await admin.from("sync_state").update({
      last_run_at: new Date().toISOString(),
      last_success_at: new Date().toISOString(),
      source_as_of_ist: asOf ? asOf.replace(/([+-]\d\d:\d\d|Z)$/, "") : null,
      last_result: result,
      last_error: null,
    }).eq("id", 1);
    await admin.from("import_log").insert({
      file_name: "icku API sync",
      rows_total: rosterRows.length + formerRows.length,
      rows_inserted: 0, rows_updated: rosterRows.length + formerRows.length, rows_rejected: 0,
      errors: disagreements.length ? disagreements.slice(0, 50) : [],
    });
    return json({ ok: true, ...result });
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from("sync_state").update({ last_run_at: new Date().toISOString(), last_error: msg }).eq("id", 1);
    return json({ ok: false, error: msg, ...result }, 500);
  }
});

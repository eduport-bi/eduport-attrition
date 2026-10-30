// Supabase Edge Function: copy ICKU attendance (whole company, one day per
// call) and approved leave into public.attendance_days / public.leave_days.
//
// POST {}                                  daily: re-pull the last 3 days up to yesterday
// POST { from: "2026-08-01", to: "..." }   backfill a range (max_days per call, default 30)
// Callers: pg_cron (x-sync-secret) or an admin user (their JWT).
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = Deno.env.get("ICKU_BASE_URL") ?? "https://icku.eduport.in/partner/v1";
const KEY = Deno.env.get("ICKU_API_KEY") ?? "";
const SYNC_SECRET = Deno.env.get("SYNC_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const FIRST_DAY = "2026-08-01"; // ICKU has no attendance before August 2026

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function icku<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${KEY}` } });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.error) throw new Error(`ICKU ${path} -> ${res.status}: ${body?.error?.message ?? res.statusText}`);
    return body.data as T;
  }
}

type Day = { employeeId: string; date: string; state: string; clockIn: string | null; clockOut: string | null; hours: number | null; halfDay: boolean; source: string | null };
type Leave = { employeeId: string; date: string; half: boolean; halfPeriod: string | null; until: string | null };

const KEEP = new Set(["present", "absent", "on-leave", "week-off", "holiday"]);
const toMin = (hhmm: string | null): number | null => {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(new Date(new Date(d + "T00:00:00Z").getTime() + n * 86400_000));
const chunk = <T,>(a: T[], n = 500) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const started = Date.now();

  const secret = req.headers.get("x-sync-secret");
  if (!(SYNC_SECRET && secret === SYNC_SECRET)) {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Not authorised" }, 401);
    const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
    const { data: isAdmin, error } = await asUser.rpc("is_admin");
    if (error || !isAdmin) return json({ error: "Admins only" }, 403);
  }
  if (!KEY) return json({ error: "ICKU_API_KEY secret is not set" }, 500);

  let body: { from?: string; to?: string; max_days?: number } = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  const yesterday = iso(new Date(Date.now() + 5.5 * 3600_000 - 86400_000)); // IST
  const maxDays = Math.min(Math.max(body.max_days ?? 30, 1), 60);

  let from = body.from ?? null;
  if (!from) {
    const { data } = await admin.from("attendance_days").select("work_date").order("work_date", { ascending: false }).limit(1).maybeSingle();
    from = data?.work_date ? addDays(data.work_date, -2) : FIRST_DAY;
  }
  if (from < FIRST_DAY) from = FIRST_DAY;
  const to = body.to && body.to < yesterday ? body.to : yesterday;
  const result: Record<string, unknown> = { from, to, days: 0, attendance_rows: 0, leave_rows: 0 };

  try {
    let d = from;
    let count = 0;
    while (d <= to && count < maxDays) {
      const [att, lv] = await Promise.all([
        icku<{ days: Day[] }>(`/attendance?date=${d}`),
        icku<{ onLeave: Leave[] }>(`/leave/on-leave?date=${d}`),
      ]);
      const rows = att.days.filter((x) => KEEP.has(x.state)).map((x) => ({
        employee_number: x.employeeId, work_date: x.date, state: x.state,
        clock_in_min: toMin(x.clockIn), clock_out_min: toMin(x.clockOut), hours: x.hours,
        half_day: !!x.halfDay, source: x.source, synced_at: new Date().toISOString(),
      }));
      for (const part of chunk(rows)) {
        const { error } = await admin.from("attendance_days").upsert(part, { onConflict: "employee_number,work_date" });
        if (error) throw new Error(`attendance_days upsert ${d}: ${error.message}`);
      }
      const leaves = (lv.onLeave ?? []).map((x) => ({
        employee_number: x.employeeId, leave_date: x.date, half: !!x.half, half_period: x.halfPeriod, until: x.until,
        synced_at: new Date().toISOString(),
      }));
      const { error: delErr } = await admin.from("leave_days").delete().eq("leave_date", d);
      if (delErr) throw new Error(`leave_days delete ${d}: ${delErr.message}`);
      if (leaves.length) {
        const { error } = await admin.from("leave_days").upsert(leaves, { onConflict: "employee_number,leave_date" });
        if (error) throw new Error(`leave_days insert ${d}: ${error.message}`);
      }
      result.attendance_rows = (result.attendance_rows as number) + rows.length;
      result.leave_rows = (result.leave_rows as number) + leaves.length;
      result.days = ++count;
      result.last_date = d;
      d = addDays(d, 1);
      if (Date.now() - started > 110_000) break; // stay inside the function's wall-clock limit
    }
    result.next_from = d <= to ? d : null;
    result.seconds = Math.round((Date.now() - started) / 1000);
    await admin.from("attendance_sync_state").update({
      last_run_at: new Date().toISOString(), last_date: result.last_date ?? null, last_result: result, last_error: null,
    }).eq("id", 1);
    return json({ ok: true, ...result });
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from("attendance_sync_state").update({ last_run_at: new Date().toISOString(), last_error: msg }).eq("id", 1);
    return json({ ok: false, error: msg, ...result }, 500);
  }
});

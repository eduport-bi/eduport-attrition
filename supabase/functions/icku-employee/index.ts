// Supabase Edge Function: one employee's attendance (a month) or leave summary,
// read live from the ICKU partner API. Replaces the hr_src Postgres link that
// ICKU retired.
//
// POST { employee_number: "EP884", kind: "attendance", month: "2026-10-01" }
// POST { employee_number: "EP884", kind: "leave" }
// Caller must be a signed-in dashboard user who may see that employee
// (public.can_view_employee, which applies the viewer's department scope).
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = Deno.env.get("ICKU_BASE_URL") ?? "https://icku.eduport.in/partner/v1";
const KEY = Deno.env.get("ICKU_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function icku<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${KEY}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) throw new Error(`ICKU ${path.split("?")[0]} -> ${res.status}: ${body?.error?.message ?? res.statusText}`);
  return body.data as T;
}

type Day = { employeeId: string; date: string; state: string; clockIn: string | null; clockOut: string | null; hours: number | null; halfDay: boolean; source: string | null };
type Presence = { employeeId: string; shift: { from: string; to: string; nextDay: boolean } | null; tracked: boolean };
type Balance = { typeId: string; typeName: string; entitled: number; used: number; pending: number; balance: number; available: number };

const toMin = (hhmm: string | null): number | null => {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIST = () => iso(new Date(Date.now() + 5.5 * 3600_000));
const monthStart = (d: string) => d.slice(0, 7) + "-01";
const monthEnd = (d: string) => { const [y, m] = d.split("-").map(Number); return iso(new Date(Date.UTC(y, m, 0))); };
const prevMonthStart = (d: string) => { const [y, m] = d.split("-").map(Number); return iso(new Date(Date.UTC(y, m - 2, 1))); };
const round = (v: number, p = 2) => Math.round(v * 10 ** p) / 10 ** p;
const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);

const STATUS: Record<string, string> = {
  present: "Present", absent: "Absent", "on-leave": "On leave", "week-off": "Week off", holiday: "Holiday",
  "not-yet-recorded": "Not yet recorded", "not-employed": "Not employed", unknown: "Unknown",
};

function summarise(days: ReturnType<typeof mapDay>[]) {
  const present = days.filter((d) => d.has_record);
  const ins = present.map((d) => d.in_min).filter((v): v is number => v !== null);
  const outs = present.filter((d) => !d.missed_checkout).map((d) => d.out_min).filter((v): v is number => v !== null);
  const hrs = days.map((d) => d.hours).filter((v): v is number => v !== null);
  return {
    days_present: present.length,
    days_absent: days.filter((d) => d.status === "Absent").length,
    days_on_leave: days.filter((d) => d.status === "On leave").length,
    late_logins: days.filter((d) => d.late).length,
    early_logouts: days.filter((d) => d.early).length,
    missed_checkouts: days.filter((d) => d.missed_checkout).length,
    lop_days: 0,
    avg_in_min: avg(ins) === null ? null : Math.round(avg(ins)!),
    avg_out_min: avg(outs) === null ? null : Math.round(avg(outs)!),
    avg_hours: avg(hrs) === null ? null : round(avg(hrs)!),
    total_hours: round(hrs.reduce((s, v) => s + v, 0)),
  };
}

function mapDay(d: Day, shiftIn: number | null, shiftOut: number | null, today: string) {
  const in_min = toMin(d.clockIn), out_min = toMin(d.clockOut);
  const has_record = d.state === "present" || in_min !== null;
  const missed_checkout = d.state === "present" && in_min !== null && out_min === null && d.date < today;
  const late = has_record && shiftIn !== null && in_min !== null && in_min > shiftIn;
  const early = has_record && shiftOut !== null && out_min !== null && !missed_checkout && out_min < shiftOut;
  return {
    date: d.date,
    status: d.state === "present" && d.halfDay ? "Present (half day)" : (STATUS[d.state] ?? d.state),
    in_min, out_min, hours: d.hours, has_record, missed_checkout, lop_days: 0, late, early,
    weekend: d.state === "week-off" || d.state === "holiday",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!KEY) return json({ error: "ICKU_API_KEY secret is not set" }, 500);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Not signed in" }, 401);
  let body: { employee_number?: string; kind?: string; month?: string } = {};
  try { body = await req.json(); } catch { /* empty */ }
  const emp = (body.employee_number ?? "").trim();
  if (!emp) return json({ error: "employee_number is required" }, 400);

  const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
  const { data: allowed, error: accessErr } = await asUser.rpc("can_view_employee", { p_employee_number: emp });
  if (accessErr) return json({ error: `Access check failed: ${accessErr.message}` }, 500);
  if (!allowed) return json({ error: "You cannot view this employee" }, 403);

  try {
    if (body.kind === "leave") {
      const admin = createClient(SUPABASE_URL, SERVICE_KEY);
      const { data: row } = await admin.from("employees").select("date_joined, exit_date").eq("employee_number", emp).maybeSingle();
      const today = todayIST();
      const end = row?.exit_date && row.exit_date < today ? row.exit_date : today;
      // Leave year runs April–March; `year` is the year it began.
      const leaveYear = (d: string) => Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 4 ? 1 : 0);
      const firstYear = Math.max(leaveYear(row?.date_joined ?? end), leaveYear(end) - 3);
      const years: number[] = [];
      for (let y = leaveYear(end); y >= firstYear; y--) years.push(y);
      const results = await Promise.all(years.map((y) => icku<{ year: number; asOf: string; balances: Balance[] }>(`/employees/${encodeURIComponent(emp)}/leave/balances?year=${y}`)));

      const byType = new Map<string, { type: string; days: number; requests: number; unpaid: boolean }>();
      const byYear: { year: number; days: number }[] = [];
      let pending = 0, available = 0, entitled = 0;
      for (const r of results) {
        let yearDays = 0;
        for (const b of r.balances) {
          const t = byType.get(b.typeName) ?? { type: b.typeName, days: 0, requests: 0, unpaid: /lop|unpaid|loss/i.test(b.typeId + b.typeName) };
          t.days += b.used; byType.set(b.typeName, t); yearDays += b.used;
          if (r.year === years[0]) { pending += b.pending; available += b.available; entitled += b.entitled; }
        }
        byYear.push({ year: r.year, days: round(yearDays, 1) });
      }
      const types = [...byType.values()].filter((t) => t.days > 0).sort((a, b) => b.days - a.days);
      const total = round(types.reduce((s, t) => s + t.days, 0), 1);
      const unpaid = round(types.filter((t) => t.unpaid).reduce((s, t) => s + t.days, 0), 1);
      const months = row?.date_joined ? Math.max(1, (new Date(end).getTime() - new Date(row.date_joined).getTime()) / (30.44 * 86400_000)) : null;
      return json({
        source: "icku partner API", as_of: results[0]?.asOf ?? today,
        total_days: total, paid_days: round(total - unpaid, 1), unpaid_days: unpaid,
        days_per_month: months ? round(total / months) : null,
        pending_days: round(pending, 1), available_days: round(available, 1), entitled_days: round(entitled, 1),
        total_requests: 0, approved_requests: 0, pending_requests: 0, rejected_requests: 0,
        by_type: types.map(({ type, days, requests }) => ({ type, days: round(days, 1), requests })),
        by_year: byYear.sort((a, b) => b.year - a.year),
        requests: [],
      });
    }

    // ---- attendance for one month (+ previous month for the comparison tiles)
    const month = monthStart(body.month ?? todayIST());
    const today = todayIST();
    const from = prevMonthStart(month);
    const to = monthEnd(month) < today ? monthEnd(month) : today;
    const [att, pres] = await Promise.all([
      icku<{ days: Day[] }>(`/employees/${encodeURIComponent(emp)}/attendance?from=${from}&to=${to}`),
      icku<{ people: Presence[] }>(`/presence?ids=${encodeURIComponent(emp)}`).catch(() => ({ people: [] as Presence[] })),
    ]);
    const shift = pres.people[0]?.shift ?? null;
    const shiftIn = shift ? toMin(shift.from) : null, shiftOut = shift ? toMin(shift.to) : null;
    const all = att.days.filter((d) => d.state !== "future" && d.state !== "not-employed").map((d) => mapDay(d, shiftIn, shiftOut, today));
    const cur = all.filter((d) => d.date >= month);
    const prev = all.filter((d) => d.date < month);
    return json({
      month, from: month, to, source: "icku partner API",
      shift_policy: null,
      reference: { in_min: shiftIn, out_min: shiftOut, peers: null, source: shift ? "official shift" : "none", late_grace_min: 0, early_grace_min: 0, tracked: pres.people[0]?.tracked ?? null },
      summary: summarise(cur),
      previous: summarise(prev),
      days: cur,
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
});

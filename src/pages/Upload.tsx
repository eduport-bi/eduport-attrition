import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseZap, FileUp, ShieldCheck, History } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { parseExport, type ParsedExport } from '../lib/parseExport';
import { fmtDate } from '../lib/dates';
import { Card, EmptyState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { useSyncStatus } from '../hooks/useAttrition';
import type { EmployeeChange, ImportLog, ImportSummary } from '../lib/types';

function SyncCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);

  async function syncNow() {
    setBusy(true);
    try {
      const r = unwrap(await supabase.rpc('sync_employees_now')) as Record<string, number>;
      toast.success(`HR sync done: ${r.rows_inserted} new, ${r.rows_updated} updated, ${r.rows_unchanged} unchanged, ${r.rows_rejected} rejected`);
      qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = sync.data;
  const res = (s?.last_result ?? null) as Record<string, number> | null;
  return (
    <Card
      title="HR database sync"
      subtitle={s ? 'Employees are pulled from the icku HR database every day at 9:00 IST. Termination reasons still come from the export upload below.' : 'Not configured yet. Run supabase/hr_source_01_connect.sql and hr_source_03_sync.sql in the Supabase SQL editor.'}
      actions={s ? <button className="btn-primary" onClick={syncNow} disabled={busy}><DatabaseZap size={16} /> {busy ? 'Syncing...' : 'Sync now'}</button> : undefined}
    >
      {s && (
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><div className="text-xs text-slate-500">Source data as of (IST)</div><div className="font-medium">{s.source_as_of_ist?.replace('T', ' ').slice(0, 16) ?? '-'}</div></div>
          <div><div className="text-xs text-slate-500">Last successful sync</div><div className="font-medium">{s.last_success_at ? new Date(s.last_success_at).toLocaleString() : '-'}</div></div>
          <div><div className="text-xs text-slate-500">Employees in source</div><div className="font-medium tabular-nums">{res?.rows_total ?? '-'}</div></div>
          <div><div className="text-xs text-slate-500">Last run</div><div className={`font-medium ${s.last_error ? 'text-red-600' : 'text-emerald-600'}`}>{s.last_error ? 'Failed' : 'OK'}</div></div>
          {s.last_error && <div className="col-span-full rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-200">{s.last_error}</div>}
        </div>
      )}
    </Card>
  );
}

const FIELD_LABEL: Record<string, string> = {
  new_employee: 'New employee', full_name: 'Name', department_raw: 'Department', sub_department: 'Sub department',
  job_title: 'Job title', reporting_to: 'Manager', employment_status: 'Employment status', exit_status: 'Exit status',
  termination_type: 'Termination type', exit_date: 'Exit date', date_joined: 'Date joined', worker_type: 'Worker type',
  time_type: 'Time type', location: 'Location', work_email: 'Work e-mail',
};

/** What the HR sync changed recently, field by field. */
function RecentChanges() {
  const [days, setDays] = useState<number>(1);
  const since = useMemo(() => {
    const d = new Date();
    if (days === 1) d.setHours(0, 0, 0, 0); // today (local)
    else d.setDate(d.getDate() - days);
    return d.toISOString();
  }, [days]);
  const q = useQuery<EmployeeChange[] | null>({
    queryKey: ['recent-changes', since],
    queryFn: async () => {
      const res = await supabase.rpc('get_recent_changes', { p_since: since, p_limit: 500 });
      if (res.error) return null; // function not created yet
      return (res.data as EmployeeChange[] | null) ?? [];
    },
  });
  const rows = q.data ?? [];
  // Group by employee so one person's several changes read as one entry
  const grouped = useMemo(() => {
    const m = new Map<string, EmployeeChange[]>();
    for (const r of rows) {
      const k = `${r.changed_at}|${r.employee_number}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.values()];
  }, [rows]);

  return (
    <Card
      icon={<History size={16} />}
      accent="sky"
      title="Recent changes from icku"
      subtitle={q.data === null ? 'Not enabled yet. Run supabase/migrations/20260917110000_employee_changes.sql, then re-run hr_source_03_sync.sql.' : `${rows.length} field change${rows.length === 1 ? '' : 's'} across ${grouped.length} employee record${grouped.length === 1 ? '' : 's'}`}
      actions={
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
          {[[1, 'Today'], [7, '7 days'], [30, '30 days']].map(([n, label]) => (
            <button key={n} onClick={() => setDays(n as number)}
              className={`rounded-md px-2.5 py-1 ${days === n ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
      }
    >
      {q.isLoading ? (
        <p className="text-sm text-slate-500">Loading...</p>
      ) : q.data === null ? null : grouped.length === 0 ? (
        <EmptyState title="No changes in this window" hint="Changes are recorded from the next sync after the tracking table was created." />
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[44rem]">
            <thead className="sticky top-0 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <tr><th className="th">When</th><th className="th">Employee</th><th className="th">What changed</th></tr>
            </thead>
            <tbody>
              {grouped.map((g) => (
                <tr key={`${g[0].changed_at}|${g[0].employee_number}`} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60 align-top">
                  <td className="td whitespace-nowrap text-xs">{new Date(g[0].changed_at).toLocaleString()}</td>
                  <td className="td whitespace-nowrap">
                    <div className="font-medium">{g[0].full_name ?? g[0].employee_number}</div>
                    <div className="text-xs text-slate-500">{g[0].employee_number} · {g[0].department}</div>
                  </td>
                  <td className="td">
                    <ul className="space-y-0.5">
                      {g.map((r) => (
                        <li key={r.id} className="text-sm">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-slate-800">{FIELD_LABEL[r.field] ?? r.field}</span>{' '}
                          {r.field === 'new_employee' ? (
                            <span className="text-emerald-700 dark:text-emerald-300">{r.new_value}</span>
                          ) : (
                            <>
                              <span className="text-slate-400 line-through">{r.old_value ?? '(blank)'}</span>
                              <span className="mx-1 text-slate-400">→</span>
                              <span className={`font-medium ${r.field === 'exit_date' && r.new_value ? 'text-rose-600' : ''}`}>{r.new_value ?? '(blank)'}</span>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function Upload() {
  const toast = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedExport | null>(null);
  const [existing, setExisting] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState<'parse' | 'import' | null>(null);
  const [result, setResult] = useState<ImportSummary | null>(null);

  const logs = useQuery<ImportLog[]>({
    queryKey: ['import-log'],
    queryFn: async () =>
      unwrap(await supabase.from('import_log').select('*').order('created_at', { ascending: false }).limit(10)) as ImportLog[],
  });

  async function pick(f: File | null) {
    setFile(f);
    setParsed(null);
    setResult(null);
    if (!f) return;
    setBusy('parse');
    try {
      const [p, ids] = await Promise.all([
        parseExport(f),
        (async () => {
          // RPC rather than a table select: plain selects are capped at 1000 rows by PostgREST.
          const ids = (unwrap(await supabase.rpc('list_employee_numbers')) as string[] | null) ?? [];
          return new Set(ids);
        })(),
      ]);
      setParsed(p);
      setExisting(ids);
      if (p.missingHeaders.length) toast.error(`Missing required columns: ${p.missingHeaders.join(', ')}`);
    } catch (e) {
      toast.error((e as Error).message);
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!parsed || !file) return;
    setBusy('import');
    try {
      const summary = unwrap(
        await supabase.rpc('import_employees', {
          p_rows: parsed.rows,
          p_file_name: file.name,
          p_rejected: parsed.rejected,
        }),
      ) as ImportSummary;
      setResult(summary);
      toast.success(`Imported: ${summary.rows_inserted} new, ${summary.rows_updated} updated, ${summary.rows_unchanged} unchanged`);
      qc.invalidateQueries({ queryKey: ['attrition'] });
      qc.invalidateQueries({ queryKey: ['filter-options'] });
      qc.invalidateQueries({ queryKey: ['import-log'] });
      setParsed(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const newCount = parsed && existing ? parsed.rows.filter((r) => !existing.has(r.employee_number)).length : 0;
  const updCount = parsed ? parsed.rows.length - newCount : 0;
  const canImport = !!parsed && parsed.missingHeaders.length === 0 && parsed.rows.length > 0 && busy === null;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <SyncCard />
      <RecentChanges />
      <Card title="Upload HRMS export (fallback / termination reasons)" subtitle='icku > Employees > "All Employees Master Data" export (.csv or .xlsx). Re-uploading the full file is safe: rows are upserted by Employee Number.'>
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 p-8 text-center hover:border-brand-400 dark:border-slate-700"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0] ?? null); }}
        >
          <FileUp size={28} className="text-slate-400" />
          <span className="text-sm">{file ? file.name : 'Drop the export here or click to choose a file'}</span>
          <span className="text-xs text-slate-500">.csv or .xlsx, up to a few thousand rows</span>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </label>
        {busy === 'parse' && <p className="mt-3 text-sm text-slate-500">Parsing and checking against the database...</p>}
      </Card>

      {parsed && (
        <Card title="Preview" subtitle="Nothing has been written yet. Review and confirm.">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Rows in file" value={parsed.rowsTotal} />
            <Stat label="New employees" value={newCount} tone="text-emerald-600" />
            <Stat label="Existing (will update if changed)" value={updCount} />
            <Stat label="Rejected" value={parsed.rejected.length} tone={parsed.rejected.length ? 'text-red-600' : undefined} />
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-md bg-emerald-50 p-3 text-xs text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" />
            <div>
              <div className="font-medium">PII stripped in the browser ({parsed.piiDropped.length} columns) and never sent to the server.</div>
              <div className="mt-1 opacity-80">{parsed.piiDropped.join(', ') || 'No known PII columns found in this file.'}</div>
              {parsed.droppedHeaders.length > parsed.piiDropped.length && (
                <div className="mt-1 opacity-80">
                  Other ignored columns: {parsed.droppedHeaders.filter((h) => !parsed.piiDropped.includes(h)).join(', ')}
                </div>
              )}
            </div>
          </div>

          {parsed.missingHeaders.length > 0 && (
            <p className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-200">
              Missing required columns: {parsed.missingHeaders.join(', ')}. Export the full "All Employees Master Data" report.
            </p>
          )}

          {parsed.rejected.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1 text-sm font-medium">Rejected rows (will be logged, not imported)</h3>
              <div className="max-h-56 overflow-auto rounded-md border border-slate-200 dark:border-slate-800">
                <table className="w-full">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900"><tr><th className="th">Row</th><th className="th">Employee</th><th className="th">Reason</th></tr></thead>
                  <tbody>
                    {parsed.rejected.map((r) => (
                      <tr key={r.row} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="td tabular-nums">{r.row}</td>
                        <td className="td font-mono text-xs">{r.employee_number ?? '-'}</td>
                        <td className="td">{r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="mt-4">
            <h3 className="mb-1 text-sm font-medium">Sample of parsed rows</h3>
            <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[48rem]">
                <thead className="bg-slate-50 dark:bg-slate-900">
                  <tr>{['EP', 'Name', 'Department (raw)', 'Sub dept', 'Job title', 'Manager', 'Joined', 'Exited', 'Status'].map((h) => <th key={h} className="th">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 8).map((r) => (
                    <tr key={r.employee_number} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="td font-mono text-xs">{r.employee_number}</td>
                      <td className="td">{r.full_name}</td>
                      <td className="td">{r.department_raw}</td>
                      <td className="td">{r.sub_department}</td>
                      <td className="td">{r.job_title}</td>
                      <td className="td">{r.reporting_to}</td>
                      <td className="td whitespace-nowrap">{fmtDate(r.date_joined)}</td>
                      <td className="td whitespace-nowrap">{fmtDate(r.exit_date)}</td>
                      <td className="td">{r.employment_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => pick(null)} disabled={busy !== null}>Cancel</button>
            <button className="btn-primary" onClick={confirm} disabled={!canImport}>
              {busy === 'import' ? 'Importing...' : `Confirm import (${parsed.rows.length} rows)`}
            </button>
          </div>
        </Card>
      )}

      {result && (
        <Card title="Import complete">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat label="Total" value={result.rows_total} />
            <Stat label="Inserted" value={result.rows_inserted} tone="text-emerald-600" />
            <Stat label="Updated" value={result.rows_updated} tone="text-brand-600" />
            <Stat label="Unchanged" value={result.rows_unchanged} />
            <Stat label="Rejected" value={result.rows_rejected} tone={result.rows_rejected ? 'text-red-600' : undefined} />
          </div>
        </Card>
      )}

      <Card title="Recent imports">
        {logs.isLoading ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : !logs.data?.length ? (
          <EmptyState title="No imports yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem]">
              <thead className="border-b border-slate-200 dark:border-slate-800">
                <tr>{['When', 'File', 'Total', 'Inserted', 'Updated', 'Rejected'].map((h) => <th key={h} className="th">{h}</th>)}</tr>
              </thead>
              <tbody>
                {logs.data.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                    <td className="td whitespace-nowrap">{new Date(l.created_at).toLocaleString()}</td>
                    <td className="td">{l.file_name}</td>
                    <td className="td tabular-nums">{l.rows_total}</td>
                    <td className="td tabular-nums">{l.rows_inserted}</td>
                    <td className="td tabular-nums">{l.rows_updated}</td>
                    <td className="td tabular-nums" title={l.errors?.map((e) => `Row ${e.row}: ${e.reason}`).join('\n')}>{l.rows_rejected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
      <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value}</div>
    </div>
  );
}

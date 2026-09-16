import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { Card, EmptyState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import type { DepartmentMapping } from '../lib/types';

interface RawDept { department_raw: string; department: string; headcount: number }

export function Mappings() {
  const toast = useToast();
  const qc = useQueryClient();
  const [raw, setRaw] = useState('');
  const [canonical, setCanonical] = useState('');

  const mappings = useQuery<DepartmentMapping[]>({
    queryKey: ['mappings'],
    queryFn: async () => unwrap(await supabase.from('department_mapping').select('*').order('raw_name')) as DepartmentMapping[],
  });
  const canonicalList = useQuery<string[]>({
    queryKey: ['departments'],
    queryFn: async () => (unwrap(await supabase.from('departments').select('name').order('sort_order')) as { name: string }[]).map((d) => d.name),
  });
  // Distinct raw department names present in the data, with where they currently roll up to
  const rawDepts = useQuery<RawDept[]>({
    queryKey: ['raw-departments'],
    // RPC (aggregated in Postgres) rather than a table select, which PostgREST caps at 1000 rows.
    queryFn: async () => ((unwrap(await supabase.rpc('get_department_rollup')) as RawDept[] | null) ?? []),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['mappings'] });
    qc.invalidateQueries({ queryKey: ['raw-departments'] });
    qc.invalidateQueries({ queryKey: ['attrition'] });
    qc.invalidateQueries({ queryKey: ['filter-options'] });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    const r = raw.trim();
    const c = canonical.trim();
    if (!r || !c) return;
    const { error } = await supabase.from('department_mapping').upsert({ raw_name: r, canonical_name: c, updated_at: new Date().toISOString() });
    if (error) return toast.error(error.message);
    toast.success(`"${r}" now rolls up to "${c}"`);
    setRaw('');
    setCanonical('');
    refresh();
  }

  async function remove(rawName: string) {
    if (!window.confirm(`Remove mapping for "${rawName}"? Employees will fall back to the raw department name.`)) return;
    const { error } = await supabase.from('department_mapping').delete().eq('raw_name', rawName);
    if (error) return toast.error(error.message);
    toast.success('Mapping removed');
    refresh();
  }

  const unmapped = (rawDepts.data ?? []).filter(
    (d) => d.department_raw !== '(blank)' && !canonicalList.data?.includes(d.department_raw) && !mappings.data?.some((m) => m.raw_name === d.department_raw),
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card title="Department mappings" subtitle="The HRMS renamed departments over time. Map old raw names to the current canonical name so history rolls up correctly. Changes re-apply to all employees immediately.">
        <form onSubmit={save} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <label className="label">Raw name (as in HRMS export)</label>
            <input list="raw-names" className="input" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="e.g. Sales" required />
            <datalist id="raw-names">
              {(rawDepts.data ?? []).map((d) => <option key={d.department_raw} value={d.department_raw} />)}
            </datalist>
          </div>
          <div>
            <label className="label">Canonical name</label>
            <input list="canonical-names" className="input" value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder="e.g. Sales Department" required />
            <datalist id="canonical-names">
              {(canonicalList.data ?? []).map((d) => <option key={d} value={d} />)}
            </datalist>
          </div>
          <div className="flex items-end">
            <button className="btn-primary w-full sm:w-auto" type="submit">Save</button>
          </div>
        </form>

        {unmapped.length > 0 && (
          <div className="mt-4 rounded-md bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="font-medium">Raw departments not in the canonical list and not mapped:</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {unmapped.map((d) => (
                <button key={d.department_raw} type="button" onClick={() => setRaw(d.department_raw)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900">
                  {d.department_raw} <span className="opacity-60">({d.headcount})</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      <Card title="Current mappings">
        {mappings.isLoading ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : !mappings.data?.length ? (
          <EmptyState title="No mappings" />
        ) : (
          <table className="w-full">
            <thead className="border-b border-slate-200 dark:border-slate-800">
              <tr><th className="th">Raw name</th><th className="th">Canonical name</th><th className="th text-right">Employees</th><th className="th" /></tr>
            </thead>
            <tbody>
              {mappings.data.map((m) => (
                <tr key={m.raw_name} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                  <td className="td">{m.raw_name}</td>
                  <td className="td">{m.canonical_name}</td>
                  <td className="td text-right tabular-nums">{rawDepts.data?.find((d) => d.department_raw === m.raw_name)?.headcount ?? 0}</td>
                  <td className="td text-right">
                    <button className="text-slate-400 hover:text-red-600" onClick={() => remove(m.raw_name)} aria-label="Remove"><Trash2 size={16} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Raw departments in data" subtitle="Every distinct Department value from the HRMS export and what it currently rolls up to.">
        <div className="max-h-96 overflow-auto">
          <table className="w-full">
            <thead className="sticky top-0 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <tr><th className="th">Raw</th><th className="th">Rolls up to</th><th className="th text-right">Employees</th></tr>
            </thead>
            <tbody>
              {(rawDepts.data ?? []).map((d) => (
                <tr key={d.department_raw} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                  <td className="td">{d.department_raw}</td>
                  <td className={`td ${d.department !== d.department_raw ? 'text-brand-600 dark:text-brand-300' : ''}`}>{d.department}</td>
                  <td className="td text-right tabular-nums">{d.headcount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

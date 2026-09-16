import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { Card, EmptyState } from './ui/States';
import { fmtDate } from '../lib/dates';
import { downloadCsv } from '../lib/csv';
import type { Leaver } from '../lib/types';

type SortKey = keyof Leaver;
const PAGE_SIZES = [25, 50, 100];

const COLS: { key: SortKey; label: string; right?: boolean }[] = [
  { key: 'employee_number', label: 'EP ID' },
  { key: 'full_name', label: 'Name' },
  { key: 'job_title', label: 'Role' },
  { key: 'department', label: 'Department' },
  { key: 'reporting_to', label: 'Manager' },
  { key: 'date_joined', label: 'Joined' },
  { key: 'exit_date', label: 'Exited' },
  { key: 'tenure', label: 'Tenure' },
  { key: 'months', label: 'Months', right: true },
  { key: 'termination_type', label: 'Type' },
  { key: 'termination_reason', label: 'Reason' },
];

export function LeaverTable({ leavers, period }: { leavers: Leaver[]; period: { start: string; end: string } }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'exit_date', dir: 'asc' });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const filtered = s
      ? leavers.filter((l) =>
          [l.employee_number, l.full_name, l.job_title, l.department, l.sub_department, l.reporting_to, l.termination_type, l.termination_reason]
            .some((v) => v && v.toLowerCase().includes(s)),
        )
      : leavers;
    return [...filtered].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      let cmp: number;
      if (av === null || av === undefined) cmp = 1;
      else if (bv === null || bv === undefined) cmp = -1;
      else if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
      else cmp = String(av).localeCompare(String(bv));
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [leavers, q, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const exportCsv = () => {
    downloadCsv(
      `leavers_${period.start}_${period.end}.csv`,
      rows.map((l) => ({
        'Employee Number': l.employee_number,
        'Full Name': l.full_name,
        'Job Title': l.job_title,
        'Department': l.department,
        'Sub Department': l.sub_department,
        'Reporting To': l.reporting_to,
        'Date Joined': l.date_joined,
        'Exit Date': l.exit_date,
        'Tenure': l.tenure,
        'Months': l.months,
        'Termination Type': l.termination_type,
        'Termination Reason': l.termination_reason,
      })),
    );
  };

  return (
    <Card
      title={`Leavers (${rows.length})`}
      subtitle="Employees whose exit date falls within the selected period"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute left-2 top-2.5 text-slate-400" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(0); }}
              placeholder="Search leavers..."
              className="input w-48 py-1.5 pl-7 text-xs"
            />
          </label>
          <button className="btn-secondary py-1.5 text-xs" onClick={exportCsv} disabled={rows.length === 0}>
            <Download size={14} /> CSV
          </button>
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState title="No leavers" hint={q ? 'No rows match your search.' : 'No exits fall inside this period for the selected filters.'} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem]">
              <thead className="border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {COLS.map((c) => (
                    <th
                      key={c.key}
                      className={`th cursor-pointer select-none whitespace-nowrap ${c.right ? 'text-right' : ''}`}
                      onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key && s.dir === 'asc' ? 'desc' : 'asc' }))}
                    >
                      <span className="inline-flex items-center gap-1">
                        {c.label}
                        {sort.key === c.key && (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((l) => (
                  <tr key={l.employee_number} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                    <td className="td whitespace-nowrap font-mono text-xs">{l.employee_number}</td>
                    <td className="td whitespace-nowrap font-medium">{l.full_name}</td>
                    <td className="td whitespace-nowrap">{l.job_title}</td>
                    <td className="td whitespace-nowrap">{l.department}</td>
                    <td className="td whitespace-nowrap">{l.reporting_to}</td>
                    <td className="td whitespace-nowrap">{fmtDate(l.date_joined)}</td>
                    <td className="td whitespace-nowrap">{fmtDate(l.exit_date)}</td>
                    <td className="td whitespace-nowrap">{l.tenure}</td>
                    <td className="td text-right tabular-nums">{l.months}</td>
                    <td className="td whitespace-nowrap">{l.termination_type}</td>
                    <td className="td max-w-[16rem] truncate" title={l.termination_reason ?? ''}>{l.termination_reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Showing {safePage * pageSize + 1}-{Math.min(rows.length, (safePage + 1) * pageSize)} of {rows.length}
            </span>
            <div className="flex items-center gap-2">
              <select className="input w-auto py-1 text-xs" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
              </select>
              <button className="btn-secondary py-1 text-xs" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Prev</button>
              <span>Page {safePage + 1} / {pageCount}</span>
              <button className="btn-secondary py-1 text-xs" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

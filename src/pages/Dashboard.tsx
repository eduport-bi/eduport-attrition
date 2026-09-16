import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FilterBar } from '../components/filters/FilterBar';
import { KpiCards } from '../components/KpiCards';
import { TrendChart } from '../components/charts/TrendChart';
import { TenureChart } from '../components/charts/TenureChart';
import { DepartmentChart } from '../components/charts/DepartmentChart';
import { BreakdownTable } from '../components/charts/BreakdownTable';
import { ReasonsChart } from '../components/charts/ReasonsChart';
import { LeaverTable } from '../components/LeaverTable';
import { CardSkeleton, EmptyState } from '../components/ui/States';
import { useFilters } from '../hooks/useFilters';
import { useAttrition } from '../hooks/useAttrition';
import { useToast } from '../components/ui/Toast';

export function Dashboard() {
  const { filters, range, update } = useFilters();
  const toast = useToast();
  const q = useAttrition({
    start: range.start,
    end: range.end,
    departments: filters.departments,
    subDepartments: filters.subDepartments,
    managers: filters.managers,
    tenure: filters.tenure,
  });

  useEffect(() => {
    if (q.error) toast.error(`Could not load metrics: ${(q.error as Error).message}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.error]);

  const d = q.data;
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="space-y-4">
      <FilterBar />

      {q.isError && !d && (
        <div className="card p-6">
          <EmptyState icon={<AlertTriangle size={36} />} title="Failed to load" hint={(q.error as Error).message} />
        </div>
      )}

      <div className={q.isFetching ? 'opacity-70 transition' : 'transition'}>
        <KpiCards kpis={d?.kpis} loading={q.isLoading} />
      </div>

      {q.isLoading && !d ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <CardSkeleton /><CardSkeleton /><CardSkeleton /><CardSkeleton />
        </div>
      ) : d ? (
        <div className={`space-y-4 ${q.isFetching ? 'opacity-70 transition' : 'transition'}`}>
          {d.kpis.active === 0 && (
            <div className="card p-6">
              <EmptyState title="No employees match these filters" hint="Widen the date range or clear a filter. If the database is empty, an admin needs to upload the HRMS export first." />
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <TrendChart data={d.monthly_trend} />
            <TenureChart data={d.tenure_buckets} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <DepartmentChart
              data={d.by_department}
              selected={filters.departments}
              onSelect={(dept) => update({ departments: toggleIn(filters.departments, dept) })}
            />
            <BreakdownTable
              title="Attrition by manager"
              subtitle="Reporting To. Click a row to filter."
              keyLabel="Manager"
              data={d.by_manager}
              selected={filters.managers}
              onSelect={(m) => update({ managers: toggleIn(filters.managers, m) })}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <ReasonsChart data={d.by_reason} />
            <BreakdownTable title="Attrition by job title" keyLabel="Job title" data={d.by_job_title} defaultMin={3} />
          </div>
          <LeaverTable leavers={d.leavers} period={d.period} />
        </div>
      ) : null}
    </div>
  );
}

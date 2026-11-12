import { useEffect, useState } from 'react';
import { AlertTriangle, Briefcase, UserCog } from 'lucide-react';
import { FilterBar } from '../components/filters/FilterBar';
import { KpiCards } from '../components/KpiCards';
import { TrendChart } from '../components/charts/TrendChart';
import { TenureChart } from '../components/charts/TenureChart';
import { DepartmentChart } from '../components/charts/DepartmentChart';
import { BreakdownTable } from '../components/charts/BreakdownTable';
import { ReasonsChart } from '../components/charts/ReasonsChart';
import { JoinCohortChart } from '../components/charts/JoinCohortChart';
import { ExitTypeChart } from '../components/charts/ExitTypeChart';
import { EmployeeDrawer } from '../components/EmployeeDrawer';
import { CardSkeleton, EmptyState } from '../components/ui/States';
import { useFilters } from '../hooks/useFilters';
import { useAttrition, type AttritionParams } from '../hooks/useAttrition';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../components/ui/Toast';
import type { DrillSpec } from '../lib/types';
import { addDays, endOfMonth } from 'date-fns';
import { fromISO, toISO } from '../lib/dates';
import type { TrendGran } from '../components/charts/TrendChart';

/** Convert a trend-chart bucket into an inclusive date range, clipped to the dashboard period. */
function bucketRange(key: string, gran: TrendGran, range: { start: string; end: string }) {
  let s: string;
  let e: string;
  if (gran === 'month') {
    const d = fromISO(`${key}-01`)!;
    s = toISO(d);
    e = toISO(endOfMonth(d));
  } else if (gran === 'week') {
    s = key;
    e = toISO(addDays(fromISO(key)!, 6));
  } else {
    s = e = key;
  }
  return { start: s < range.start ? range.start : s, end: e > range.end ? range.end : e };
}

export function Dashboard() {
  const { filters, range, update } = useFilters();
  const { hasAccess: canDrill } = useAuth(); // every signed-in user (admin or viewer) can drill down
  const toast = useToast();
  const [drill, setDrill] = useState<DrillSpec | null>(null);

  const params: AttritionParams = {
    start: range.start,
    end: range.end,
    departments: filters.departments,
    subDepartments: filters.subDepartments,
    managers: filters.managers,
    tenure: filters.tenure,
    includeTraining: filters.includeTraining,
  };
  const q = useAttrition(params);

  useEffect(() => {
    if (q.error) toast.error(`Could not load metrics: ${(q.error as Error).message}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.error]);

  const d = q.data;
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const scope = filters.departments.length === 1 ? filters.departments[0] : filters.departments.length ? `${filters.departments.length} departments` : 'All departments';

  return (
    <div className="space-y-3">
      <FilterBar />

      {q.isError && !d && (
        <div className="card p-6">
          <EmptyState icon={<AlertTriangle size={36} />} title="Failed to load" hint={(q.error as Error).message} />
        </div>
      )}

      <div className={q.isFetching ? 'opacity-70 transition' : 'transition'}>
        <KpiCards
          kpis={d?.kpis}
          loading={q.isLoading}
          onClick={
            canDrill
              ? {
                  active: () => setDrill({ title: `Active employees: ${scope}`, kind: 'active' }),
                  resigned: () => setDrill({ title: `Resigned employees: ${scope}`, kind: 'resigned' }),
                  attrition: () => setDrill({ title: `Resigned employees: ${scope}`, kind: 'resigned' }),
                  avg: () => setDrill({ title: `Leavers by months worked: ${scope}`, kind: 'resigned', sortBy: 'months_desc' }),
                  median: () => setDrill({ title: `Leavers by months worked: ${scope}`, kind: 'resigned', sortBy: 'months_asc' }),
                }
              : undefined
          }
        />
      </div>

      {q.isLoading && !d ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <CardSkeleton /><CardSkeleton /><CardSkeleton /><CardSkeleton />
        </div>
      ) : d ? (
        <div className={`stagger grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-12 ${q.isFetching ? 'opacity-70 transition' : 'transition'}`}>
          {d.kpis.active === 0 && (
            <div className="card p-6 lg:col-span-2 xl:col-span-12">
              <EmptyState title="No employees match these filters" hint="Widen the date range or clear a filter." />
            </div>
          )}
          <div className="xl:col-span-6">
            <TrendChart
              data={d.monthly_trend}
              params={params}
              periodActive={d.kpis.active}
              onPointClick={({ key, gran, label }) => {
                const r = bucketRange(key, gran, range);
                if (canDrill) setDrill({ title: `Resigned in ${label}: ${scope}`, kind: 'resigned', start: r.start, end: r.end });
                else update({ preset: 'custom', start: r.start, end: r.end });
              }}
            />
          </div>
          <div className="xl:col-span-3">
            <TenureChart
              data={d.tenure_buckets}
              onSelect={canDrill ? (b) => setDrill({ title: `Leavers with ${b} months tenure: ${scope}`, kind: 'resigned', tenureBucket: b, groupBy: 'department' }) : undefined}
            />
          </div>
          <div className="xl:col-span-3">
            <ExitTypeChart
              leavers={d.leavers}
              onSelect={canDrill ? (type) => setDrill({
                title: `${type ?? 'Exit type not recorded'}: ${scope}`,
                kind: 'resigned',
                terminationType: type,
                groupBy: 'department',
              }) : undefined}
            />
          </div>
          <div className="xl:col-span-12">
            <JoinCohortChart
              params={params}
              onSelect={canDrill ? (c) => setDrill({
                title: `Resigned in period, joined ${c.label}: ${scope}`,
                kind: 'resigned',
                joinedFrom: c.cohort,
                joinedTo: c.cohort_end,
                groupBy: 'department',
              }) : undefined}
            />
          </div>
          <div className="xl:col-span-6">
            <ReasonsChart
              data={d.by_reason}
              onSelect={canDrill ? (reason) => setDrill({ title: `Left because: ${reason}`, kind: 'resigned', initialQuery: reason }) : undefined}
            />
          </div>
          <div className="xl:col-span-6">
            <DepartmentChart
              data={d.by_department}
              selected={filters.departments}
              onSelect={(dept) => update({ departments: toggleIn(filters.departments, dept) })}
            />
          </div>
          <div className="xl:col-span-6">
            <BreakdownTable
              icon={<UserCog size={16} />}
              accent="emerald"
              title="Attrition by manager"
              subtitle="Most resignations first. Click a row to filter."
              keyLabel="Manager"
              data={d.by_manager}
              defaultSort="resigned"
              selected={filters.managers}
              onSelect={(m) => update({ managers: toggleIn(filters.managers, m) })}
            />
          </div>
          <div className="xl:col-span-6">
            <BreakdownTable
              icon={<Briefcase size={16} />}
              accent="teal"
              title="Attrition by job title"
              subtitle={canDrill ? 'Click a row to see the employees.' : undefined}
              keyLabel="Job title"
              data={d.by_job_title}
              defaultSort="resigned"
              onSelect={canDrill ? (jt) => setDrill({ title: `${jt}: ${scope}`, kind: 'active', jobTitle: jt }) : undefined}
            />
          </div>
        </div>
      ) : null}

      {canDrill && <EmployeeDrawer spec={drill} params={params} onClose={() => setDrill(null)} />}
    </div>
  );
}

export type Role = 'admin' | 'viewer';

export interface Profile {
  user_id: string | null;
  email: string | null;
  role: Role | null;
  allowed_departments: string[] | null;
  is_anonymous?: boolean;
}

export interface EmployeeDetail {
  employee_number: string;
  full_name: string | null;
  work_email: string | null;
  job_title: string | null;
  department: string | null;
  sub_department: string | null;
  reporting_to: string | null;
  location: string | null;
  worker_type: string | null;
  employment_status: string | null;
  date_joined: string;
  exit_date: string | null;
  months: number | null;
  tenure: string | null;
  termination_type: string | null;
  termination_reason: string | null;
  is_leaver: boolean;
}

export interface LeaveSummary {
  error?: string;
  total_days: number;
  total_requests: number;
  approved_requests: number;
  pending_requests: number;
  rejected_requests: number;
  paid_days: number;
  unpaid_days: number;
  days_per_month: number | null;
  pending_days?: number;
  available_days?: number;
  entitled_days?: number;
  as_of?: string;
  by_type: { type: string | null; days: number; requests: number }[];
  by_year: { year: number | null; days: number }[];
  requests: { type: string | null; from: string; to: string; days: number; status: string | null; approved: boolean | null; paid: boolean | null; half_day: boolean | null }[];
}

export interface EmployeeProfileData {
  employee: {
    employee_number: string;
    full_name: string | null;
    work_email: string | null;
    gender: string | null;
    location: string | null;
    department: string | null;
    sub_department: string | null;
    job_title: string | null;
    reporting_to: string | null;
    worker_type: string | null;
    time_type: string | null;
    employment_status: string | null;
    exit_status: string | null;
    termination_type: string | null;
    termination_reason: string | null;
    resignation_note: string | null;
    date_joined: string;
    exit_date: string | null;
    months_worked: number | null;
    tenure: string | null;
    is_current: boolean;
  };
  leave: LeaveSummary;
}

/** What the admin drill-down panel should list. */
export interface DrillSpec {
  title: string;
  kind: 'active' | 'resigned';
  jobTitle?: string;
  department?: string;
  reportingTo?: string;
  tenureBucket?: string;
  /** Render the list in sections (e.g. one per department). */
  groupBy?: 'department';
  /** Override the dashboard period (e.g. a single trend bucket). */
  start?: string;
  end?: string;
  /** Pre-fill the search box (e.g. a termination reason). */
  initialQuery?: string;
  /** Initial sort for the list. */
  sortBy?: 'months_desc' | 'months_asc';
  /** Only employees who joined within this window (joining-cohort drill-down). */
  joinedFrom?: string;
  joinedTo?: string;
  /** Filter by exit type (applied client-side). null = not recorded; undefined = no filter. */
  terminationType?: string | null;
}

export interface JoinCohort {
  cohort: string; // YYYY-MM-DD cohort start
  label: string;
  cohort_end: string;
  cohort_size: number;
  resigned: number;
  attrition_pct: number;
  avg_months: number | null;
}

export interface JoinCohorts {
  granularity: 'month' | 'quarter';
  cohorts: JoinCohort[];
  total_resigned: number;
}

export interface RiskFactor {
  feature: string;
  value: number | null;
  impact: number;
  direction: 'up' | 'down';
}

export interface RiskEmployee {
  employee_number: string;
  full_name: string | null;
  department: string | null;
  sub_department: string | null;
  job_title: string | null;
  reporting_to: string | null;
  date_joined: string;
  risk_score: number;
  risk_band: 'High' | 'Medium' | 'Low';
  prev_score: number | null;
  prev_band: string | null;
  top_factors: RiskFactor[];
}

export interface RiskGroup {
  key: string;
  headcount: number;
  high: number;
  medium: number;
  avg_score: number;
}

export interface RiskRun {
  id: number;
  as_of: string;
  model_version: string;
  horizon_days: number;
  train_rows: number | null;
  train_positives: number | null;
  snapshots: number | null;
  val_auc: number | null;
  val_avg_precision: number | null;
  val_precision_top10: number | null;
  val_recall_top10: number | null;
  feature_importance: { feature: string; gain: number }[] | null;
  employees_scored: number | null;
  high_count: number | null;
  medium_count: number | null;
  notes: string | null;
  created_at: string;
}

export interface RiskData {
  run: RiskRun | null;
  previous_as_of: string | null;
  employees: RiskEmployee[];
  by_department: RiskGroup[];
  by_manager: RiskGroup[];
  history: { as_of: string; high: number; medium: number; scored: number; auc: number | null }[];
}

export interface GroupTrendPoint {
  bucket: string; // YYYY-MM-DD bucket start
  active: number;
  resigned: number;
  attrition_pct: number;
}

export interface GroupTrend {
  granularity: 'month' | 'week';
  buckets: string[];
  groups: { key: string; total_active: number; total_resigned: number; series: GroupTrendPoint[] }[];
}

export interface EmployeeChange {
  id: number;
  changed_at: string;
  source: string;
  employee_number: string;
  full_name: string | null;
  department: string | null;
  job_title: string | null;
  field: string;
  old_value: string | null;
  new_value: string | null;
}

export interface AttendanceDay {
  date: string;
  status: string | null;
  in_min: number | null;
  out_min: number | null;
  hours: number | null;
  has_record: boolean;
  missed_checkout: boolean;
  lop_days: number;
  late: boolean;
  early: boolean;
  weekend: boolean;
}

export interface AttendanceSummary {
  days_present: number;
  days_absent?: number;
  days_on_leave?: number;
  late_logins: number;
  early_logouts: number;
  missed_checkouts: number;
  lop_days?: number;
  avg_in_min?: number | null;
  avg_out_min?: number | null;
  avg_hours: number | null;
  total_hours?: number;
}

export interface EmployeeAttendanceData {
  error?: string;
  month: string;
  from: string;
  to: string;
  shift_policy: string | null;
  reference: { in_min: number | null; out_min: number | null; peers: number | null; source?: string; late_grace_min: number; early_grace_min: number; tracked?: boolean | null };
  summary: AttendanceSummary;
  previous: AttendanceSummary;
  days: AttendanceDay[];
}

export interface UsersData {
  admins: { user_id: string; email: string; last_sign_in_at: string | null }[];
  viewers: { email: string; allowed_departments: string[] | null; created_at: string; sessions: number; last_seen_at: string | null }[];
  pending: { user_id: string; email: string }[];
}

export type TenureMethod = 'calendar' | 'completed' | 'days';

export interface Kpis {
  active: number;
  resigned: number;
  attrition_pct: number;
  avg_months: number | null;
  median_months: number | null;
}

export interface TenureBucket {
  bucket: string;
  count: number;
}

export interface TrendPoint {
  month: string; // YYYY-MM
  active: number;
  resigned: number;
  attrition_pct: number;
  avg_months: number | null;
  median_months: number | null;
}

export interface DailyPoint {
  day: string; // YYYY-MM-DD
  resigned: number;
  active: number;
  cum_resigned: number;
  cum_pct: number;
}

export interface BreakdownRow {
  key: string;
  active: number;
  resigned: number;
  attrition_pct: number;
}

export interface ReasonRow {
  key: string;
  count: number;
  share_pct: number;
}

export interface Leaver {
  employee_number: string;
  full_name: string | null;
  job_title: string | null;
  department: string | null;
  sub_department: string | null;
  reporting_to: string | null;
  date_joined: string;
  exit_date: string;
  months: number | null;
  tenure: string | null;
  termination_type: string | null;
  termination_reason: string | null;
}

export interface AttritionResult {
  period: { start: string; end: string };
  tenure_method: TenureMethod;
  kpis: Kpis;
  tenure_buckets: TenureBucket[];
  monthly_trend: TrendPoint[];
  by_department: BreakdownRow[];
  by_manager: BreakdownRow[];
  by_reason: ReasonRow[];
  by_job_title: BreakdownRow[];
  leavers: Leaver[];
}

export interface FilterOptions {
  departments: string[];
  sub_departments: string[];
  managers: { name: string; headcount: number; resigned: number; departments?: string[] }[];
  min_date: string | null;
  max_date: string | null;
}

export interface EmployeeRow {
  employee_number: string;
  full_name: string | null;
  work_email: string | null;
  gender: string | null;
  location: string | null;
  business_unit: string | null;
  department_raw: string | null;
  sub_department: string | null;
  job_title: string | null;
  reporting_to: string | null;
  reporting_manager_emp_no: string | null;
  worker_type: string | null;
  time_type: string | null;
  employment_status: string | null;
  exit_status: string | null;
  termination_type: string | null;
  termination_reason: string | null;
  resignation_note: string | null;
  date_joined: string; // ISO YYYY-MM-DD
  exit_date: string | null;
  ord: number; // 1-based row index in the source file
}

export interface RejectedRow {
  row: number;
  employee_number: string | null;
  reason: string;
}

export interface ImportSummary {
  import_id: number;
  rows_total: number;
  rows_inserted: number;
  rows_updated: number;
  rows_unchanged: number;
  rows_rejected: number;
  errors: RejectedRow[];
}

export interface ImportLog {
  id: number;
  uploaded_by: string | null;
  file_name: string | null;
  rows_total: number;
  rows_inserted: number;
  rows_updated: number;
  rows_rejected: number;
  errors: RejectedRow[];
  created_at: string;
}

export interface DepartmentMapping {
  raw_name: string;
  canonical_name: string;
  updated_at?: string;
}

export interface SyncState {
  id: number;
  last_run_at: string | null;
  last_success_at: string | null;
  source_as_of_ist: string | null;
  last_result: Record<string, unknown> | null;
  last_error: string | null;
}

export interface AppUser {
  user_id: string;
  email: string;
  role: Role | null;
  allowed_departments: string[] | null;
  last_sign_in_at: string | null;
  created_at: string;
}

import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { parseHrmsDate } from './dates';
import type { EmployeeRow, RejectedRow } from './types';

/** Export header -> employees column. Only these columns are ever sent to the server. */
export const COLUMN_MAP: Record<string, keyof Omit<EmployeeRow, 'ord'>> = {
  'Employee Number': 'employee_number',
  'Full Name': 'full_name',
  'Work Email': 'work_email',
  'Gender': 'gender',
  'Location': 'location',
  'Business Unit': 'business_unit',
  'Department': 'department_raw',
  'Sub Department': 'sub_department',
  'Job Title': 'job_title',
  'Reporting To': 'reporting_to',
  'Reporting Manager Employee Number': 'reporting_manager_emp_no',
  'Date Joined': 'date_joined',
  'Worker Type': 'worker_type',
  'Time Type': 'time_type',
  'Employment Status': 'employment_status',
  'Exit Date': 'exit_date',
  'Exit Status': 'exit_status',
  'Termination Type': 'termination_type',
  'Termination Reason': 'termination_reason',
  'Resignation Note': 'resignation_note',
};

export const REQUIRED_HEADERS = ['Employee Number', 'Date Joined', 'Department'];

/**
 * PII columns in the icku export that must never leave the browser.
 * Anything not in COLUMN_MAP is dropped regardless; this list lets the
 * Upload page tell the admin explicitly what was stripped.
 */
export const PII_HEADERS = [
  'Date Of Birth', 'Marital Status', 'Marriage Date', 'Blood Group', 'Physically Handicapped',
  'Mobile Phone', 'Work Phone', 'Home Phone', 'Personal Email',
  'Current Address Line 1', 'Current Address Line 2', 'Current Address City', 'Current Address State',
  'Current Address Zip', 'Current Address Country', 'Permanent Address Line 1', 'Permanent Address Line 2',
  'Permanent Address City', 'Permanent Address State', 'Permanent Address Zip', 'Permanent Address Country',
  'Father Name', 'Mother Name', 'Spouse Name', 'Children Names',
  'PAN Number', 'Aadhaar Number', 'PF Number', 'UAN Number',
];

export interface ParsedExport {
  headers: string[];
  missingHeaders: string[];
  droppedHeaders: string[]; // every source column we did not keep (includes PII)
  piiDropped: string[]; // subset of droppedHeaders that is known PII
  rows: EmployeeRow[];
  rejected: RejectedRow[];
  rowsTotal: number;
}

type RawRow = Record<string, unknown>;

/**
 * The icku export has two banner rows ("EDUPORT ACADEMY PRIVATE LIMITED",
 * "All Employees Master Data") above the real header. Find the header row by
 * looking for the "Employee Number" cell.
 */
function locateHeader(matrix: unknown[][]): number {
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const row = matrix[i] ?? [];
    if (row.some((c) => String(c ?? '').trim() === 'Employee Number')) return i;
  }
  return -1;
}

function matrixToObjects(matrix: unknown[][]): { headers: string[]; rows: RawRow[] } {
  const hi = locateHeader(matrix);
  if (hi < 0) return { headers: [], rows: [] };
  const headers = (matrix[hi] as unknown[]).map((h) => String(h ?? '').trim());
  const rows: RawRow[] = [];
  for (let i = hi + 1; i < matrix.length; i++) {
    const r = matrix[i] ?? [];
    if (!r.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) continue;
    const obj: RawRow = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = r[idx];
    });
    rows.push(obj);
  }
  return { headers, rows };
}

function readCsv(file: File): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      skipEmptyLines: 'greedy',
      complete: (res) => resolve(res.data as unknown[][]),
      error: (err) => reject(err),
    });
  });
}

async function readXlsx(file: File): Promise<unknown[][]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, raw: true });
}

function clean(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

export async function parseExport(file: File): Promise<ParsedExport> {
  const ext = file.name.toLowerCase().split('.').pop();
  let matrix: unknown[][];
  if (ext === 'csv') matrix = await readCsv(file);
  else if (ext === 'xlsx' || ext === 'xls') matrix = await readXlsx(file);
  else throw new Error('Unsupported file type. Upload the icku export as .csv or .xlsx');

  const { headers, rows: raw } = matrixToObjects(matrix);
  if (!headers.length) throw new Error('Could not find a header row containing "Employee Number".');

  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  const kept = new Set(Object.keys(COLUMN_MAP));
  const droppedHeaders = headers.filter((h) => h && !kept.has(h));
  const piiDropped = droppedHeaders.filter((h) => PII_HEADERS.includes(h));

  const rows: EmployeeRow[] = [];
  const rejected: RejectedRow[] = [];

  raw.forEach((r, idx) => {
    const ord = idx + 1;
    const employee_number = clean(r['Employee Number']);
    if (!employee_number) {
      rejected.push({ row: ord, employee_number: null, reason: 'Missing Employee Number' });
      return;
    }
    let date_joined: string | null;
    let exit_date: string | null;
    try {
      date_joined = parseHrmsDate(r['Date Joined']);
    } catch (e) {
      rejected.push({ row: ord, employee_number, reason: `Date Joined: ${(e as Error).message}` });
      return;
    }
    if (!date_joined) {
      rejected.push({ row: ord, employee_number, reason: 'Missing Date Joined' });
      return;
    }
    try {
      exit_date = parseHrmsDate(r['Exit Date']);
    } catch (e) {
      rejected.push({ row: ord, employee_number, reason: `Exit Date: ${(e as Error).message}` });
      return;
    }
    if (exit_date && exit_date < date_joined) {
      rejected.push({
        row: ord,
        employee_number,
        reason: `Exit Date (${exit_date}) is before Date Joined (${date_joined})`,
      });
      return;
    }

    // Built from the whitelist only: PII never makes it into this object.
    rows.push({
      employee_number,
      full_name: clean(r['Full Name']),
      work_email: clean(r['Work Email']),
      gender: clean(r['Gender']),
      location: clean(r['Location']),
      business_unit: clean(r['Business Unit']),
      department_raw: clean(r['Department']),
      sub_department: clean(r['Sub Department']),
      job_title: clean(r['Job Title']),
      reporting_to: clean(r['Reporting To']),
      reporting_manager_emp_no: clean(r['Reporting Manager Employee Number']),
      worker_type: clean(r['Worker Type']),
      time_type: clean(r['Time Type']),
      employment_status: clean(r['Employment Status']),
      exit_status: clean(r['Exit Status']),
      termination_type: clean(r['Termination Type']),
      termination_reason: clean(r['Termination Reason']),
      resignation_note: clean(r['Resignation Note']),
      date_joined,
      exit_date,
      ord,
    });
  });

  return { headers, missingHeaders, droppedHeaders, piiDropped, rows, rejected, rowsTotal: raw.length };
}

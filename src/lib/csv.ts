import Papa from 'papaparse';

/** Trigger a browser download of rows as a UTF-8 CSV (BOM so Excel opens it cleanly). */
export function downloadCsv(filename: string, rows: Record<string, unknown>[], columns?: string[]) {
  const csv = Papa.unparse(rows, { columns });
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

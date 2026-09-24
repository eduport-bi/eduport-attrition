import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface Option { value: string; label?: string; hint?: string }

interface Props {
  label: string;
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string; // shown when nothing selected
  disabled?: boolean;
  loading?: boolean;
  className?: string;
}

/** Searchable multi-select with checkboxes. Empty selection means "All". */
export function MultiSelect({ label, options, value, onChange, placeholder = 'All', disabled, loading, className = '' }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => (o.label ?? o.value).toLowerCase().includes(s)) : options;
  }, [options, q]);

  const selected = new Set(value);
  const toggle = (v: string) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v); else next.add(v);
    onChange([...next]);
  };

  const summary =
    value.length === 0 ? placeholder
    : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? value[0])
    : `${value.length} selected`;

  return (
    <div ref={ref} className={`relative ${className}`}>
      <span className="label">{label}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="input flex items-center justify-between gap-2 text-left disabled:opacity-50"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`truncate ${value.length ? '' : 'text-slate-500 dark:text-slate-400'}`}>{loading ? 'Loading...' : summary}</span>
        <span className="flex shrink-0 items-center gap-1">
          {value.length > 0 && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onChange([]); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onChange([]); } }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              aria-label={`Clear ${label}`}
            >
              <X size={14} />
            </span>
          )}
          <ChevronDown size={16} className="text-slate-400" />
        </span>
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[16rem] rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-2 border-b border-slate-200 px-2 py-1.5 dark:border-slate-700">
            <Search size={14} className="text-slate-400" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search..."
              className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
            />
            {filtered.length > 0 && filtered.some((o) => !selected.has(o.value)) && (
              <button
                type="button"
                onClick={() => onChange([...new Set([...value, ...filtered.map((o) => o.value)])])}
                className="whitespace-nowrap text-xs text-brand-600 hover:underline"
                title={q ? 'Select all matching' : 'Select all'}
              >
                {q ? 'All matching' : 'Select all'}
              </button>
            )}
            {value.length > 0 && (
              <button type="button" onClick={() => onChange([])} className="text-xs text-slate-500 hover:underline">
                Clear
              </button>
            )}
          </div>
          <ul role="listbox" className="max-h-64 overflow-auto py-1 text-sm">
            {filtered.length === 0 && <li className="px-3 py-2 text-slate-500">No matches</li>}
            {filtered.map((o) => {
              const on = selected.has(o.value);
              return (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(o.value)}
                  className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>
                    {on && <Check size={12} />}
                  </span>
                  <span className="flex-1 truncate">{o.label ?? o.value}</span>
                  {o.hint && <span className="text-xs text-slate-400">{o.hint}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

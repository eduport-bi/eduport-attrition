import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface Option { value: string; label?: string; hint?: string; /** Extra text the search box also matches. */ keywords?: string }

interface Props {
  label: string;
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string; // shown when nothing selected
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  /**
   * The empty selection means "everything" (filters). The list then shows every box ticked,
   * unticking one keeps all the others, and ticking everything again goes back to "All".
   * Leave off where an empty selection means "nothing chosen yet" (e.g. Compare).
   */
  emptyMeansAll?: boolean;
}

/** Searchable multi-select with checkboxes. */
export function MultiSelect({ label, options, value, onChange, placeholder = 'All', disabled, loading, className = '', emptyMeansAll = false }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // emptyMeansAll only: the user pressed Clear, so show nothing ticked until they tick something.
  const [cleared, setCleared] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) { setCleared(false); return; }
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
    return s ? options.filter((o) => `${o.label ?? o.value} ${o.keywords ?? ''}`.toLowerCase().includes(s)) : options;
  }, [options, q]);

  const selected = new Set(value);
  /** Everything counts as ticked: nothing is selected and that means "All". */
  const allImplicit = emptyMeansAll && value.length === 0 && !cleared;
  const isOn = (v: string) => allImplicit || selected.has(v);

  /** In emptyMeansAll mode, a selection that covers every option is stored as [] ("All"). */
  const commit = (next: string[]) => {
    if (emptyMeansAll) {
      const set = new Set(next);
      if (options.length > 0 && options.every((o) => set.has(o.value))) { setCleared(false); onChange([]); return; }
      if (next.length === 0) setCleared(true); // last box unticked: show none ticked while the list is open
    }
    onChange(next);
  };

  const toggle = (v: string) => {
    if (allImplicit) { commit(options.map((o) => o.value).filter((x) => x !== v)); return; } // untick one out of "All"
    const next = new Set(selected);
    if (next.has(v)) next.delete(v); else next.add(v);
    commit([...next]);
  };

  const summary =
    value.length === 0 ? placeholder
    : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? value[0])
    : `${value.length} selected`;

  const hasUnticked = filtered.some((o) => !isOn(o.value));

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
              onClick={(e) => { e.stopPropagation(); setCleared(false); onChange([]); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setCleared(false); onChange([]); } }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              aria-label={emptyMeansAll ? `Show all ${label}` : `Clear ${label}`}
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
            {emptyMeansAll ? (
              <>
                {q && filtered.length > 0 && (
                  <button type="button" onClick={() => commit(filtered.map((o) => o.value))}
                    className="whitespace-nowrap text-xs text-brand-600 hover:underline" title="Tick only the matching items">
                    Only matching
                  </button>
                )}
                {!q && hasUnticked && (
                  <button type="button" onClick={() => { setCleared(false); onChange([]); }}
                    className="whitespace-nowrap text-xs text-brand-600 hover:underline" title="Tick everything">
                    Select all
                  </button>
                )}
                {(allImplicit || value.length > 0) && (
                  <button type="button" onClick={() => { setCleared(true); onChange([]); }}
                    className="text-xs text-slate-500 hover:underline" title="Untick everything, then tick the ones you want">
                    Clear
                  </button>
                )}
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
          <ul role="listbox" className="max-h-64 overflow-auto py-1 text-sm">
            {filtered.length === 0 && <li className="px-3 py-2 text-slate-500">No matches</li>}
            {filtered.map((o) => {
              const on = isOn(o.value);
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
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={o.label ?? o.value}>{o.label ?? o.value}</span>
                    {o.hint && <span className="block truncate text-xs text-slate-400" title={o.hint}>{o.hint}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {emptyMeansAll && cleared && value.length === 0 && (
            <p className="border-t border-slate-200 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-700">
              Nothing ticked shows everything. Tick the ones you want.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

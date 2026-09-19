import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function CardSkeleton({ height = 'h-64' }: { height?: string }) {
  return (
    <div className="card p-4">
      <Skeleton className="mb-3 h-4 w-40" />
      <Skeleton className={`w-full ${height}`} />
    </div>
  );
}

export function EmptyState({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-slate-500 dark:text-slate-400">
      <div className="grid h-14 w-14 place-items-center rounded-full bg-slate-100 text-slate-300 dark:bg-slate-800 dark:text-slate-600">{icon ?? <Inbox size={26} />}</div>
      <div className="text-sm font-medium text-slate-700 dark:text-slate-200">{title}</div>
      {hint && <div className="max-w-sm text-xs">{hint}</div>}
    </div>
  );
}

/** Tailwind classes for a card's icon badge, by accent colour. */
export const ACCENT: Record<string, string> = {
  blue: 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300',
  rose: 'bg-rose-100 text-rose-600 dark:bg-rose-900/40 dark:text-rose-300',
  amber: 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300',
  violet: 'bg-violet-100 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300',
  emerald: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300',
  sky: 'bg-sky-100 text-sky-600 dark:bg-sky-900/40 dark:text-sky-300',
  orange: 'bg-orange-100 text-orange-600 dark:bg-orange-900/40 dark:text-orange-300',
  pink: 'bg-pink-100 text-pink-600 dark:bg-pink-900/40 dark:text-pink-300',
  teal: 'bg-teal-100 text-teal-600 dark:bg-teal-900/40 dark:text-teal-300',
};

export function Card({ title, subtitle, actions, children, className = '', icon, accent = 'blue' }: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Small icon "sticker" shown before the title. */
  icon?: ReactNode;
  accent?: keyof typeof ACCENT;
}) {
  return (
    <section className={`card flex h-full flex-col p-3 ${className}`}>
      {(title || actions) && (
        <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            {icon && <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${ACCENT[accent]}`}>{icon}</span>}
            <div>
              {title && <h2 className="text-[13px] font-semibold leading-tight text-slate-800 dark:text-slate-100">{title}</h2>}
              {subtitle && <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">{subtitle}</p>}
            </div>
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

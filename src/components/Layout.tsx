import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LogOut, Moon, Sun, BarChart3, Upload, Users, ShieldAlert, GitCompareArrows, Menu, X, Database } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { useSyncStatus } from '../hooks/useAttrition';
import { QuickSearch } from './QuickSearch';

function fmtIst(ts: string | null | undefined): string | null {
  if (!ts) return null;
  const d = new Date(ts.replace(' ', 'T') + (ts.endsWith('Z') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST';
}

const PAGE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/compare': 'Compare',
  '/risk': 'Resignation risk',
  '/upload': 'Data',
  '/users': 'Users',
};

export function Layout() {
  const { profile, isAdmin, signOut } = useAuth();
  const { isDark, toggle } = useTheme();
  const sync = useSyncStatus();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const asOf = fmtIst(sync.data?.source_as_of_ist);

  const links = [
    { to: '/', label: 'Dashboard', icon: BarChart3, admin: false },
    { to: '/compare', label: 'Compare', icon: GitCompareArrows, admin: false },
    { to: '/risk', label: 'Risk', icon: ShieldAlert, admin: false },
    { to: '/upload', label: 'Data & sync', icon: Upload, admin: true },
    { to: '/users', label: 'Users', icon: Users, admin: true },
  ].filter((l) => !l.admin || isAdmin);

  const initials = (profile?.email ?? '?').slice(0, 2).toUpperCase();
  const title = PAGE_TITLES[location.pathname] ?? 'Dashboard';

  const sidebar = (
    <aside className="flex h-full w-64 flex-col p-4">
      <NavLink to="/" className="mb-6 flex items-center gap-2.5 px-2" onClick={() => setOpen(false)}>
        <span className="rounded-lg bg-white p-1.5 shadow-soft"><img src="/logo.png" alt="Eduport" className="h-7 w-auto" /></span>
        <span className="text-sm font-semibold tracking-wide text-slate-700 dark:text-slate-200">Attrition</span>
      </NavLink>

      <nav className="flex flex-col gap-1">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.to === '/'} onClick={() => setOpen(false)}
            className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}>
            <l.icon size={18} /> {l.label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto space-y-3">
        {asOf && (
          <div className={`rounded-xl px-3 py-2 text-xs ${sync.data?.last_error ? 'bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200'}`}
            title={sync.data?.last_error ? `Last sync failed: ${sync.data.last_error}` : 'Synced from the icku HR database'}>
            <div className="flex items-center gap-1.5 font-medium"><Database size={12} /> icku data</div>
            <div className="opacity-80">as of {asOf}</div>
          </div>
        )}
        <div className="flex items-center gap-2 rounded-xl bg-white/70 p-2 shadow-soft dark:bg-slate-800/70">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-xs font-bold text-white">{initials}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium" title={profile?.email ?? ''}>{profile?.email}</div>
            <div className="text-[10px] uppercase tracking-wide text-slate-500">{profile?.role}</div>
          </div>
          <button className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-700 dark:hover:text-white" onClick={toggle} aria-label="Toggle theme" title="Light / dark">
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-slate-700" onClick={signOut} aria-label="Sign out" title="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop sidebar */}
      <div className="sticky top-0 hidden h-screen shrink-0 lg:block">{sidebar}</div>

      {/* Mobile sidebar */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 bg-[#f5f4fa] shadow-lift animate-slide-in-right dark:bg-[#101218]" style={{ animationName: 'fade-up' }}>
            {sidebar}
          </div>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 h-16 backdrop-blur">
          <div className="flex h-full items-center gap-3 px-4 sm:px-6">
            <button className="btn-secondary px-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Menu"><Menu size={18} /></button>
            <h1 className="hidden text-base font-semibold sm:block">{title}</h1>
            <div className="flex flex-1 justify-center px-2"><QuickSearch /></div>
            <div className="hidden items-center gap-2 md:flex">
              <span className="rounded-full bg-white/70 px-3 py-1.5 text-xs text-slate-600 shadow-soft dark:bg-slate-800/70 dark:text-slate-300">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
            </div>
          </div>
        </header>
        <main className="px-4 pb-10 sm:px-6">
          <div key={location.pathname} className="animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
      {open && <button className="fixed right-3 top-3 z-50 rounded-full bg-white p-2 shadow-lift lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={16} /></button>}
    </div>
  );
}

import { NavLink, Outlet } from 'react-router-dom';
import { LogOut, Moon, Sun, BarChart3, Upload, Users, ShieldAlert, GitCompareArrows } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { useSyncStatus } from '../hooks/useAttrition';

function fmtIst(ts: string | null | undefined): string | null {
  if (!ts) return null;
  // timestamp without time zone, already in IST: format without shifting
  const d = new Date(ts.replace(' ', 'T') + (ts.endsWith('Z') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST';
}

export function Layout() {
  const { profile, isAdmin, signOut } = useAuth();
  const { isDark, toggle } = useTheme();
  const sync = useSyncStatus();
  const asOf = fmtIst(sync.data?.source_as_of_ist);

  const links = [
    { to: '/', label: 'Dashboard', icon: BarChart3, admin: false },
    { to: '/compare', label: 'Compare', icon: GitCompareArrows, admin: false },
    { to: '/risk', label: 'Risk', icon: ShieldAlert, admin: false },
    { to: '/upload', label: 'Upload', icon: Upload, admin: true },
    { to: '/users', label: 'Users', icon: Users, admin: true },
  ].filter((l) => !l.admin || isAdmin);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 h-14 border-b border-orange-100 bg-white/95 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-ink/95">
        <div className="mx-auto flex h-full max-w-screen-2xl items-center gap-4 px-4 sm:px-6">
          <NavLink to="/" className="flex items-center gap-2.5" title="Eduport Attrition">
            <span className="rounded-md bg-white px-1.5 py-0.5 ring-1 ring-orange-100 dark:ring-0">
              <img src="/logo.png" alt="Eduport" className="h-7 w-auto" />
            </span>
            <span className="hidden text-sm font-semibold tracking-wide text-slate-700 sm:inline dark:text-slate-200">Attrition</span>
          </NavLink>
          <nav className="flex items-center gap-1 overflow-x-auto">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm ${isActive ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`
                }
              >
                <l.icon size={16} /> <span className="hidden sm:inline">{l.label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {asOf && (
              <span
                className={`hidden whitespace-nowrap rounded-md px-2 py-1 text-xs lg:inline ${sync.data?.last_error ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-200' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200'}`}
                title={sync.data?.last_error ? `Last sync failed: ${sync.data.last_error}` : `Synced from HR database at ${sync.data?.last_success_at ? new Date(sync.data.last_success_at).toLocaleString() : ''}`}
              >
                Data as of {asOf}
              </span>
            )}
            <span className="hidden max-w-[14rem] truncate text-xs text-slate-500 md:inline dark:text-slate-400" title={profile?.email ?? ''}>
              {profile?.email}
              {profile?.role && <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 text-[10px] uppercase dark:bg-slate-800">{profile.role}</span>}
            </span>
            <button className="btn-secondary px-2" onClick={toggle} aria-label="Toggle theme" title="Toggle light/dark">
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button className="btn-secondary px-2" onClick={signOut} aria-label="Sign out" title="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-screen-2xl px-4 py-4 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}

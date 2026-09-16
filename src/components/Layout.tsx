import { NavLink, Outlet } from 'react-router-dom';
import { LogOut, Moon, Sun, BarChart3, Upload, GitBranch, Users } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';

export function Layout() {
  const { profile, isAdmin, signOut } = useAuth();
  const { isDark, toggle } = useTheme();

  const links = [
    { to: '/', label: 'Dashboard', icon: BarChart3, admin: false },
    { to: '/upload', label: 'Upload', icon: Upload, admin: true },
    { to: '/mappings', label: 'Mappings', icon: GitBranch, admin: true },
    { to: '/users', label: 'Users', icon: Users, admin: true },
  ].filter((l) => !l.admin || isAdmin);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex h-full max-w-screen-2xl items-center gap-4 px-4 sm:px-6">
          <NavLink to="/" className="flex items-center gap-2 font-semibold">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-xs text-white">EP</span>
            <span className="hidden sm:inline">Attrition</span>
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

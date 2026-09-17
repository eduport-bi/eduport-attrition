import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { KeyRound, ArrowRight } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../components/ui/Toast';

/**
 * Two ways in:
 *  - Viewer: type your work e-mail. If an admin has added it on the Users page,
 *    you're in (anonymous Supabase session + claim_viewer_access). No password.
 *  - Admin: e-mail + password (accounts created by an admin in Supabase).
 */
export function Login() {
  const { session, loading, hasAccess, refreshProfile } = useAuth();
  const toast = useToast();
  const [mode, setMode] = useState<'viewer' | 'admin'>('viewer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState<string | null>(null);

  if (!loading && session && hasAccess) return <Navigate to="/" replace />;

  async function viewerSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setDenied(null);
    try {
      // Reuse an existing anonymous session if there is one, else create one.
      let { data: { session: s } } = await supabase.auth.getSession();
      if (!s) {
        const { data, error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
        s = data.session;
      }
      const { error } = await supabase.rpc('claim_viewer_access', { p_email: email.trim() });
      if (error) {
        // Not on the allowlist: drop the anonymous session again so nothing lingers.
        if (s?.user.is_anonymous) await supabase.auth.signOut();
        setDenied(error.message);
        return;
      }
      await refreshProfile();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function adminSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm p-6">
        <div className="mb-6 flex items-center gap-3">
          <span className="rounded-lg bg-white p-1.5 ring-1 ring-orange-100"><img src="/logo.png" alt="Eduport" className="h-9 w-auto" /></span>
          <div>
            <h1 className="text-lg font-semibold">Attrition Dashboard</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'viewer' ? 'Enter your work e-mail to continue' : 'Admin sign in'}
            </p>
          </div>
        </div>

        {mode === 'viewer' ? (
          <form onSubmit={viewerSubmit} className="space-y-3">
            <div>
              <label className="label" htmlFor="email">Work e-mail</label>
              <input id="email" type="email" required autoComplete="email" autoFocus className="input"
                placeholder="name@eduport.app" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button type="submit" className="btn-primary w-full" disabled={busy}>
              {busy ? 'Checking...' : <>Continue <ArrowRight size={16} /></>}
            </button>
            {denied && (
              <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">{denied}</p>
            )}
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              Access is granted by the BI team. No password needed.
            </p>
          </form>
        ) : (
          <form onSubmit={adminSubmit} className="space-y-3">
            <div>
              <label className="label" htmlFor="email">E-mail</label>
              <input id="email" type="email" required autoComplete="username" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" required autoComplete="current-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
          </form>
        )}

        <div className="mt-5 border-t border-slate-200 pt-3 text-center dark:border-slate-800">
          {mode === 'viewer' ? (
            <button className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-brand-600 dark:text-slate-400" onClick={() => setMode('admin')}>
              <KeyRound size={12} /> Admin sign in
            </button>
          ) : (
            <button className="text-xs text-slate-500 hover:text-brand-600 dark:text-slate-400" onClick={() => setMode('viewer')}>
              Back to viewer access
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

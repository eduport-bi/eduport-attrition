import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, Pencil } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { Card, EmptyState } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../hooks/useAuth';
import type { UsersData } from '../lib/types';

export function Users() {
  const toast = useToast();
  const qc = useQueryClient();
  const { profile } = useAuth();
  const [email, setEmail] = useState('');
  const [depts, setDepts] = useState<string[]>([]);
  const [adminEmail, setAdminEmail] = useState('');

  const users = useQuery<UsersData>({
    queryKey: ['app-users'],
    queryFn: async () => (unwrap(await supabase.rpc('list_app_users')) as UsersData | null) ?? { admins: [], viewers: [], pending: [] },
  });
  const departments = useQuery<string[]>({
    queryKey: ['departments'],
    queryFn: async () => (unwrap(await supabase.from('departments').select('name').order('sort_order')) as { name: string }[]).map((d) => d.name),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['app-users'] });

  async function saveViewer(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('upsert_viewer', {
      p_email: email.trim(),
      p_allowed_departments: depts.length ? depts : null,
    });
    if (error) return toast.error(error.message);
    toast.success(`${email.trim().toLowerCase()} can now view the dashboard`);
    setEmail('');
    setDepts([]);
    refresh();
  }

  async function removeViewer(em: string) {
    if (!window.confirm(`Remove viewer access for ${em}?`)) return;
    const { error } = await supabase.rpc('remove_viewer', { p_email: em });
    if (error) return toast.error(error.message);
    toast.success('Viewer removed');
    refresh();
  }

  async function makeAdmin(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('upsert_app_user', { p_email: adminEmail.trim(), p_role: 'admin', p_allowed_departments: null });
    if (error) return toast.error(error.message);
    toast.success(`${adminEmail.trim()} is now an admin`);
    setAdminEmail('');
    refresh();
  }

  async function removeAdmin(userId: string, em: string) {
    if (!window.confirm(`Remove admin access for ${em}?`)) return;
    const { error } = await supabase.rpc('remove_app_user', { p_user_id: userId });
    if (error) return toast.error(error.message);
    toast.success('Admin removed');
    refresh();
  }

  const d = users.data;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card title="Give viewer access" subtitle="Viewers just type their work e-mail on the login page. No password, no verification. Leave departments empty for access to all.">
        <form onSubmit={saveViewer} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <label className="label">Work e-mail</label>
            <input type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@eduport.app" />
          </div>
          <MultiSelect label="Allowed departments" placeholder="All departments"
            options={(departments.data ?? []).map((x) => ({ value: x }))} value={depts} onChange={setDepts} />
          <div className="flex items-end">
            <button className="btn-primary w-full sm:w-auto" type="submit">Add viewer</button>
          </div>
        </form>
      </Card>

      <Card title={`Viewers (${d?.viewers.length ?? 0})`}>
        {users.isLoading ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : !d?.viewers.length ? (
          <EmptyState title="No viewers yet" hint="Add a work e-mail above. The person can then open the site and type it in." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem]">
              <thead className="border-b border-slate-200 dark:border-slate-800">
                <tr><th className="th">E-mail</th><th className="th">Departments</th><th className="th">Status</th><th className="th">Last seen</th><th className="th" /></tr>
              </thead>
              <tbody>
                {d.viewers.map((v) => (
                  <tr key={v.email} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                    <td className="td">{v.email}</td>
                    <td className="td text-xs">{v.allowed_departments?.length ? v.allowed_departments.join(', ') : 'All'}</td>
                    <td className="td text-xs">
                      {v.sessions > 0
                        ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200">Active</span>
                        : <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">Not signed in yet</span>}
                    </td>
                    <td className="td whitespace-nowrap text-xs">{v.last_seen_at ? new Date(v.last_seen_at).toLocaleString() : '-'}</td>
                    <td className="td text-right">
                      <span className="inline-flex gap-2">
                        <button className="text-slate-400 hover:text-brand-600" title="Edit departments"
                          onClick={() => { setEmail(v.email); setDepts(v.allowed_departments ?? []); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                          <Pencil size={16} />
                        </button>
                        <button className="text-slate-400 hover:text-red-600" title="Remove" onClick={() => removeViewer(v.email)}><Trash2 size={16} /></button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`Admins (${d?.admins.length ?? 0})`} subtitle="Admins sign in with e-mail and password and can upload data, edit mappings and manage users. Create the account first in Supabase (Authentication > Users > Add user, Auto Confirm), then promote it here.">
        <form onSubmit={makeAdmin} className="mb-4 flex flex-wrap gap-2">
          <input type="email" className="input max-w-xs" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="existing account e-mail" list="pending-emails" />
          <datalist id="pending-emails">{(d?.pending ?? []).map((p) => <option key={p.user_id} value={p.email} />)}</datalist>
          <button className="btn-secondary" type="submit">Make admin</button>
        </form>
        <table className="w-full">
          <thead className="border-b border-slate-200 dark:border-slate-800">
            <tr><th className="th">E-mail</th><th className="th">Last sign-in</th><th className="th" /></tr>
          </thead>
          <tbody>
            {(d?.admins ?? []).map((a) => (
              <tr key={a.user_id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                <td className="td">{a.email}{a.user_id === profile?.user_id && <span className="ml-1 text-xs text-slate-400">(you)</span>}</td>
                <td className="td whitespace-nowrap text-xs">{a.last_sign_in_at ? new Date(a.last_sign_in_at).toLocaleString() : '-'}</td>
                <td className="td text-right">
                  {a.user_id !== profile?.user_id && (
                    <button className="text-slate-400 hover:text-red-600" onClick={() => removeAdmin(a.user_id, a.email)} aria-label="Remove admin"><Trash2 size={16} /></button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

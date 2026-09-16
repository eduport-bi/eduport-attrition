import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { supabase, unwrap } from '../lib/supabase';
import { Card, EmptyState } from '../components/ui/States';
import { MultiSelect } from '../components/filters/MultiSelect';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../hooks/useAuth';
import type { AppUser, Role } from '../lib/types';

export function Users() {
  const toast = useToast();
  const qc = useQueryClient();
  const { profile } = useAuth();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [depts, setDepts] = useState<string[]>([]);

  const users = useQuery<AppUser[]>({
    queryKey: ['app-users'],
    queryFn: async () => (unwrap(await supabase.rpc('list_app_users')) as AppUser[] | null) ?? [],
  });
  const departments = useQuery<string[]>({
    queryKey: ['departments'],
    queryFn: async () => (unwrap(await supabase.from('departments').select('name').order('sort_order')) as { name: string }[]).map((d) => d.name),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('upsert_app_user', {
      p_email: email.trim(),
      p_role: role,
      p_allowed_departments: depts.length ? depts : null,
    });
    if (error) return toast.error(error.message);
    toast.success(`${email.trim()} is now a ${role}`);
    setEmail('');
    setDepts([]);
    qc.invalidateQueries({ queryKey: ['app-users'] });
  }

  function edit(u: AppUser) {
    setEmail(u.email);
    setRole(u.role ?? 'viewer');
    setDepts(u.allowed_departments ?? []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function remove(u: AppUser) {
    if (!window.confirm(`Remove dashboard access for ${u.email}?`)) return;
    const { error } = await supabase.rpc('remove_app_user', { p_user_id: u.user_id });
    if (error) return toast.error(error.message);
    toast.success('Access removed');
    qc.invalidateQueries({ queryKey: ['app-users'] });
  }

  const granted = (users.data ?? []).filter((u) => u.role);
  const pending = (users.data ?? []).filter((u) => !u.role);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card title="Grant access" subtitle="The person must sign up first (Login page). Then add their e-mail here. Leave departments empty for access to all.">
        <form onSubmit={save} className="grid gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]">
          <div>
            <label className="label">E-mail</label>
            <input type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@eduport.app" />
          </div>
          <div>
            <label className="label">Role</label>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <MultiSelect label="Allowed departments" placeholder="All departments"
            options={(departments.data ?? []).map((d) => ({ value: d }))} value={depts} onChange={setDepts} />
          <div className="flex items-end">
            <button className="btn-primary w-full sm:w-auto" type="submit">Save</button>
          </div>
        </form>
      </Card>

      {pending.length > 0 && (
        <Card title={`Awaiting access (${pending.length})`} subtitle="Signed up but not yet granted a role. Click to grant.">
          <div className="flex flex-wrap gap-2">
            {pending.map((u) => (
              <button key={u.user_id} onClick={() => edit(u)} className="btn-secondary text-xs">{u.email}</button>
            ))}
          </div>
        </Card>
      )}

      <Card title="Users with access">
        {users.isLoading ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : granted.length === 0 ? (
          <EmptyState title="No users yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem]">
              <thead className="border-b border-slate-200 dark:border-slate-800">
                <tr><th className="th">E-mail</th><th className="th">Role</th><th className="th">Departments</th><th className="th">Last sign-in</th><th className="th" /></tr>
              </thead>
              <tbody>
                {granted.map((u) => (
                  <tr key={u.user_id} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                    <td className="td">
                      <button className="text-left hover:underline" onClick={() => edit(u)}>{u.email}</button>
                      {u.user_id === profile?.user_id && <span className="ml-1 text-xs text-slate-400">(you)</span>}
                    </td>
                    <td className="td"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs uppercase dark:bg-slate-800">{u.role}</span></td>
                    <td className="td text-xs">{u.allowed_departments?.length ? u.allowed_departments.join(', ') : 'All'}</td>
                    <td className="td whitespace-nowrap text-xs">{u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleString() : '-'}</td>
                    <td className="td text-right">
                      {u.user_id !== profile?.user_id && (
                        <button className="text-slate-400 hover:text-red-600" onClick={() => remove(u)} aria-label="Remove access"><Trash2 size={16} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

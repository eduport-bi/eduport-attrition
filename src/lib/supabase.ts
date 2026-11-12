import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Fail loudly at startup rather than with confusing network errors later.
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. See .env.example');
}

// Anon key only. All privileged work happens in Postgres RPCs guarded by RLS / is_admin().
export const supabase = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

/**
 * Dashboard scope: when the "Include training team" box is unticked, tell the database to leave
 * out employees who report to a training-team manager (see scoped_employees()).
 */
export function withScope<B extends { setHeader(name: string, value: string): B }>(builder: B, includeTraining?: boolean): B {
  return includeTraining === false ? builder.setHeader('x-exclude-training', '1') : builder;
}

/** Call an Edge Function and return its JSON, turning its {error} body into a readable Error. */
export async function callFn<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let msg = error.message;
    if (ctx && typeof ctx.json === 'function') {
      try { const j = await ctx.clone().json(); if (j?.error) msg = String(j.error); } catch { /* keep message */ }
    }
    throw new Error(msg);
  }
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: string }).error) throw new Error((data as { error: string }).error);
  return data as T;
}

/** Unwrap a Supabase RPC/query result, throwing a readable Error on failure. */
export function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

import { useAuth } from '../hooks/useAuth';

export function AccessPending() {
  const { profile, session, signOut, refreshProfile } = useAuth();
  const email = profile?.email ?? session?.user.email ?? '';
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-amber-100 text-2xl dark:bg-amber-900/40">⏳</div>
        <h1 className="text-lg font-semibold">Access pending</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          You are signed in as <strong>{email}</strong>, but an admin has not granted you access to the dashboard yet.
          Ask the BI team to add this e-mail on the Users page.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn-secondary" onClick={refreshProfile}>Check again</button>
          <button className="btn-primary" onClick={signOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

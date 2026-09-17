import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { ToastProvider } from './components/ui/Toast';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { AccessPending } from './pages/AccessPending';
import { Dashboard } from './pages/Dashboard';
import { Upload } from './pages/Upload';
import { Users } from './pages/Users';
import { Risk } from './pages/Risk';
import { Compare } from './pages/Compare';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading...</div>
  );
}

/** Requires a signed-in user with an app_users row. */
function RequireAccess() {
  const { session, loading, hasAccess } = useAuth();
  if (loading) return <Splash />;
  if (!session) return <Navigate to="/login" replace />;
  // Anonymous (viewer) sessions without a role go back to the e-mail prompt;
  // password accounts without a role see the "Access pending" screen.
  if (!hasAccess) return session.user.is_anonymous ? <Navigate to="/login" replace /> : <AccessPending />;
  return <Outlet />;
}

function RequireAdmin() {
  const { isAdmin } = useAuth();
  return isAdmin ? <Outlet /> : <Navigate to="/" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route element={<RequireAccess />}>
                <Route element={<Layout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="/compare" element={<Compare />} />
                  <Route element={<RequireAdmin />}>
                    <Route path="/risk" element={<Risk />} />
                    <Route path="/upload" element={<Upload />} />
                    <Route path="/users" element={<Users />} />
                  </Route>
                </Route>
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

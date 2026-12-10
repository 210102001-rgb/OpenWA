import { useState, useEffect, useCallback, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazyWithRetry as lazy } from './utils/lazyWithRetry';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { useRole, type UserRole } from './hooks/useRole';
import { RoleProvider } from './components/RoleProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { API_BASE_URL } from './services/api';
import { clearActorState, resolveStartupValidation, shouldHoldRoutesForStartupValidation } from './utils/authLifecycle';
import './App.css';

const Login = lazy(() => import('./pages/Login').then(m => ({ default: m.Login })));
const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const Sessions = lazy(() => import('./pages/Sessions').then(m => ({ default: m.Sessions })));
const Webhooks = lazy(() => import('./pages/Webhooks').then(m => ({ default: m.Webhooks })));
const Templates = lazy(() => import('./pages/Templates').then(m => ({ default: m.Templates })));
const Logs = lazy(() => import('./pages/Logs').then(m => ({ default: m.Logs })));
const Users = lazy(() => import('./pages/Users').then(m => ({ default: m.Users })));
const Send = lazy(() => import('./pages/Send').then(m => ({ default: m.Send })));
const Phonebook = lazy(() => import('./pages/Phonebook').then(m => ({ default: m.Phonebook })));
const Autoreply = lazy(() => import('./pages/Autoreply').then(m => ({ default: m.Autoreply })));
const Submission = lazy(() => import('./pages/Submission').then(m => ({ default: m.Submission })));
const FollowUp = lazy(() => import('./pages/FollowUp').then(m => ({ default: m.FollowUp })));
const Rotator = lazy(() => import('./pages/Rotator').then(m => ({ default: m.Rotator })));
const FlowPage = lazy(() => import('./pages/Flow').then(m => ({ default: m.FlowPage })));
const AiPage = lazy(() => import('./pages/Ai').then(m => ({ default: m.AiPage })));
const MessagesHistory = lazy(() => import('./pages/MessagesHistory').then(m => ({ default: m.MessagesHistory })));
const Infrastructure = lazy(() => import('./pages/Infrastructure').then(m => ({ default: m.Infrastructure })));
const EmailSettings = lazy(() => import('./pages/EmailSettings').then(m => ({ default: m.EmailSettings })));
const Plugins = lazy(() => import('./pages/Plugins'));
const Invoices = lazy(() => import('./pages/Invoices').then(m => ({ default: m.Invoices })));
const Packages = lazy(() => import('./pages/Packages').then(m => ({ default: m.Packages })));
const Onboarding = lazy(() => import('./pages/Onboarding').then(m => ({ default: m.Onboarding })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

function AppContent() {
  // Initialize from sessionStorage to avoid setState in effect
  const savedKey = sessionStorage.getItem('openwa_api_key');
  const savedAuthType = sessionStorage.getItem('openwa_auth_type') as 'apiKey' | 'jwt' | null;
  const [isAuthenticated, setIsAuthenticated] = useState(!!savedKey);
  // Until the startup /auth/validate settles, a missing cached role must not let the
  // catch-all route redirect an admin deep-link to `/` (see authLifecycle).
  const [startupValidationSettled, setStartupValidationSettled] = useState(!savedKey);
  const [, setApiKey] = useState(savedKey || '');
  const { setRole, setScoped, role, scoped } = useRole();

  const handleLogin = async (key: string, authType: 'apiKey' | 'jwt' = 'apiKey') => {
    setApiKey(key);
    sessionStorage.setItem('openwa_api_key', key);
    sessionStorage.setItem('openwa_auth_type', authType);

    if (authType === 'jwt') {
      // JWT login already returned role info, decode from token or re-validate
      try {
        const response = await fetch(`${API_BASE_URL}/auth/validate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}` },
        });
        if (response.ok) {
          const data = await response.json();
          setRole(data.role as UserRole);
          setScoped(data.scoped ?? false);
        }
      } catch {
        setRole('viewer');
      }
    } else {
      // Fetch the role from API (API key flow)
      try {
        const response = await fetch(`${API_BASE_URL}/auth/validate`, {
          method: 'POST',
          headers: { 'X-API-Key': key },
        });
        if (response.ok) {
          const data = await response.json();
          setRole(data.role as UserRole);
          setScoped(data.scoped ?? false);
        }
      } catch {
        setRole('viewer');
      }
    }

    setIsAuthenticated(true);
  };

  const handleLogout = useCallback(() => {
    setApiKey('');
    setIsAuthenticated(false);
    setRole(null);
    setScoped(false);
    sessionStorage.removeItem('openwa_api_key');
    sessionStorage.removeItem('openwa_auth_type');
    // Wipe the React Query cache too: it is keyed by resource, not actor, so without a full
    // clear a logout → login in the same tab with a different key/scope shows the previous
    // actor's sessions/messages/apiKeys/audit rows.
    clearActorState(queryClient);
  }, [setRole, setScoped]);

  // Re-validate and refresh the role on mount if already authenticated
  useEffect(() => {
    if (!savedKey) return;

    const headers: Record<string, string> =
      savedAuthType === 'jwt' ? { Authorization: `Bearer ${savedKey}` } : { 'X-API-Key': savedKey };

    fetch(`${API_BASE_URL}/auth/validate`, {
      method: 'POST',
      headers,
    })
      .then(async res => {
        const decision = resolveStartupValidation(res.status, await res.json().catch(() => null));
        if (decision.action === 'logout') {
          handleLogout();
        } else if (decision.action === 'role') {
          setRole(decision.role);
          setScoped(decision.scoped);
        }
      })
      .catch(() => {
        // Network failure (API unreachable): keep the cached role so a transient outage at
        // page load doesn't eject the user — an explicit 401/403 above still logs out.
      })
      .finally(() => {
        setStartupValidationSettled(true);
      });
  }, [savedKey, savedAuthType, setRole, setScoped, handleLogout]);

  const loadingFallback = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <Loader2 className="animate-spin" size={32} />
    </div>
  );

  if (!isAuthenticated) {
    return (
      <Suspense fallback={loadingFallback}>
        <Login onLogin={handleLogin} />
      </Suspense>
    );
  }

  if (shouldHoldRoutesForStartupValidation(!!savedKey, startupValidationSettled, role)) {
    return loadingFallback;
  }

  return (
    <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={loadingFallback}>
          <Routes>
            <Route path="/" element={<Layout onLogout={handleLogout} userRole={role} scoped={scoped} />}>
              <Route index element={<Dashboard />} />
              <Route path="onboarding" element={<Onboarding />} />
              <Route path="sessions" element={<Sessions />} />
              {role === 'admin' && <Route path="webhooks" element={<Webhooks />} />}
              <Route path="templates" element={<Templates />} />
              {role === 'admin' && !scoped && <Route path="users" element={<Users />} />}
              {role === 'admin' && <Route path="logs" element={<Logs />} />}
              <Route path="send" element={<Send />} />
              <Route path="phonebook" element={<Phonebook />} />
              <Route path="autoreply" element={<Autoreply />} />
              <Route path="submission" element={<Submission />} />
              <Route path="follow-up" element={<FollowUp />} />
              <Route path="rotator" element={<Rotator />} />
              <Route path="flow" element={<FlowPage />} />
              <Route path="ai" element={<AiPage />} />
              <Route path="message-tester" element={<Navigate to="/send" replace />} />
              <Route path="message-history" element={<MessagesHistory />} />
              <Route path="invoices" element={<Invoices />} />
              {role === 'admin' && !scoped && <Route path="packages" element={<Packages />} />}
              {role === 'admin' && !scoped && <Route path="infrastructure" element={<Infrastructure />} />}
              {role === 'admin' && !scoped && <Route path="settings/email" element={<EmailSettings />} />}
              {role === 'admin' && !scoped && <Route path="plugins" element={<Plugins />} />}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RoleProvider>
          <AppContent />
        </RoleProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;

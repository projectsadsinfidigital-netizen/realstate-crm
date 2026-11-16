import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@rems/ui/auth/AuthProvider';
import { configureApp } from '@rems/ui/lib/tenant';
import { App } from '@/app/App';
import { ToastProvider } from '@rems/ui/components/common/feedback';
import './index.css';

configureApp('tenant');

const queryClient = new QueryClient({
  // Data stays fresh for 30 s, so moving between pages shows cached data instantly;
  // every change made in the app invalidates the affected queries right away.
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 30_000 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

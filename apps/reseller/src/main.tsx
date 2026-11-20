import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@rems/ui/auth/AuthProvider';
import { ToastProvider } from '@rems/ui/components/common/feedback';
import { configureApp } from '@rems/ui/lib/tenant';
import { loadPartnerSession } from '@/lib/partner';
import { App } from './app/App';
import './index.css';

configureApp('reseller');

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 30_000 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider loadMe={loadPartnerSession}>
          <App />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

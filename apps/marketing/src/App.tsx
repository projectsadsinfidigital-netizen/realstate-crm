import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SiteLayout } from './components/SiteLayout';
import { HomePage } from './features/HomePage';
import { PartnersPage } from './features/PartnersPage';
import { ContactPage, PrivacyPage, TermsPage } from './features/LegalPages';
import { RegisterPage } from './features/RegisterPage';
import { SignInPage } from './features/SignInPage';

/** Public website: yourdomain.com (local: localhost:5173). */
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage />} />
          <Route path="pricing" element={<RegisterPage />} />
          <Route path="register" element={<Navigate to="/pricing" replace />} />
          <Route path="login" element={<SignInPage />} />
          <Route path="partners" element={<PartnersPage />} />
            <Route path="contact" element={<ContactPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

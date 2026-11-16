import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.VITE_DEV_API_PROXY ?? 'http://localhost:4000';
const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Tenant workspace app: <company>.yourdomain.com (local: <company>.localhost:5174). */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // One .env at the repo root. Only VITE_* variables reach the browser bundle.
  envDir: '../../',
  resolve: {
    alias: { '@rems/ui': dir('../../packages/ui/src'), '@rems/utils': dir('../../packages/utils/src'), '@': dir('./src') },
    conditions: ['source'],
  },
  server: {
    port: 5174,
    strictPort: true,
    // <company>.localhost resolves to 127.0.0.1 in modern browsers – no wildcard DNS needed.
    allowedHosts: ['.localhost'],
    proxy: {
      // changeOrigin stays false so the API sees the browser's Host (company subdomain).
      '/api': { target: apiTarget, changeOrigin: false },
    },
  },
});

/**
 * Axios instance for the future REST backend. Not used by the prototype yet.
 *
 * Usage after the backend exists (example):
 *   export const listPlots = (q: PlotQuery) => http.get<Page<PlotView>>('/plots', { params: q }).then((r) => r.data);
 */
import axios, { AxiosError } from 'axios';
import { ApiError } from '@/mock/db';

export const http = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  timeout: 20_000,
});

http.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('estatepro.token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (r) => r,
  (err: AxiosError<{ message?: string; fieldErrors?: Record<string, string> }>) => {
    const status = err.response?.status ?? 0;
    const message = err.response?.data?.message ?? (status === 0 ? 'Cannot reach the server.' : err.message);
    return Promise.reject(new ApiError(status, message, err.response?.data?.fieldErrors));
  },
);

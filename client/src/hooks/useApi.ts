import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, subscribeToChanges } from '@/api';
import { useToast } from '@/components/ui/Toast';

/**
 * Loads data and keeps it fresh: re-runs when deps change and (prototype) whenever
 * the local data store changes. Later this subscription can become a cache invalidation.
 */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);

  const run = useCallback(async (silent = false) => {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const r = await fnRef.current();
      if (my === seq.current) {
        setData(r);
        setError(null);
      }
    } catch (e) {
      if (my === seq.current) setError(e);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => subscribeToChanges(() => run(true)), [run]);

  return { data, error, loading, reload: () => run() };
}

/** Wraps a write call: toast on success/error, exposes field errors for forms. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string | ((r: T) => string), successBody?: string): Promise<T> => {
      setBusy(true);
      setFieldErrors({});
      try {
        const r = await fn();
        if (success) toast.success(typeof success === 'function' ? success(r) : success, successBody);
        return r;
      } catch (e) {
        if (e instanceof ApiError) {
          setFieldErrors(e.fieldErrors ?? {});
          toast.error(e.status === 422 ? 'Validation failed' : e.status === 409 ? 'Action not allowed' : e.status === 403 ? 'Not permitted' : 'Something went wrong', e.message);
        } else toast.error('Something went wrong', e instanceof Error ? e.message : undefined);
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { run, busy, fieldErrors, setFieldErrors };
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

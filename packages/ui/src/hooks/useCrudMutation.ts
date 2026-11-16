import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useToast } from '@rems/ui/components/common/feedback';

/** Mutation that shows a toast and invalidates the given query keys on success. */
export function useCrudMutation<TVars, TResult = unknown>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: { success?: string; invalidate?: QueryKey[]; onSuccess?: (r: TResult) => void } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (opts.success) toast.success(opts.success);
      for (const key of opts.invalidate ?? []) void qc.invalidateQueries({ queryKey: key });
      opts.onSuccess?.(r);
    },
    onError: toast.error,
  });
}

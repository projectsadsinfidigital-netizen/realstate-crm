import type { z } from 'zod';
import { badRequest } from './errors.js';

/** Parse untrusted input with a Zod schema; throws a 400 with field-level issues on failure. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest(
      'Request validation failed.',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

import type { Response } from 'express';
import type { z } from 'zod';

/** Parse a request body with Zod. On failure, sends a 400 with a plain message and returns null. */
export function validate<T extends z.ZodType>(schema: T, data: unknown, res: Response): z.infer<T> | null {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const first = result.error.issues[0];
  const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
  res.status(400).json({ error: `${where}${first?.message ?? 'Invalid request'}`, issues: result.error.issues });
  return null;
}

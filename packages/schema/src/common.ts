import { z } from 'zod';

/** Stable content id, e.g. "fire_slash". Display names are separate fields. */
export const IdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use lowercase letters, numbers, "_" or "-" (max 64)');
export type Id = z.infer<typeof IdSchema>;

export const SchemaVersionSchema = z.int().min(1);

export interface ValidationIssue {
  /** Dotted path inside the file, e.g. "settings.portrait". Empty for the root. */
  path: string;
  message: string;
}

/** Turns zod issues into short, user-facing lines for the Studio validator and logs. */
export function toIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
}

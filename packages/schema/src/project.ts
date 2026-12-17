import { z } from 'zod';
import { IdSchema, SchemaVersionSchema } from './common.ts';

/** Version of project.json this build of the app writes. Bump + add a migration when the format changes. */
export const CURRENT_PROJECT_SCHEMA_VERSION = 1;

/**
 * project.json (proposal §19.2, DATA_MODELS §1).
 * looseObject: unknown fields written by a newer app are preserved, not dropped (forward compatibility).
 */
export const ProjectManifestSchema = z.looseObject({
  schemaVersion: SchemaVersionSchema,
  id: IdSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  gameMode: z.literal('roguelike'),
  gameModeVersion: z.int().min(1),
  createdWith: z.string(),
  defaultCharacter: IdSchema,
  locale: z.string().default('en'),
  settings: z.looseObject({
    /** Owner decision D2: landscape first. */
    orientation: z.enum(['landscape', 'portrait']).default('landscape'),
    seed: z.int().optional(),
  }),
});

export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

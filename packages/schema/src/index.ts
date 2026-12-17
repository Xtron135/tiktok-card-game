import { ok, err, type Result } from '@tcg/shared';
import { toIssues, type ValidationIssue } from './common.ts';
import { ProjectManifestSchema, CURRENT_PROJECT_SCHEMA_VERSION, type ProjectManifest } from './project.ts';
import { createMigrator } from './migrations.ts';

export * from './common.ts';
export * from './project.ts';
export * from './gift-event.ts';
export * from './migrations.ts';

/** project.json migrations. Empty at v1; add `1: (doc) => …` when v2 is introduced. */
export const projectMigrator = createMigrator('project.json', CURRENT_PROJECT_SCHEMA_VERSION, {});

/** Migrate then validate a parsed project.json. Returns user-facing issues on failure. */
export function loadProjectManifest(json: unknown): Result<{ manifest: ProjectManifest; migratedFrom: number }, ValidationIssue[]> {
  const m = projectMigrator.migrate(json);
  if (!m.ok) return err([{ path: '', message: m.error }]);
  const parsed = ProjectManifestSchema.safeParse(m.value.doc);
  if (!parsed.success) return err(toIssues(parsed.error));
  return ok({ manifest: parsed.data, migratedFrom: m.value.from });
}

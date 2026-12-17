import { err, ok, type Result } from '@tcg/shared';

/** One step: takes a document at version N and returns it at version N+1. Must be pure. */
export type MigrationStep = (doc: Record<string, unknown>) => Record<string, unknown>;

export interface MigrationOutcome {
  doc: Record<string, unknown>;
  from: number;
  to: number;
  /** Versions that were applied, e.g. [1, 2] means 1→2 and 2→3. */
  applied: number[];
}

export interface Migrator {
  readonly current: number;
  migrate(input: unknown): Result<MigrationOutcome>;
}

/**
 * Chains migrations vN → vN+1 → … → current (proposal §20). The input is never mutated.
 * Refuses documents from a newer app version instead of silently corrupting them.
 */
export function createMigrator(kind: string, current: number, steps: Record<number, MigrationStep>): Migrator {
  return {
    current,
    migrate(input) {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) return err(`${kind}: not a JSON object`);
      const raw = input as Record<string, unknown>;
      const from = raw['schemaVersion'];
      if (typeof from !== 'number' || !Number.isInteger(from) || from < 1) return err(`${kind}: missing or invalid "schemaVersion"`);
      if (from > current) {
        return err(`${kind} was saved by a newer version of the app (format v${from}, this app supports up to v${current}). Please update the app.`);
      }
      let doc = structuredClone(raw);
      const applied: number[] = [];
      for (let v = from; v < current; v++) {
        const step = steps[v];
        if (!step) return err(`${kind}: no migration from v${v} to v${v + 1}`);
        doc = { ...step(doc), schemaVersion: v + 1 };
        applied.push(v);
      }
      return ok({ doc, from, to: current, applied });
    },
  };
}

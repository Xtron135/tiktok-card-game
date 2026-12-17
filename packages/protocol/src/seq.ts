import type { Topic } from './topics.ts';

export type SeqDecision = 'apply' | 'stale' | 'gap';

/**
 * Client-side snapshot-then-delta bookkeeping (proposal §17).
 * After a snapshot with seq N, deltas must arrive as N+1, N+2, …
 *  - 'apply': next expected delta
 *  - 'stale': already covered (e.g. a delta that raced the snapshot) → ignore
 *  - 'gap':   something was missed → ask the server for a resync (fresh snapshot)
 */
export class SeqTracker {
  readonly #last = new Map<Topic, number>();

  snapshot(topic: Topic, seq: number): void {
    this.#last.set(topic, seq);
  }

  delta(topic: Topic, seq: number): SeqDecision {
    const last = this.#last.get(topic);
    if (last === undefined) return 'gap'; // no snapshot yet
    if (seq <= last) return 'stale';
    if (seq !== last + 1) return 'gap';
    this.#last.set(topic, seq);
    return 'apply';
  }

  forget(topic: Topic): void {
    this.#last.delete(topic);
  }
}

/** Server side: one monotonically increasing seq per topic. */
export class SeqCounter {
  readonly #seq = new Map<Topic, number>();

  current(topic: Topic): number {
    return this.#seq.get(topic) ?? 0;
  }

  next(topic: Topic): number {
    const n = this.current(topic) + 1;
    this.#seq.set(topic, n);
    return n;
  }
}

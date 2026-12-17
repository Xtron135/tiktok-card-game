/**
 * Time source for everything that waits, aggregates or expires (gift windows, queue expiry, reconnect backoff).
 * Code never calls Date.now()/setTimeout directly; it receives a Clock. Tests and the Studio preview use
 * FakeClock to fast-forward time deterministically (proposal §11.5).
 */
export interface Clock {
  /** Monotonic milliseconds. Use for durations and ordering. */
  now(): number;
  /** Wall-clock time, for logs and CSV only. */
  wallClock(): Date;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export interface TimerHandle {
  readonly id: number;
}

/** Real clock backed by performance.now() and Node timers. */
export class SystemClock implements Clock {
  readonly #timers = new Map<number, ReturnType<typeof globalThis.setTimeout>>();
  #nextId = 1;

  now(): number {
    return performance.now();
  }

  wallClock(): Date {
    return new Date();
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.#nextId++;
    const t = globalThis.setTimeout(() => {
      this.#timers.delete(id);
      fn();
    }, ms);
    this.#timers.set(id, t);
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    const t = this.#timers.get(handle.id);
    if (t !== undefined) {
      globalThis.clearTimeout(t);
      this.#timers.delete(handle.id);
    }
  }
}

interface FakeTimer {
  id: number;
  at: number;
  seq: number;
  fn: () => void;
}

/** Deterministic clock for tests and previews. Time only moves when advance() is called. */
export class FakeClock implements Clock {
  #now: number;
  #wallStart: number;
  #timers: FakeTimer[] = [];
  #nextId = 1;
  #seq = 0;

  constructor(startMs = 0, wallStart = Date.UTC(2026, 0, 1)) {
    this.#now = startMs;
    this.#wallStart = wallStart;
  }

  now(): number {
    return this.#now;
  }

  wallClock(): Date {
    return new Date(this.#wallStart + this.#now);
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.#nextId++;
    this.#timers.push({ id, at: this.#now + Math.max(0, ms), seq: this.#seq++, fn });
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    this.#timers = this.#timers.filter((t) => t.id !== handle.id);
  }

  /** Number of timers still scheduled. */
  get pending(): number {
    return this.#timers.length;
  }

  /** Move time forward, firing due timers in time order (ties: scheduling order). Timers created while firing also run if due. */
  advance(ms: number): void {
    const target = this.#now + ms;
    for (;;) {
      const due = this.#timers
        .filter((t) => t.at <= target)
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      this.#timers = this.#timers.filter((t) => t !== due);
      this.#now = due.at;
      due.fn();
    }
    this.#now = target;
  }
}

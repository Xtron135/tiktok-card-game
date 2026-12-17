/**
 * [4] Pending Action Queue (proposal §13). Holds mapped actions until their trigger fires.
 * Policies (fifo / priority / grouped), merging of compatible actions, capacity + overflow, expiry with fallback,
 * pause/resume, cancel, priority changes. It does not touch the engine: the EngineBridge executes actions.
 */
import { ACTION_TERMINAL, mergeEffects, renderLabel, type ActionInstance, type ActionStatus } from './action.ts';
import type { PipelineJournal } from './journal.ts';
import type { QueueSettings, Timing } from './rules.ts';
import type { TriggerPoint } from '@tcg/mode-roguelike';

export type QueueEvent =
  | { type: 'added'; action: ActionInstance }
  | { type: 'merged'; into: ActionInstance; from: string }
  | { type: 'status'; action: ActionInstance }
  | { type: 'warning'; code: 'actionQueueOverflow'; message: string };

/** Which engine trigger point executes an action with this timing (null = immediate, next safe window). */
export function triggerFor(t: Timing): TriggerPoint | null {
  if (typeof t === 'object') return t.trigger;
  switch (t) {
    case 'immediate': return null;
    case 'nextPlayerTurn':
    case 'startOfNextTurn': return 'combat.playerTurnStart';
    case 'nextMonsterTurn': return 'combat.monsterTurnStart';
    case 'nextPlayerAttack': return 'combat.beforePlayerAttack';
    case 'nextMonsterAttack': return 'combat.beforeMonsterAttack';
    case 'endOfTurn': return 'combat.playerTurnEnd';
    case 'nextRoom': return 'run.roomEnter';
    case 'nextEncounter': return 'combat.start';
  }
}

export class PendingActionQueue {
  settings: QueueSettings['actionQueue'];
  readonly #journal: PipelineJournal;
  #queue: ActionInstance[] = [];
  #done: ActionInstance[] = [];
  #paused = false;
  #pausedAt = 0;
  #seq = 0;
  /** Last executed action (Panel D). */
  current: ActionInstance | null = null;
  listener: (e: QueueEvent) => void = () => {};

  constructor(journal: PipelineJournal, settings: QueueSettings['actionQueue']) {
    this.#journal = journal;
    this.settings = settings;
  }

  newId(): string { return `act-${++this.#seq}`; }

  get paused(): boolean { return this.#paused; }
  pause(now: number): void { if (!this.#paused) { this.#paused = true; this.#pausedAt = now; } }
  /** Resume; expiry deadlines are shifted by the paused time so a BRB pause doesn't expire anything. */
  resume(now: number): void {
    if (!this.#paused) return;
    const d = now - this.#pausedAt;
    for (const a of this.#queue) if (a.expiresAt !== null) a.expiresAt += d;
    this.#paused = false;
  }

  /** Queued (non-terminal) actions in execution order. */
  list(): ActionInstance[] { return this.#ordered(this.#queue); }
  completed(): readonly ActionInstance[] { return this.#done; }
  get(id: string): ActionInstance | undefined { return this.#queue.find((a) => a.id === id) ?? this.#done.find((a) => a.id === id); }
  get length(): number { return this.#queue.length; }

  /** Waiting = pending + waitingForTrigger (what Super Attack counts). */
  waiting(): ActionInstance[] { return this.list().filter((a) => a.status === 'pending' || a.status === 'waitingForTrigger'); }

  add(a: ActionInstance): ActionInstance | null {
    if (a.mergeKey) {
      const target = this.#queue.find((x) => x.mergeKey === a.mergeKey && (x.status === 'pending' || x.status === 'waitingForTrigger'));
      if (target) { this.#merge(target, a); return target; }
    }
    if (this.#queue.length >= this.settings.capacity) {
      const s = this.settings.overflow;
      if (s === 'rejectNew') {
        this.#warn(`Action queue full (${this.settings.capacity}): new action rejected.`);
        a.status = 'failed'; a.failureReason = 'queueFull';
        this.#finish(a);
        return null;
      }
      if (s === 'mergeAggressively') {
        const shape = (x: ActionInstance) => `${x.side}|${JSON.stringify(x.timing)}|${JSON.stringify(x.effects.map((e) => e.op))}`;
        const target = this.#queue.find((x) => (x.status === 'pending' || x.status === 'waitingForTrigger') && shape(x) === shape(a) && x.effects.length === a.effects.length);
        if (target) { this.#warn(`Action queue full (${this.settings.capacity}): merging similar actions.`); this.#merge(target, a); return target; }
      }
      // dropLowestPriority (also the fallback of mergeAggressively)
      const ordered = this.#ordered(this.#queue.filter((x) => x.status !== 'executing'));
      const victim = ordered.at(-1);
      if (!victim || victim.priority > a.priority) {
        this.#warn(`Action queue full (${this.settings.capacity}): new action dropped (lowest priority).`);
        a.status = 'cancelled'; a.failureReason = 'queueFull';
        this.#finish(a);
        return null;
      }
      this.#warn(`Action queue full (${this.settings.capacity}): dropped lowest-priority action.`);
      this.setStatus(victim, 'cancelled', 'queueFullDropped');
    }
    this.#queue.push(a);
    this.#journal.append({ k: 'action', id: a.id, status: a.status });
    this.listener({ type: 'added', action: a });
    return a;
  }

  setStatus(a: ActionInstance, status: ActionStatus, reason?: string): void {
    a.status = status;
    if (reason) a.failureReason = reason;
    this.#journal.append({ k: 'action', id: a.id, status, ...(reason ? { reason } : {}) });
    if (ACTION_TERMINAL.includes(status)) {
      this.#queue = this.#queue.filter((x) => x !== a);
      this.#finish(a);
    }
    this.listener({ type: 'status', action: a });
  }

  cancel(id: string, reason = 'cancelledByHost'): boolean {
    const a = this.#queue.find((x) => x.id === id);
    if (!a || a.status === 'executing') return false;
    this.setStatus(a, 'cancelled', reason);
    return true;
  }

  /** Cancel actions created from these gift events that have not executed yet (retroactive combos). */
  cancelByEvents(eventIds: Set<string>, reason: string, exceptRuleId?: string): string[] {
    const out: string[] = [];
    for (const a of [...this.#queue]) {
      if (a.ruleId === exceptRuleId || a.status === 'executing') continue;
      if (a.eventIds.some((e) => eventIds.has(e))) { this.setStatus(a, 'cancelled', reason); out.push(a.id); }
    }
    return out;
  }

  clear(filter: (a: ActionInstance) => boolean = () => true, reason = 'clearedByHost'): number {
    let n = 0;
    for (const a of [...this.#queue]) if (a.status !== 'executing' && filter(a)) { this.setStatus(a, 'cancelled', reason); n++; }
    return n;
  }

  /** Skip = cancel the action that would run next. */
  skipNext(): ActionInstance | null {
    const next = this.list().find((a) => a.status === 'pending' || a.status === 'waitingForTrigger');
    if (next) this.setStatus(next, 'cancelled', 'skippedByHost');
    return next ?? null;
  }

  setPriority(id: string, priority: number): boolean {
    const a = this.#queue.find((x) => x.id === id);
    if (!a) return false;
    a.priority = priority;
    this.listener({ type: 'status', action: a });
    return true;
  }

  /** Next immediate action ready to run (respects policy order). */
  nextImmediate(): ActionInstance | undefined {
    if (this.#paused) return undefined;
    return this.list().find((a) => a.status === 'pending');
  }

  /** Waiting actions grouped by the trigger point that will execute them. */
  byTrigger(): Map<TriggerPoint, ActionInstance[]> {
    const m = new Map<TriggerPoint, ActionInstance[]>();
    if (this.#paused) return m;
    for (const a of this.list()) {
      if (a.status !== 'waitingForTrigger') continue;
      const t = triggerFor(a.timing);
      if (!t) continue;
      const l = m.get(t) ?? [];
      l.push(a);
      m.set(t, l);
    }
    return m;
  }

  /** Expire actions past their deadline (proposal §14.5). */
  tick(now: number): void {
    if (this.#paused) return;
    for (const a of [...this.#queue]) {
      if (a.status !== 'waitingForTrigger' || a.expiresAt === null || a.expiresAt > now) continue;
      switch (a.onExpire) {
        case 'cancel': this.setStatus(a, 'expired', 'triggerTimeout'); break;
        case 'convertToImmediate':
          a.timing = 'immediate'; a.expiresAt = null; a.notes.push('trigger timed out → runs now');
          this.setStatus(a, 'pending');
          break;
        case 'refundAsGold':
          a.effects = [{ op: 'gainGold', amount: Math.max(1, a.totalCoins) }];
          a.timing = 'immediate'; a.expiresAt = null; a.notes.push('trigger timed out → refunded as gold');
          a.label = renderLabel(undefined, a);
          this.setStatus(a, 'pending');
          break;
      }
    }
  }

  nextDeadline(): number | null {
    if (this.#paused) return null;
    let t: number | null = null;
    for (const a of this.#queue) if (a.status === 'waitingForTrigger' && a.expiresAt !== null && (t === null || a.expiresAt < t)) t = a.expiresAt;
    return t;
  }

  toJSON(): { seq: number; queue: ActionInstance[]; paused: boolean } {
    return { seq: this.#seq, queue: structuredClone(this.#queue), paused: this.#paused };
  }

  /** Restore after a crash. Actions that were executing inside a journaled burst are completed, others re-queued. */
  restore(snap: { seq: number; queue: ActionInstance[]; paused: boolean }, firedActionIds: Set<string> = new Set()): void {
    this.#seq = snap.seq;
    this.#paused = snap.paused;
    this.#queue = [];
    for (const a of structuredClone(snap.queue)) {
      if (a.status === 'executing') {
        if (firedActionIds.has(a.id)) { a.status = 'completed'; a.notes.push('completed before crash (journal)'); this.#finish(a); continue; }
        a.status = triggerFor(a.timing) ? 'waitingForTrigger' : 'pending';
        delete a.burstId;
      }
      this.#queue.push(a);
    }
  }

  // ---------- internals ----------

  #merge(target: ActionInstance, a: ActionInstance): void {
    target.effects = mergeEffects(target.effects, a.effects);
    target.totalCoins += a.totalCoins;
    target.totalQty += a.totalQty;
    target.eventIds = [...new Set([...target.eventIds, ...a.eventIds])];
    const byUser = new Map(target.contributors.map((c) => [c.userId, { ...c }]));
    for (const c of a.contributors) {
      const x = byUser.get(c.userId);
      if (x) { x.coins += c.coins; x.qty += c.qty; } else byUser.set(c.userId, { ...c });
    }
    target.contributors = [...byUser.values()].sort((x, y) => y.coins - x.coins);
    target.mergedFrom = [...(target.mergedFrom ?? []), a.id];
    target.priority = Math.max(target.priority, a.priority);
    target.label = renderLabel(undefined, target);
    this.#journal.append({ k: 'action', id: a.id, status: 'merged', reason: target.id });
    this.listener({ type: 'merged', into: target, from: a.id });
  }

  #finish(a: ActionInstance): void {
    this.#done.push(a);
    while (this.#done.length > this.settings.keepCompleted) this.#done.shift();
  }

  #warn(message: string): void { this.listener({ type: 'warning', code: 'actionQueueOverflow', message }); }

  #ordered(list: ActionInstance[]): ActionInstance[] {
    const byTime = (a: ActionInstance, b: ActionInstance) => a.createdAt - b.createdAt || Number(a.id.slice(4)) - Number(b.id.slice(4));
    const arr = [...list];
    switch (this.settings.policy) {
      case 'fifo': return arr.sort(byTime);
      case 'priority': return arr.sort((a, b) => b.priority - a.priority || byTime(a, b));
      default: {
        const keyOf = (a: ActionInstance) =>
          this.settings.policy === 'groupByViewer' ? (a.contributors.length === 1 ? a.contributors[0]!.userId : '*community')
            : this.settings.policy === 'groupByActionType' ? (a.effects[0]?.op ?? '')
              : String((a.effects[0] as { target?: string } | undefined)?.target ?? '');
        const firstSeen = new Map<string, number>();
        for (const a of [...arr].sort(byTime)) if (!firstSeen.has(keyOf(a))) firstSeen.set(keyOf(a), firstSeen.size);
        return arr.sort((a, b) => (firstSeen.get(keyOf(a))! - firstSeen.get(keyOf(b))!) || byTime(a, b));
      }
    }
  }
}

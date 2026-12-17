/**
 * [1] Gift Event Queue (proposal §12). Holds normalized gifts before aggregation.
 * Pausing stops processing, never receiving: events keep arriving and are buffered. When the buffer is full
 * the overflow policy applies and a warning is raised (required test 9). Default `spillToJournal` never drops.
 */
import type { GiftEvent } from '@tcg/schema';
import type { GiftStatus, PipelineJournal } from './journal.ts';

export type GiftQueueEntry = { event: GiftEvent; status: GiftStatus; reason?: string | undefined };
export type OverflowPolicy = 'spillToJournal' | 'dropOldest' | 'rejectNew';

export type GiftQueueListener = {
  status?(entry: GiftQueueEntry): void;
  warning?(code: 'giftQueueOverflow', message: string): void;
};

export class GiftEventQueue {
  readonly #journal: PipelineJournal;
  readonly #pending: GiftEvent[] = [];
  readonly #spilled: string[] = [];
  readonly #recent: GiftQueueEntry[] = [];
  readonly #index = new Map<string, GiftQueueEntry>();
  #paused = false;
  #overflowing = false;
  capacity: number;
  overflow: OverflowPolicy;
  readonly recentSize: number;
  listener: GiftQueueListener = {};
  stats = { received: 0, spilled: 0, dropped: 0, rejected: 0 };

  constructor(journal: PipelineJournal, opts: { capacity: number; overflow: OverflowPolicy; recentSize?: number }) {
    this.#journal = journal;
    this.capacity = opts.capacity;
    this.overflow = opts.overflow;
    this.recentSize = opts.recentSize ?? 200;
  }

  get paused(): boolean { return this.#paused; }
  pause(): void { this.#paused = true; }
  resume(): void { this.#paused = false; }
  /** Events waiting to be processed (in RAM + spilled). */
  get backlog(): number { return this.#pending.length + this.#spilled.length; }
  get spilledCount(): number { return this.#spilled.length; }

  push(event: GiftEvent): GiftQueueEntry {
    this.stats.received++;
    this.#journal.append({ k: 'gift', event });
    const entry = this.#track(event);
    if (this.#pending.length < this.capacity && this.#spilled.length === 0) {
      this.#pending.push(event);
      this.#overflowing = false;
      return entry;
    }
    // overflow
    const warn = (msg: string) => {
      if (!this.#overflowing) this.listener.warning?.('giftQueueOverflow', msg);
      this.#overflowing = true;
    };
    switch (this.overflow) {
      case 'spillToJournal':
        this.#spilled.push(event.eventId);
        this.stats.spilled++;
        warn(`Gift queue full (${this.capacity}). New gifts are kept in the journal and will be processed in order.`);
        break;
      case 'dropOldest': {
        const dropped = this.#pending.shift();
        if (dropped) { this.stats.dropped++; this.setStatus(dropped.eventId, 'ignored', 'droppedOverflow'); }
        this.#pending.push(event);
        warn(`Gift queue full (${this.capacity}). Oldest unprocessed gifts are being dropped.`);
        break;
      }
      case 'rejectNew':
        this.stats.rejected++;
        this.setStatus(event.eventId, 'failed', 'queueFull');
        warn(`Gift queue full (${this.capacity}). New gifts are being rejected.`);
        break;
    }
    return entry;
  }

  /** Take the next event to process, or undefined when paused/empty. Refills RAM from spilled ids. */
  next(): GiftEvent | undefined {
    if (this.#paused) return undefined;
    const ev = this.#pending.shift();
    while (this.#pending.length < this.capacity && this.#spilled.length) {
      const id = this.#spilled.shift() as string;
      const g = this.#journal.loadGift(id);
      this.#journal.forgetGift?.(id);
      if (g) this.#pending.push(g);
    }
    return ev;
  }

  setStatus(eventId: string, status: GiftStatus, reason?: string): void {
    const e = this.#index.get(eventId);
    this.#journal.append({ k: 'giftStatus', eventId, status, ...(reason ? { reason } : {}) });
    if (!e) return;
    e.status = status;
    e.reason = reason;
    this.listener.status?.(e);
  }

  get(eventId: string): GiftQueueEntry | undefined { return this.#index.get(eventId); }
  /** Newest last; for Panel A. */
  recent(): readonly GiftQueueEntry[] { return this.#recent; }

  #track(event: GiftEvent): GiftQueueEntry {
    const entry: GiftQueueEntry = { event, status: 'received' };
    this.#recent.push(entry);
    this.#index.set(event.eventId, entry);
    while (this.#recent.length > this.recentSize) {
      const old = this.#recent.shift() as GiftQueueEntry;
      if (old.status === 'processed' || old.status === 'ignored' || old.status === 'failed') this.#index.delete(old.event.eventId);
      else this.#recent.push(old); // keep in-flight entries visible
      if (this.#recent.every((x) => x.status !== 'processed' && x.status !== 'ignored' && x.status !== 'failed')) break;
    }
    this.listener.status?.(entry);
    return entry;
  }
}

/**
 * Append-only journal of the pipeline (proposal §12): every gift, gift status change, action status change
 * and Super Attack burst. Used for crash recovery (dedupe ids, unfinished gifts, no double bursts) and audits.
 * MemoryJournal for tests/preview; the JSONL file journal lives in node.ts.
 */
import type { GiftEvent } from '@tcg/schema';

export const GIFT_TERMINAL = ['processed', 'ignored', 'failed'] as const;
export type GiftStatus = 'received' | 'waitingForAggregation' | 'aggregating' | 'readyForMapping' | 'processed' | 'ignored' | 'failed';

export type JournalRecord =
  | { k: 'gift'; event: GiftEvent }
  | { k: 'giftStatus'; eventId: string; status: GiftStatus; reason?: string | undefined }
  | { k: 'action'; id: string; status: string; reason?: string | undefined }
  | { k: 'superAttack'; phase: 'fired' | 'done'; id: string; actionIds: string[] };

export interface PipelineJournal {
  append(rec: JournalRecord): void;
  /** Return a journaled gift (used to reload events spilled out of RAM). */
  loadGift(eventId: string): GiftEvent | undefined;
  /** Drop a spilled gift from the lookup once it is back in RAM. */
  forgetGift?(eventId: string): void;
}

export class MemoryJournal implements PipelineJournal {
  readonly records: JournalRecord[] = [];
  readonly #gifts = new Map<string, GiftEvent>();
  append(rec: JournalRecord): void {
    this.records.push(rec);
    if (rec.k === 'gift') this.#gifts.set(rec.event.eventId, rec.event);
  }
  loadGift(eventId: string): GiftEvent | undefined { return this.#gifts.get(eventId); }
}

export type RecoveredState = {
  lastSeq: number;
  seenIds: string[];
  /** Gifts that were received but never reached a terminal status: re-run them through the pipeline. */
  unfinished: GiftEvent[];
  /** Super Attack bursts that fired: their actions must not run again. */
  firedBursts: Set<string>;
  firedActionIds: Set<string>;
  actionStatus: Map<string, string>;
};

/** Rebuild what matters after a crash from journal records (in order). */
export function recover(records: Iterable<JournalRecord>): RecoveredState {
  const gifts = new Map<string, GiftEvent>();
  const status = new Map<string, GiftStatus>();
  const firedBursts = new Set<string>();
  const firedActionIds = new Set<string>();
  const actionStatus = new Map<string, string>();
  let lastSeq = 0;
  for (const r of records) {
    if (r.k === 'gift') { gifts.set(r.event.eventId, r.event); status.set(r.event.eventId, 'received'); lastSeq = Math.max(lastSeq, r.event.seq); }
    else if (r.k === 'giftStatus') status.set(r.eventId, r.status);
    else if (r.k === 'action') actionStatus.set(r.id, r.status);
    else if (r.k === 'superAttack' && r.phase === 'fired') { firedBursts.add(r.id); r.actionIds.forEach((id) => firedActionIds.add(id)); }
  }
  const unfinished = [...gifts.values()]
    .filter((g) => !(GIFT_TERMINAL as readonly string[]).includes(status.get(g.eventId) ?? 'received'))
    .sort((a, b) => a.seq - b.seq);
  return { lastSeq, seenIds: [...gifts.keys()], unfinished, firedBursts, firedActionIds, actionStatus };
}

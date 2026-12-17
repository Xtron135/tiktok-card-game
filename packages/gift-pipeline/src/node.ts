/** Node-only: JSONL file journal for the gift pipeline (userdata/sessions/<id>/pipeline.jsonl). */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { GiftEvent } from '@tcg/schema';
import type { Clock, TimerHandle } from '@tcg/shared';
import type { JournalRecord, PipelineJournal } from './journal.ts';

/**
 * Append-only JSONL journal. Writes are batched and flushed every `flushMs` (default 250 ms) and on `flush()`.
 * Gifts are kept in a lookup until processed so spilled gifts can be reloaded (spillToJournal).
 */
export class JsonlJournal implements PipelineJournal {
  readonly file: string;
  readonly #clock: Clock;
  readonly #flushMs: number;
  #buf: string[] = [];
  #timer: TimerHandle | null = null;
  readonly #gifts = new Map<string, GiftEvent>();

  constructor(file: string, clock: Clock, flushMs = 250) {
    this.file = file;
    this.#clock = clock;
    this.#flushMs = flushMs;
    mkdirSync(dirname(file), { recursive: true });
  }

  append(rec: JournalRecord): void {
    this.#buf.push(JSON.stringify(rec));
    if (rec.k === 'gift') this.#gifts.set(rec.event.eventId, rec.event);
    if (rec.k === 'giftStatus' && (rec.status === 'processed' || rec.status === 'ignored' || rec.status === 'failed')) this.#gifts.delete(rec.eventId);
    this.#timer ??= this.#clock.setTimeout(() => this.flush(), this.#flushMs);
  }

  loadGift(eventId: string): GiftEvent | undefined { return this.#gifts.get(eventId); }

  flush(): void {
    if (this.#timer) { this.#clock.clearTimeout(this.#timer); this.#timer = null; }
    if (!this.#buf.length) return;
    appendFileSync(this.file, this.#buf.join('\n') + '\n', 'utf8');
    this.#buf = [];
  }

  /** Read records back (skips a torn last line after a crash). */
  static read(file: string): JournalRecord[] {
    if (!existsSync(file)) return [];
    const out: JournalRecord[] = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line) as JournalRecord); } catch { /* torn write at crash: ignore */ }
    }
    return out;
  }
}

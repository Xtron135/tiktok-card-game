/**
 * TikTok gift simulator (master prompt §18): produces raw messages in the same shape as tiktok-live-connector
 * (msgId, user, gift, repeatCount, repeatEnd, groupId) and feeds them into the SAME pipeline entry point.
 * Supports custom gifts/values/users, quantities, streaks, bursts, simultaneous viewers, replays (reconnect).
 */
import type { Clock } from '@tcg/shared';

export type SimUser = { id: string; uniqueId?: string | undefined; nickname?: string | undefined };
export type SimGift = { id: string; name: string; coinValue: number; streakable?: boolean | undefined };

export type ScenarioStep =
  | { at: number; user: SimUser; gift: SimGift; qty?: number | undefined }
  | { at: number; user: SimUser; gift: SimGift; streak: number[]; gapMs?: number | undefined }
  | { at: number; replayLast: number };

export class GiftSimulator {
  readonly #sink: (raw: unknown) => unknown;
  readonly #clock: Clock;
  #msg = 0;
  #group = 0;
  readonly sent: Record<string, unknown>[] = [];

  constructor(sink: (raw: unknown) => unknown, clock: Clock) {
    this.#sink = sink;
    this.#clock = clock;
  }

  #raw(user: SimUser, gift: SimGift, repeatCount: number, repeatEnd: boolean, groupId: string): Record<string, unknown> {
    return {
      common: { msgId: `sim-${++this.#msg}`, createTime: String(Math.round(this.#clock.now())) },
      user: { userId: user.id, uniqueId: user.uniqueId ?? user.id, nickname: user.nickname ?? user.uniqueId ?? user.id },
      giftId: gift.id,
      repeatCount,
      repeatEnd: repeatEnd ? 1 : 0,
      groupId,
      gift: { id: gift.id, name: gift.name, diamondCount: gift.coinValue, type: gift.streakable ? 1 : 0 },
    };
  }

  #send(raw: Record<string, unknown>): unknown {
    this.sent.push(raw);
    return this.#sink(raw);
  }

  /** One non-streak gift event of `qty` (repeatCount = qty). */
  gift(user: SimUser, gift: SimGift, qty = 1): unknown {
    if (gift.streakable) return this.streakNow(user, gift, [qty]);
    return this.#send(this.#raw(user, gift, qty, true, '0'));
  }

  /** Streak sent all at once: cumulative counts, e.g. [1, 3, 5] → deltas 1, 2, 2; the last one ends the streak. */
  streakNow(user: SimUser, gift: SimGift, counts: number[]): unknown[] {
    const g = String(++this.#group);
    return counts.map((c, i) => this.#send(this.#raw(user, { ...gift, streakable: true }, c, i === counts.length - 1, g)));
  }

  /** Streak spread over time with the clock (each count `gapMs` apart). */
  streak(user: SimUser, gift: SimGift, counts: number[], gapMs = 300): void {
    const g = String(++this.#group);
    counts.forEach((c, i) => {
      this.#clock.setTimeout(() => this.#send(this.#raw(user, { ...gift, streakable: true }, c, i === counts.length - 1, g)), i * gapMs);
    });
  }

  /** Re-deliver the last n raw messages unchanged (what a connector can do after reconnecting). */
  replayLast(n: number): unknown[] {
    return this.sent.slice(-n).map((raw) => this.#sink(raw));
  }

  /** Schedule a scenario on the clock (times relative to now). Advance the clock to play it. */
  schedule(steps: ScenarioStep[]): void {
    for (const s of steps) {
      this.#clock.setTimeout(() => {
        if ('replayLast' in s) this.replayLast(s.replayLast);
        else if ('streak' in s) this.streak(s.user, s.gift, s.streak, s.gapMs ?? 300);
        else this.gift(s.user, s.gift, s.qty ?? 1);
      }, s.at);
    }
  }
}

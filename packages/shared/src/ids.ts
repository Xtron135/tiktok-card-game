import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32 (no I, L, O, U)

/**
 * Sortable unique ids (ULID-style: 48-bit time + 80-bit randomness, 26 chars).
 * Monotonic within the same millisecond, so ids created in a burst of gifts keep their order.
 */
export function createIdGenerator(nowMs: () => number = Date.now): (prefix?: string) => string {
  let lastTime = -1;
  let lastRandom: number[] = [];

  return (prefix?: string): string => {
    const time = Math.floor(nowMs());
    if (time === lastTime) {
      lastRandom = increment(lastRandom);
    } else {
      lastTime = time;
      lastRandom = [...randomBytes(16)].map((b) => b % 32);
    }
    const id = encodeTime(time) + lastRandom.map((d) => ALPHABET[d]).join('');
    return prefix ? `${prefix}_${id}` : id;
  };
}

function encodeTime(time: number): string {
  let out = '';
  let t = time;
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

function increment(digits: number[]): number[] {
  const next = [...digits];
  for (let i = next.length - 1; i >= 0; i--) {
    const d = next[i] ?? 0;
    if (d < 31) {
      next[i] = d + 1;
      return next;
    }
    next[i] = 0;
  }
  return next; // overflow after 32^16 ids in one ms: practically impossible
}

/** Process-wide default generator. */
export const newId = createIdGenerator();

import { describe, it, expect } from 'vitest';
import { createIdGenerator } from '../src/index.ts';

describe('createIdGenerator', () => {
  it('creates 26-char sortable ids, monotonic within the same millisecond', () => {
    const gen = createIdGenerator(() => 1_700_000_000_000);
    const ids = Array.from({ length: 1000 }, () => gen());
    expect(ids.every((id) => id.length === 26)).toBe(true);
    expect(new Set(ids).size).toBe(1000);
    expect([...ids].sort()).toEqual(ids);
  });

  it('sorts by time across milliseconds and supports prefixes', () => {
    let t = 1000;
    const gen = createIdGenerator(() => t);
    const a = gen('gift');
    t = 2000;
    const b = gen('gift');
    expect(a.startsWith('gift_')).toBe(true);
    expect(a < b).toBe(true);
  });
});

import { describe, it, expect } from 'vitest';
import { FakeClock } from '../src/index.ts';

describe('FakeClock', () => {
  it('fires timers in time order only when advanced', () => {
    const c = new FakeClock();
    const fired: string[] = [];
    c.setTimeout(() => fired.push('b'), 200);
    c.setTimeout(() => fired.push('a'), 100);
    c.advance(99);
    expect(fired).toEqual([]);
    c.advance(1);
    expect(fired).toEqual(['a']);
    c.advance(1000);
    expect(fired).toEqual(['a', 'b']);
    expect(c.now()).toBe(1100);
  });

  it('runs timers scheduled from inside a timer when they are due', () => {
    const c = new FakeClock();
    const fired: number[] = [];
    c.setTimeout(() => {
      fired.push(c.now());
      c.setTimeout(() => fired.push(c.now()), 50);
    }, 100);
    c.advance(200);
    expect(fired).toEqual([100, 150]);
  });

  it('cancels timers', () => {
    const c = new FakeClock();
    let n = 0;
    const h = c.setTimeout(() => n++, 10);
    c.clearTimeout(h);
    c.advance(100);
    expect(n).toBe(0);
    expect(c.pending).toBe(0);
  });
});

import { describe, it, expect } from 'vitest';
import { createLogger, RingSink, FakeClock } from '../src/index.ts';

describe('logger', () => {
  it('filters by level, scopes children and keeps a bounded ring', () => {
    const ring = new RingSink(3);
    const log = createLogger('runtime', { level: 'info', sinks: [ring], clock: new FakeClock() });
    log.debug('hidden');
    log.info('a');
    log.child('tiktok').warn('b', { code: 1 });
    log.error('c', new Error('boom'));
    log.info('d');
    const e = ring.entries();
    expect(e.map((x) => x.msg)).toEqual(['b', 'c', 'd']);
    expect(e[0]?.scope).toBe('runtime.tiktok');
    expect((e[1]?.data as { message: string }).message).toBe('boom');
  });

  it('a throwing sink never breaks logging', () => {
    const ring = new RingSink();
    const bad = { write: () => { throw new Error('disk full'); } };
    const log = createLogger('x', { sinks: [bad, ring] });
    expect(() => log.info('still works')).not.toThrow();
    expect(ring.entries()).toHaveLength(1);
  });
});

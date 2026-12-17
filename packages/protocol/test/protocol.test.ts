import { describe, it, expect } from 'vitest';
import { parseClientMessage, parseServerMessage, SeqTracker, SeqCounter, PROTOCOL_VERSION, isTopic } from '../src/index.ts';

describe('envelope parsing', () => {
  it('accepts valid client messages and rejects junk without throwing', () => {
    expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, t: 'subscribe', topics: ['queues.actions'] }))?.t).toBe('subscribe');
    expect(parseClientMessage(JSON.stringify({ v: PROTOCOL_VERSION, t: 'subscribe', topics: ['not.a.topic'] }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ v: 99, t: 'subscribe', topics: ['game.state'] }))).toBeNull();
    expect(parseClientMessage('{not json')).toBeNull();
  });

  it('parses server deltas', () => {
    const m = parseServerMessage(JSON.stringify({ v: 1, t: 'delta', topic: 'leaderboard.session', seq: 3, ts: 1, data: { x: 1 } }));
    expect(m?.t).toBe('delta');
  });

  it('knows its topics', () => {
    expect(isTopic('queues.superAttack')).toBe(true);
    expect(isTopic('nope')).toBe(false);
  });
});

describe('SeqTracker / SeqCounter', () => {
  it('applies in-order deltas, ignores stale ones and detects gaps', () => {
    const t = new SeqTracker();
    expect(t.delta('game.state', 1)).toBe('gap'); // no snapshot yet
    t.snapshot('game.state', 5);
    expect(t.delta('game.state', 4)).toBe('stale');
    expect(t.delta('game.state', 6)).toBe('apply');
    expect(t.delta('game.state', 8)).toBe('gap');
    expect(t.delta('game.state', 7)).toBe('apply');
  });

  it('server counter increments per topic', () => {
    const c = new SeqCounter();
    expect(c.next('game.state')).toBe(1);
    expect(c.next('game.state')).toBe(2);
    expect(c.next('game.log')).toBe(1);
    expect(c.current('game.state')).toBe(2);
  });
});

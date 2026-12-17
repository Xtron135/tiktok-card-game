import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGiftNormalizer } from './normalize.mjs';

let msg = 1000;
const rose = (repeatCount, repeatEnd = 0, over = {}) => ({
  common: { msgId: String(msg++) },
  giftId: '5655', repeatCount, repeatEnd, groupId: 'g1',
  user: { userId: 'u1', displayId: 'viewer_a', nickname: 'Viewer A' },
  gift: { id: '5655', name: 'Rose', type: 1, diamondCount: 1 },
  ...over,
});

test('streak deltas: 1..5 then end gives exactly 5 roses, emitted live', () => {
  const n = createGiftNormalizer();
  const qty = [1, 2, 3, 4, 5].map((c) => n.push(rose(c)).event.quantity);
  assert.deepEqual(qty, [1, 1, 1, 1, 1]);
  assert.equal(n.push(rose(5, 1)).status, 'zeroDelta'); // end event repeats final count
  assert.equal(n.openStreaks, 0);
});

test('streak with skipped intermediate events still totals correctly', () => {
  const n = createGiftNormalizer();
  const total = [rose(2), rose(7), rose(10, 1)].map((e) => n.push(e).event?.quantity ?? 0).reduce((a, b) => a + b);
  assert.equal(total, 10);
});

test('duplicate msgId (e.g. after reconnect) is ignored', () => {
  const n = createGiftNormalizer();
  const e = rose(1);
  assert.equal(n.push(e).status, 'emit');
  assert.equal(n.push(e).status, 'duplicate');
});

test('missing msgId falls back to deterministic hash and still dedupes', () => {
  const n = createGiftNormalizer();
  const e = rose(3, 0, { common: undefined });
  assert.equal(n.push(e).status, 'emit');
  assert.equal(n.push({ ...e }).status, 'duplicate');
});

test('non-streak gift counts repeatCount once, coins = qty * value', () => {
  const n = createGiftNormalizer();
  const r = n.push({
    common: { msgId: 'x1' }, giftId: '7', repeatCount: 1, repeatEnd: 0, groupId: '',
    user: { userId: 'u2' }, gift: { id: '7', name: 'Perfume', type: 2, diamondCount: 20 },
  });
  assert.equal(r.event.quantity, 1);
  assert.equal(r.event.totalCoins, 20);
});

test('two viewers streaking the same gift do not interfere', () => {
  const n = createGiftNormalizer();
  const b = (c) => rose(c, 0, { user: { userId: 'u9' } });
  const sum = [rose(1), b(1), rose(2), b(2), b(3)].map((e) => n.push(e).event.quantity).reduce((x, y) => x + y);
  assert.equal(sum, 5); // A:2 + B:3
});

test('sweep removes streaks whose end never arrived', () => {
  let t = 0;
  const n = createGiftNormalizer({ now: () => t, streakTimeoutMs: 1000 });
  n.push(rose(1));
  t = 5000;
  assert.equal(n.sweep(), 1);
});

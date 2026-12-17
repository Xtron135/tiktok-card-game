import { describe, expect, it } from 'vitest';
import { Rng, seedRng, evaluateFormula, validateFormula, FormulaError } from '../src/index.ts';

describe('rng', () => {
  it('is deterministic for the same seed and resumable from saved state', () => {
    const a = new Rng(seedRng('abc'));
    const b = new Rng(seedRng('abc'));
    const seqA = Array.from({ length: 5 }, () => a.int(0, 1000));
    const seqB = Array.from({ length: 5 }, () => b.int(0, 1000));
    expect(seqA).toEqual(seqB);
    const saved = JSON.parse(JSON.stringify(a.state));
    const c = new Rng(saved);
    expect(c.int(0, 1000)).toBe(a.int(0, 1000));
  });
  it('differs across seeds and stays in range', () => {
    const a = new Rng(seedRng(1)), b = new Rng(seedRng(2));
    expect(a.next()).not.toBe(b.next());
    for (let i = 0; i < 1000; i++) { const v = a.int(3, 7); expect(v).toBeGreaterThanOrEqual(3); expect(v).toBeLessThanOrEqual(7); }
  });
  it('weighted never picks zero weight', () => {
    const r = new Rng(seedRng('w'));
    for (let i = 0; i < 500; i++) expect(r.weighted([{ item: 'a', weight: 0 }, { item: 'b', weight: 1 }])).toBe('b');
  });
});

describe('formula', () => {
  it('evaluates arithmetic, vars and functions', () => {
    expect(evaluateFormula('coins / 10 + 2', { coins: 50 })).toBe(7);
    expect(evaluateFormula('min(stacks * 2, 20)', { stacks: 15 })).toBe(20);
    expect(evaluateFormula('-(3 + 4) * 2')).toBe(-14);
    expect(evaluateFormula('clamp(x, 1, 3)', { x: 9 })).toBe(3);
    expect(evaluateFormula('unknownVar + 1')).toBe(1);
    expect(evaluateFormula('5 / 0')).toBe(0);
  });
  it('rejects code', () => {
    expect(() => validateFormula('process.exit()')).toThrow(FormulaError);
    expect(() => validateFormula('alert(1)')).toThrow(FormulaError);
    expect(() => validateFormula('1 +')).toThrow(FormulaError);
    expect(validateFormula('coins + qty').sort()).toEqual(['coins', 'qty']);
  });
});

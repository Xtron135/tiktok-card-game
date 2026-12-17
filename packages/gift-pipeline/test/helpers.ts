import { FakeClock } from '@tcg/shared';
import { join } from 'node:path';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { newRun, reduce, type Command, type Content, type RunState } from '@tcg/mode-roguelike';
import { GiftPipeline, GiftSimulator, MemoryJournal, RuleSetSchema, type PipelineEvent, type RuleSet } from '../src/index.ts';

export const ROSE = { id: '5655', name: 'Rose', coinValue: 1 };
export const HEART = { id: '5487', name: 'Finger Heart', coinValue: 5 };
export const PERFUME = { id: '5658', name: 'Perfume', coinValue: 20 };
export const A = { id: 'u1', uniqueId: 'liyaaisgoofy', nickname: 'Oreo' };
export const B = { id: 'u2', uniqueId: 'bob_handle', nickname: 'Bob' };

export const dmg = (amount: number | { formula: string }) => ({ op: 'damage', amount, target: 'frontEnemy' }) as const;

export function rules(partial: Record<string, unknown>): RuleSet {
  return RuleSetSchema.parse(partial);
}

export function setup(rs: Record<string, unknown>) {
  const clock = new FakeClock(0);
  const journal = new MemoryJournal();
  const p = new GiftPipeline({ clock, rules: rules(rs), journal, source: 'simulator' });
  const sim = new GiftSimulator((raw) => p.pushRaw(raw), clock);
  const events: PipelineEvent[] = [];
  p.on((e) => events.push(e));
  const aggregates = () => events.filter((e) => e.type === 'aggregate').map((e) => (e as Extract<PipelineEvent, { type: 'aggregate' }>).result);
  const warnings = () => events.filter((e) => e.type === 'warning');
  return { clock, journal, p, sim, events, aggregates, warnings };
}

let cached: Content | null = null;
export async function starter(): Promise<Content> {
  if (cached) return cached;
  const r = await loadContentFromDir(join(import.meta.dirname, '../../../examples/starter-project'));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  cached = r.value;
  return cached;
}

/** Start a run and walk into the first combat. */
export async function inCombat(seed = 'gift-test'): Promise<{ content: Content; state: RunState }> {
  const content = await starter();
  let state = newRun(content, { seed }).state;
  const r = reduce(content, state, { type: 'selectNode', nodeId: state.map.startIds[0]! } as Command);
  if (!r.ok) throw new Error(r.error);
  state = r.state;
  return { content, state };
}

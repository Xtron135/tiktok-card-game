/**
 * Balance simulation (proposal §5.4): play N seeded runs with the test bot, no gifts, and print
 * win rate, average floor reached and where runs die. Usage:
 *   node packages/mode-roguelike/cli/sim.ts [runs=200] [difficulty=normal] [projectDir=examples/starter-project] [character=all]
 */
import { resolve } from 'node:path';
import { botChoose, newRun, reduce, type Content, type RunState } from '../src/index.ts';
import { loadContentFromDir } from '../src/load-dir.ts';

export type SimResult = { seed: string; result: 'victory' | 'defeat' | 'stuck'; floor: number; act: number; diedTo: string | null; steps: number; deck: number };

export function simulate(content: Content, seed: string, difficultyId?: string, maxSteps = 20000, characterId?: string): SimResult {
  let s: RunState = newRun(content, { seed, difficultyId, characterId }).state;
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    if (s.phase === 'victory' || s.phase === 'defeat') break;
    const cmd = botChoose(content, s, `bot-${seed}`);
    if (!cmd) break;
    const r = reduce(content, s, cmd);
    if (!r.ok) throw new Error(`Bot command rejected at step ${steps} (${s.phase}, ${JSON.stringify(cmd)}): ${r.error}`);
    s = r.state;
  }
  const result = s.phase === 'victory' ? 'victory' : s.phase === 'defeat' ? 'defeat' : 'stuck';
  return { seed, result, floor: s.floor, act: s.act + 1, diedTo: result === 'defeat' ? (s.combat?.encounterId ?? s.event?.id ?? 'unknown') : null, steps, deck: s.player.deck.length };
}

async function main(): Promise<void> {
  const runs = Number(process.argv[2] ?? 200);
  const difficulty = process.argv[3] ?? 'normal';
  const dir = resolve(process.argv[4] ?? 'examples/starter-project');
  const loaded = await loadContentFromDir(dir);
  if (!loaded.ok) { for (const i of loaded.error) console.error(`  ${i.path}: ${i.message}`); process.exit(1); }
  const content = loaded.value;
  const which = process.argv[5] ?? 'all';
  const chars = which === 'all' ? [...content.characters.keys()] : [which];
  for (const ch of chars) report(content, runs, difficulty, ch);
}

function report(content: Content, runs: number, difficulty: string, characterId: string): void {
  const t0 = performance.now();
  const results: SimResult[] = [];
  for (let i = 0; i < runs; i++) results.push(simulate(content, `sim-${i}`, difficulty, 20000, characterId));
  const ms = performance.now() - t0;
  const wins = results.filter((r) => r.result === 'victory').length;
  const stuck = results.filter((r) => r.result === 'stuck').length;
  const deaths = new Map<string, number>();
  for (const r of results) if (r.diedTo) deaths.set(r.diedTo, (deaths.get(r.diedTo) ?? 0) + 1);
  const avg = (f: (r: SimResult) => number) => (results.reduce((a, r) => a + f(r), 0) / results.length).toFixed(1);
  console.log(`\n[${content.characters.get(characterId)?.name ?? characterId}] Simulated ${runs} runs on '${difficulty}' in ${(ms / 1000).toFixed(1)} s (bot player, no gifts)`);
  console.log(`  Win rate:      ${((wins / runs) * 100).toFixed(1)}%  (${wins}/${runs})${stuck ? `  stuck: ${stuck}` : ''}`);
  console.log(`  Avg floor:     ${avg((r) => r.floor)}   avg final deck: ${avg((r) => r.deck)} cards`);
  console.log('  Deaths by encounter:');
  for (const [k, v] of [...deaths].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`    ${k.padEnd(18)} ${v}`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('sim.ts')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

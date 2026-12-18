/**
 * Gift Lab: play the engine in the terminal while sending simulated TikTok gifts through the REAL pipeline
 * (normalizer → queue → aggregation → mapping → limiter → pending actions → engine). No TikTok account needed.
 *   node packages/gift-pipeline/cli/gift-lab.ts [--seed abc] [--difficulty normal|hard|nightmare] [--project examples/starter-project]
 * Commands: <number> = game option | g <viewer> <gift> [qty] | s <viewer> <gift> <count> (streak)
 *           t <n> = Super Attack threshold | pa = pause/resume actions | pg = pause/resume gifts | gifts | q
 */
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SystemClock } from '@tcg/shared';
import { cardDef, describeEffects, legalCommands, newRun, type Command, type Content, type RunState } from '@tcg/mode-roguelike';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { EngineBridge, GiftPipeline, GiftSimulator, parseRuleSet, type PipelineEvent } from '../src/index.ts';

const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };
const C = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m', bold: '\x1b[1m', reset: '\x1b[0m' };

const GIFTS: Record<string, { id: string; name: string; coinValue: number; streakable?: boolean }> = {
  rose: { id: 'g-rose', name: 'Rose', coinValue: 1, streakable: true },
  tiktok: { id: 'g-tiktok', name: 'TikTok', coinValue: 1, streakable: true },
  heart: { id: 'g-heart', name: 'Finger Heart', coinValue: 5, streakable: true },
  perfume: { id: 'g-perfume', name: 'Perfume', coinValue: 20 },
  doughnut: { id: 'g-doughnut', name: 'Doughnut', coinValue: 30 },
  lion: { id: 'g-lion', name: 'Lion', coinValue: 29999 },
};
const VIEWERS: Record<string, { id: string; uniqueId: string; nickname: string }> = {
  oreo: { id: '7001', uniqueId: 'liyaaisgoofy', nickname: 'Oreo' },
  bob: { id: '7002', uniqueId: 'bob_handle', nickname: 'Bob' },
  cici: { id: '7003', uniqueId: 'cici99', nickname: 'Cici' },
};

function giftFrom(token: string) {
  const g = GIFTS[token.toLowerCase()];
  if (g) return g;
  const m = /^custom:([^:]+):(\d+)$/i.exec(token);
  return m ? { id: `g-${m[1]!.toLowerCase()}`, name: m[1]!, coinValue: Number(m[2]) } : null;
}
function viewerFrom(token: string) {
  return VIEWERS[token.toLowerCase()] ?? { id: `v-${token}`, uniqueId: token, nickname: token };
}

function render(content: Content, s: RunState, p: GiftPipeline): void {
  const pl = s.player;
  console.log(`\n${C.cyan}=== Floor ${s.floor} | ${s.phase.toUpperCase()} ===${C.reset}  HP ${C.green}${pl.hp}/${pl.maxHp}${C.reset}  Gold ${pl.gold}${s.combat ? `  Energy ${pl.energy}  Block ${pl.block}` : ''}`);
  if (s.phase === 'combat' && s.combat) {
    for (const m of s.combat.monsters.filter((x) => x.alive)) {
      const it = content.monsters.get(m.id)?.intents.find((i) => i.id === m.intent);
      console.log(`  ${C.red}${content.monsters.get(m.id)?.name}${C.reset} HP ${m.hp}/${m.maxHp} Block ${m.block}  ${C.dim}${it ? describeEffects(content, it.effects, { monster: true }) : ''}${C.reset}`);
    }
    if (s.combat.nextPlayerAttack) console.log(`  ${C.magenta}Next attack: +${s.combat.nextPlayerAttack.add}${s.combat.nextPlayerAttack.execute ? ' EXECUTE' : ''}${C.reset}`);
    if (s.combat.skipMonsterTurns) console.log(`  ${C.yellow}Monsters skip next turn${C.reset}`);
  }
  const sa = p.superAttack.view();
  const q = p.actions.list();
  console.log(`${C.magenta}[Super Attack ${sa.count}/${sa.threshold}${sa.armed ? ' READY! next attack fires all' : ''}]${C.reset}${p.actions.paused ? ' (actions paused)' : ''}${p.gifts.paused ? ' (gifts paused)' : ''}`);
  for (const b of p.buckets()) console.log(`  ${C.dim}Aggregating: ${b.ruleName} — ${b.totalCoins} coins${b.progress ? ` (${b.progress.have}/${b.progress.need})` : ''}${b.closesAt !== null ? `, closes in ${Math.max(0, Math.ceil((b.closesAt - p.clock.now()) / 1000))}s` : ''}${C.reset}`);
  q.slice(0, 6).forEach((a, i) => console.log(`  ${C.yellow}${i + 1}. ${a.label}${C.reset} ${C.dim}[${typeof a.timing === 'string' ? a.timing : a.timing.trigger}] ${a.contributors.map((c) => c.nickname).join(', ')}${C.reset}`));
  if (q.length > 6) console.log(`  ${C.dim}… +${q.length - 6} more${C.reset}`);
}

function label(content: Content, s: RunState, c: Command): string {
  if (c.type === 'playCard') { const d = cardDef(content, s.combat!.hand.find((x) => x.uid === c.uid)!); return `Play ${d.name} [${d.cost}]${c.target !== undefined && d.target === 'singleEnemy' ? ` -> ${content.monsters.get(s.combat!.monsters.find((m) => m.uid === c.target)!.id)?.name}` : ''}`; }
  if (c.type === 'selectNode') return `Go to ${s.map.nodes[c.nodeId]?.room} room`;
  if (c.type === 'rewardCard') return `Take ${content.cards.get(s.reward!.cards[c.index]!)?.name}`;
  if (c.type === 'eventChoice') return content.events.get(s.event!.id)!.pages.find((pg) => pg.id === s.event!.page)!.choices[c.index]!.label;
  if (c.type === 'shopBuy') return `Buy ${s.shop!.items[c.index]!.id} (${s.shop!.items[c.index]!.price}g)`;
  if (c.type === 'rest') return c.action === 'heal' ? 'Rest (heal)' : 'Upgrade a card';
  return c.type;
}

async function main(): Promise<void> {
  const dir = resolve(arg('project', 'examples/starter-project'));
  const loaded = await loadContentFromDir(dir);
  if (!loaded.ok) { console.error(loaded.error); process.exit(1); }
  const content = loaded.value;
  const rs = parseRuleSet(JSON.parse(readFileSync(join(dir, 'live', 'gift_rules.json'), 'utf8')));
  if (!rs.ok) { for (const i of rs.issues) console.error(`  gift_rules.json ${i.path}: ${i.message}`); process.exit(1); }
  const clock = new SystemClock();
  const pipeline = new GiftPipeline({ clock, rules: rs.value, source: 'simulator' });
  const sim = new GiftSimulator((raw) => pipeline.pushRaw(raw), clock);
  const bridge = new EngineBridge({ content, state: newRun(content, { seed: arg('seed', String(Date.now() % 1e9)), difficultyId: arg('difficulty', 'normal') }).state, pipeline, clock });
  pipeline.on((e: PipelineEvent) => {
    if (e.type === 'gift' && e.entry.status === 'received') console.log(`${C.cyan}  + ${e.entry.event.user.nickname} sent ${e.entry.event.quantity}x ${e.entry.event.gift.name} (${e.entry.event.totalCoins} coins)${C.reset}`);
    if (e.type === 'queue' && e.event.type === 'added') console.log(`${C.yellow}  → Pending: ${e.event.action.label}${C.reset}`);
    if (e.type === 'queue' && e.event.type === 'status' && e.event.action.status === 'completed') console.log(`${C.green}  ✓ Executed: ${e.event.action.label}${C.reset}`);
    if (e.type === 'superAttack' && e.change === 'armed') console.log(`${C.magenta}${C.bold}  SUPER ATTACK READY!${C.reset}`);
    if (e.type === 'limited') console.log(`${C.dim}  (limited: ${e.reason})${C.reset}`);
    if (e.type === 'warning') console.log(`${C.red}  ! ${e.message}${C.reset}`);
  });
  const timer = setInterval(() => bridge.step(), 100);
  console.log('Gift Lab. Try: g oreo perfume | s bob rose 5 | g cici doughnut | t 3 | gifts | q');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines = rl[Symbol.asyncIterator]();
  for (;;) {
    const s = bridge.state;
    render(content, s, pipeline);
    if (s.phase === 'victory' || s.phase === 'defeat') { console.log(`${C.bold}RUN OVER: ${s.phase}${C.reset}`); break; }
    const cmds = legalCommands(content, s);
    cmds.forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}) ${label(content, s, c)}`));
    process.stdout.write('> ');
    const n = await lines.next();
    if (n.done) break;
    const [cmd, a1, a2, a3] = String(n.value).trim().split(/\s+/);
    if (!cmd) continue;
    if (cmd === 'q') break;
    if (cmd === 'gifts') { console.log(`  Gifts: ${Object.entries(GIFTS).map(([k, g]) => `${k}=${g.coinValue}`).join(', ')}, or custom:Name:coins. Viewers: ${Object.keys(VIEWERS).join(', ')} or any name.`); continue; }
    if (cmd === 't') { pipeline.setSuperAttackThreshold(Number(a1 ?? 10)); continue; }
    if (cmd === 'pa') { if (pipeline.actions.paused) pipeline.resumeActions(); else pipeline.pauseActions(); continue; }
    if (cmd === 'pg') { if (pipeline.gifts.paused) pipeline.resumeGifts(); else pipeline.pauseGifts(); continue; }
    if (cmd === 'g' || cmd === 's') {
      const g = giftFrom(a2 ?? '');
      if (!a1 || !g) { console.log('  usage: g <viewer> <gift> [qty]   (type "gifts" for the list)'); continue; }
      if (cmd === 'g') sim.gift(viewerFrom(a1), g, Math.max(1, Number(a3 ?? 1)));
      else sim.streak(viewerFrom(a1), g, Array.from({ length: Math.max(1, Number(a3 ?? 5)) }, (_, i) => i + 1), 150);
      await new Promise((r) => setTimeout(r, cmd === 's' ? 150 * Number(a3 ?? 5) + 100 : 50));
      continue;
    }
    const c = cmds[Number(cmd) - 1];
    if (!c) { console.log('  ?'); continue; }
    const r = bridge.hostCommand(c);
    if (!r.ok) console.log(`  ${C.red}${r.error}${C.reset}`);
    else if (r.burst) console.log(`${C.magenta}${C.bold}  *** SUPER ATTACK! ${r.burst.actionIds.length} actions + monsters skip their turn ***${C.reset}`);
  }
  clearInterval(timer);
  rl.close();
}

main().catch((e) => { console.error(e); process.exit(1); });

/**
 * Play the engine in the terminal (Phase 2 test tool, no graphics yet).
 *   node packages/mode-roguelike/cli/play.ts [--seed abc] [--difficulty normal|hard|nightmare] [--project examples/starter-project]
 * Type the number of an option. Extra keys: g = fake gift (tests external actions), m = show map, d = show deck, q = quit.
 * The command journal is saved to userdata/sessions/ so a run can be replayed exactly.
 */
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import {
  availableNodes, cardDef, describeEffects, legalCommands, newRun, reduce,
  type Command, type Content, type EngineEvent, type RunState,
} from '../src/index.ts';
import { loadContentFromDir } from '../src/load-dir.ts';

const arg = (name: string, fb: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb;
};

const C = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', bold: '\x1b[1m', reset: '\x1b[0m' };

function statusText(content: Content, st: Record<string, number>): string {
  const parts = Object.entries(st).map(([id, n]) => `${content.statuses.get(id)?.name ?? id} ${n}`);
  return parts.length ? ` ${C.yellow}[${parts.join(', ')}]${C.reset}` : '';
}

function monsterName(content: Content, s: RunState, uid: number | undefined): string {
  const m = s.combat?.monsters.find((x) => x.uid === uid);
  if (!m) return '?';
  const idx = s.combat!.monsters.filter((x) => x.alive).indexOf(m) + 1;
  return `${content.monsters.get(m.id)?.name ?? m.id} #${idx}`;
}

function label(content: Content, s: RunState, cmd: Command): string {
  switch (cmd.type) {
    case 'selectNode': {
      const n = s.map.nodes[cmd.nodeId];
      return `Go to ${n?.room ?? '?'} room (row ${n?.row}, col ${n?.col})`;
    }
    case 'playCard': {
      const inst = s.combat!.hand.find((x) => x.uid === cmd.uid)!;
      const def = cardDef(content, inst);
      const tgt = cmd.target !== undefined && def.target === 'singleEnemy' ? ` -> ${monsterName(content, s, cmd.target)}` : '';
      return `Play ${C.bold}${def.name}${C.reset} [${def.cost}]${tgt}: ${C.dim}${def.description ?? describeEffects(content, def.effects)}${C.reset}`;
    }
    case 'endTurn': return 'End turn';
    case 'usePotion': return `Use potion ${content.potions.get(s.player.potions[cmd.slot] ?? '')?.name}`;
    case 'choose': return `Choose: ${cmd.uids.map((u) => s.player.deck.find((d) => d.uid === u)?.id ?? s.combat?.hand.find((d) => d.uid === u)?.id ?? u).join(', ')}`;
    case 'rewardCard': {
      const id = s.reward!.cards[cmd.index]!;
      const def = content.cards.get(id)!;
      return `Take card ${C.bold}${def.name}${C.reset} (${def.rarity}, ${def.cost}): ${C.dim}${def.description ?? describeEffects(content, def.effects)}${C.reset}`;
    }
    case 'rewardPotion': return `Take potion ${content.potions.get(s.reward!.potion ?? '')?.name}`;
    case 'eventChoice': {
      const ev = content.events.get(s.event!.id)!;
      return ev.pages.find((p) => p.id === s.event!.page)!.choices[cmd.index]!.label;
    }
    case 'shopBuy': {
      const it = s.shop!.items[cmd.index]!;
      const nm = it.kind === 'card' ? content.cards.get(it.id)?.name : it.kind === 'relic' ? content.relics.get(it.id)?.name : content.potions.get(it.id)?.name;
      return `Buy ${it.kind} ${C.bold}${nm}${C.reset} for ${it.price} gold`;
    }
    case 'shopRemoveCard': return `Remove a card (${s.shop!.removePrice} gold)`;
    case 'rest': return cmd.action === 'heal' ? 'Rest (heal 30%)' : 'Train (upgrade a card)';
    case 'proceed': return 'Continue';
    default: return cmd.type;
  }
}

function render(content: Content, s: RunState): void {
  const p = s.player;
  console.log(`\n${C.cyan}=== Act ${s.act + 1} | Floor ${s.floor} | ${s.phase.toUpperCase()} ===${C.reset}`);
  console.log(`HP ${C.green}${p.hp}/${p.maxHp}${C.reset}  Gold ${p.gold}  Relics: ${p.relics.map((r) => content.relics.get(r)?.name).join(', ') || '-'}  Potions: ${p.potions.map((x) => (x ? content.potions.get(x)?.name : '-')).join(' | ')}`);
  const c = s.combat;
  if (s.phase === 'combat' && c) {
    console.log(`Turn ${c.turn}  Energy ${C.bold}${p.energy}/${p.maxEnergy}${C.reset}  Block ${p.block}${statusText(content, p.statuses)}  Draw ${c.draw.length} | Discard ${c.discard.length}${c.skipMonsterTurns ? `  ${C.yellow}Monsters skip next turn x${c.skipMonsterTurns}${C.reset}` : ''}`);
    for (const m of c.monsters.filter((x) => x.alive)) {
      const intent = content.monsters.get(m.id)?.intents.find((i) => i.id === m.intent);
      console.log(`  ${C.red}${monsterName(content, s, m.uid)}${C.reset} HP ${m.hp}/${m.maxHp} Block ${m.block}${statusText(content, m.statuses)}  ${C.dim}intent: ${intent ? `${intent.display} - ${describeEffects(content, intent.effects, { monster: true })}` : '-'}${C.reset}`);
    }
  }
  if (s.phase === 'event' && s.event) {
    const ev = content.events.get(s.event.id)!;
    console.log(`${C.bold}${ev.title}${C.reset}: ${ev.text} ${ev.pages.find((x) => x.id === s.event!.page)?.text ?? ''}`);
  }
  if (s.phase === 'treasure' && s.treasure) console.log(`Treasure: ${s.treasure.gold} gold${s.treasure.relic ? ` + ${content.relics.get(s.treasure.relic)?.name}` : ''}`);
  if (s.pendingChoice) console.log(`${C.yellow}Choose ${s.pendingChoice.count} card(s) to ${s.pendingChoice.kind}${C.reset}`);
}

function printEvents(content: Content, s: RunState, events: EngineEvent[]): void {
  for (const e of events) {
    if (e.type === 'damage' && e.hpLost + e.blocked > 0) console.log(`  ${C.dim}${e.target === 'player' ? 'You take' : `${monsterName(content, s, e.target as number)} takes`} ${e.hpLost} damage${e.blocked ? ` (${e.blocked} blocked)` : ''}${e.external ? ' [gift]' : ''}${C.reset}`);
    else if (e.type === 'monsterDied') console.log(`  ${C.green}${content.monsters.get(e.id)?.name} dies${C.reset}`);
    else if (e.type === 'monsterTurnSkipped') console.log(`  ${C.yellow}Monster turn SKIPPED${C.reset}`);
    else if (e.type === 'monsterPhase') console.log(`  ${C.red}Phase change: ${e.phase}${C.reset}`);
    else if (e.type === 'relicTriggered') console.log(`  ${C.dim}Relic: ${content.relics.get(e.id)?.name}${C.reset}`);
    else if (e.type === 'externalResult') console.log(`  ${C.cyan}Gift action ${e.actionId}: ${e.status}${e.reason ? ` (${e.reason})` : ''}${C.reset}`);
    else if (e.type === 'runEnded') console.log(`\n${C.bold}RUN OVER: ${e.result.toUpperCase()} on floor ${e.floor}${C.reset}`);
    else if (e.type === 'log') console.log(`  ${e.message}`);
  }
}

async function main(): Promise<void> {
  const dir = resolve(arg('project', 'examples/starter-project'));
  const seed = arg('seed', String(Date.now() % 1e9));
  const difficultyId = arg('difficulty', 'normal');
  const loaded = await loadContentFromDir(dir);
  if (!loaded.ok) { for (const i of loaded.error) console.error(`  ${i.path}: ${i.message}`); process.exit(1); }
  const content = loaded.value;
  let s = newRun(content, { seed, difficultyId }).state;
  const journal: Command[] = [];
  console.log(`New run: seed ${seed}, difficulty ${difficultyId}. Keys: number = choose, g = fake gift, m = map, d = deck, q = quit.`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines = rl[Symbol.asyncIterator]();
  let gifts = 0;
  for (;;) {
    render(content, s);
    if (s.phase === 'victory' || s.phase === 'defeat') break;
    const cmds = legalCommands(content, s);
    cmds.forEach((cmd, i) => console.log(`  ${String(i + 1).padStart(2)}) ${label(content, s, cmd)}`));
    process.stdout.write('> ');
    const next = await lines.next();
    if (next.done) break;
    const input = String(next.value).trim().toLowerCase();
    if (input === 'q') break;
    if (input === 'm') {
      const avail = new Set(availableNodes(s.map, s.mapPos));
      for (let r = s.map.rows - 1; r >= 0; r--) {
        const row = Object.values(s.map.nodes).filter((n) => n.row === r).sort((a, b) => a.col - b.col);
        console.log(`  ${String(r).padStart(2)}: ${row.map((n) => `${avail.has(n.id) ? '*' : s.visited.includes(n.id) ? 'x' : ' '}${n.room}@${n.col}`).join('  ')}`);
      }
      continue;
    }
    if (input === 'd') { console.log('  ' + s.player.deck.map((d) => cardDef(content, d).name).join(', ')); continue; }
    let cmd: Command | undefined;
    if (input === 'g') {
      gifts++;
      cmd = { type: 'external', actions: [{ id: `fake-gift-${gifts}`, effects: [{ op: 'damage', amount: 5, target: 'randomEnemy' }, { op: 'gainGold', amount: 3 }] }] };
    } else cmd = cmds[Number(input) - 1];
    if (!cmd) { console.log('  ?'); continue; }
    const r = reduce(content, s, cmd);
    if (!r.ok) { console.log(`  ${C.red}${r.error}${C.reset}`); continue; }
    journal.push(cmd);
    printEvents(content, r.state, r.events);
    s = r.state;
  }
  rl.close();
  const outDir = resolve('userdata/sessions');
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, `cli-${seed}-${Date.now()}.json`);
  await writeFile(file, JSON.stringify({ seed, difficultyId, project: dir, journal }, null, 1));
  console.log(`Journal saved: ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });

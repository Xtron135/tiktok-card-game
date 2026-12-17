/**
 * Test tool only (proposal §5.4): a simple greedy player used for balance simulations and smoke tests.
 * It is NOT an auto-pilot for streams (owner decision D1: the host plays).
 */
import { Rng, seedRng } from '@tcg/engine-core';
import type { Content } from './content.ts';
import type { EffectOp } from './content-schema.ts';
import type { Command } from './commands.ts';
import { cardDef } from './ctx.ts';
import { availableNodes } from './map.ts';
import { reduce } from './reducer.ts';
import type { RunState } from './state.ts';

const num = (a: unknown): number => (typeof a === 'number' ? a : 0);

function sumOp(effects: readonly EffectOp[], op: 'damage' | 'gainBlock'): number {
  let t = 0;
  for (const e of effects) {
    if (e.op === op) t += op === 'damage' ? Math.max(1, num((e as { amount: unknown }).amount)) * Math.max(1, num((e as { hits?: unknown }).hits) || 1) : num((e as { amount: unknown }).amount);
    if (e.op === 'repeat') t += sumOp(e.effects, op) * 2;
  }
  return t;
}

/** All commands that the engine would accept right now (tries each one). Useful for UIs and fuzz tests. */
export function legalCommands(content: Content, s: RunState): Command[] {
  return candidates(content, s).filter((c) => reduce(content, s, c).ok);
}

function candidates(content: Content, s: RunState): Command[] {
  const out: Command[] = [];
  if (s.pendingChoice) {
    out.push({ type: 'choose', uids: s.pendingChoice.options.slice(0, s.pendingChoice.count) });
    return out;
  }
  switch (s.phase) {
    case 'map': for (const id of availableNodes(s.map, s.mapPos)) out.push({ type: 'selectNode', nodeId: id }); break;
    case 'combat': {
      const c = s.combat;
      if (!c || c.side !== 'player') break;
      const alive = c.monsters.filter((m) => m.alive);
      for (const card of c.hand) {
        const def = cardDef(content, card);
        if (def.target === 'singleEnemy') for (const m of alive) out.push({ type: 'playCard', uid: card.uid, target: m.uid });
        else out.push({ type: 'playCard', uid: card.uid });
      }
      s.player.potions.forEach((p, slot) => { if (p) out.push({ type: 'usePotion', slot, target: alive[0]?.uid }); });
      out.push({ type: 'endTurn' });
      break;
    }
    case 'reward':
      s.reward?.cards.forEach((_, index) => out.push({ type: 'rewardCard', index }));
      if (s.reward?.potion) out.push({ type: 'rewardPotion' });
      out.push({ type: 'proceed' });
      break;
    case 'shop':
      s.shop?.items.forEach((_, index) => out.push({ type: 'shopBuy', index }));
      out.push({ type: 'shopRemoveCard' }, { type: 'proceed' });
      break;
    case 'event': {
      const ev = s.event ? content.events.get(s.event.id) : undefined;
      const page = ev?.pages.find((p) => p.id === s.event?.page);
      page?.choices.forEach((_, index) => out.push({ type: 'eventChoice', index }));
      break;
    }
    case 'rest': out.push({ type: 'rest', action: 'heal' }, { type: 'rest', action: 'upgrade' }, { type: 'proceed' }); break;
    case 'treasure': out.push({ type: 'proceed' }); break;
    default: break;
  }
  return out;
}

const RARITY_SCORE: Record<string, number> = { rare: 3, uncommon: 2, common: 1 };

/** Pick a reasonable command. `botSeed` keeps the bot's own choices deterministic and separate from the game RNG. */
export function botChoose(content: Content, s: RunState, botSeed = 'bot'): Command | null {
  const rng = new Rng(seedRng(`${botSeed}:${s.floor}:${s.nextUid}:${s.combat?.turn ?? 0}:${s.combat?.hand.length ?? 0}`));
  const ok = (c: Command) => reduce(content, s, c).ok;
  const first = (list: Command[]) => list.find(ok) ?? null;
  const p = s.player;
  const hpPct = p.hp / p.maxHp;

  if (s.pendingChoice) return { type: 'choose', uids: s.pendingChoice.options.slice(0, s.pendingChoice.count) };

  switch (s.phase) {
    case 'map': {
      const ids = availableNodes(s.map, s.mapPos);
      const score = (id: string) => {
        const room = s.map.nodes[id]?.room;
        if (room === 'rest') return hpPct < 0.55 ? 10 : 2;
        if (room === 'elite') return hpPct > 0.7 ? 6 : -5;
        if (room === 'shop') return p.gold >= 150 ? 7 : 1;
        if (room === 'treasure') return 8;
        if (room === 'event') return 4;
        return 5;
      };
      const best = [...ids].sort((a, b) => score(b) - score(a) || (rng.next() < 0.5 ? -1 : 1))[0];
      return best ? { type: 'selectNode', nodeId: best } : null;
    }
    case 'combat': {
      const c = s.combat;
      if (!c || c.side !== 'player') return null;
      const alive = c.monsters.filter((m) => m.alive);
      const target = alive.reduce((a, b) => (b.hp < a.hp ? b : a), alive[0]!);
      if (hpPct < 0.4) {
        const slot = p.potions.findIndex((x) => x !== null);
        if (slot >= 0) { const cmd: Command = { type: 'usePotion', slot, target: target.uid }; if (ok(cmd)) return cmd; }
      }
      let incoming = 0;
      for (const m of alive) {
        const intent = content.monsters.get(m.id)?.intents.find((i) => i.id === m.intent);
        if (intent) incoming += sumOp(intent.effects, 'damage');
      }
      const needBlock = incoming > p.block;
      const scored = c.hand.map((card) => {
        const def = cardDef(content, card);
        const cost = typeof def.cost === 'number' ? def.cost : def.cost === 'X' ? 1 : 99;
        let sc = 0;
        if (def.cost === 'unplayable') sc = -1;
        else if (def.type === 'power') sc = 60;
        else {
          sc += sumOp(def.effects, 'damage') * 1.2;
          sc += needBlock ? sumOp(def.effects, 'gainBlock') * 1.5 : sumOp(def.effects, 'gainBlock') * 0.3;
          if (def.effects.some((e) => e.op === 'draw' || e.op === 'gainEnergy')) sc += 12;
          if (def.effects.some((e) => e.op === 'applyStatus')) sc += 6;
          if (def.effects.some((e) => e.op === 'loseHp' && (e.target === 'self' || e.target === 'player')) && hpPct < 0.5) sc -= 20;
        }
        return { card, def, sc: sc / Math.max(1, cost) };
      }).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc);
      for (const x of scored) {
        const cmd: Command = x.def.target === 'singleEnemy' ? { type: 'playCard', uid: x.card.uid, target: target.uid } : { type: 'playCard', uid: x.card.uid };
        if (ok(cmd)) return cmd;
      }
      return { type: 'endTurn' };
    }
    case 'reward': {
      const r = s.reward;
      if (r?.potion && p.potions.includes(null)) return { type: 'rewardPotion' };
      if (r && !r.cardTaken && r.cards.length && p.deck.length < 26) {
        const idx = r.cards.map((id, i) => ({ i, sc: (RARITY_SCORE[content.cards.get(id)?.rarity ?? ''] ?? 0) + rng.next() })).sort((a, b) => b.sc - a.sc)[0]!.i;
        return { type: 'rewardCard', index: idx };
      }
      return { type: 'proceed' };
    }
    case 'shop': {
      const items = s.shop?.items ?? [];
      const order = items.map((it, index) => ({ index, sc: it.kind === 'relic' ? 3 : it.kind === 'card' ? 2 : 1 })).sort((a, b) => b.sc - a.sc);
      const buy = first(order.map((o) => ({ type: 'shopBuy', index: o.index }) as Command));
      if (buy && p.gold > 60) return buy;
      if (!s.shop?.removeUsed && p.deck.some((d) => d.id === 'slash' || content.cards.get(d.id)?.type === 'curse')) {
        const cmd: Command = { type: 'shopRemoveCard' };
        if (ok(cmd)) return cmd;
      }
      return { type: 'proceed' };
    }
    case 'event': return first(candidates(content, s));
    case 'rest':
      if (s.rest?.done) return { type: 'proceed' };
      return hpPct < 0.7 || !ok({ type: 'rest', action: 'upgrade' }) ? { type: 'rest', action: 'heal' } : { type: 'rest', action: 'upgrade' };
    case 'treasure': return { type: 'proceed' };
    default: return null;
  }
}

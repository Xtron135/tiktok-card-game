/** Draw / discard / exhaust piles and deck helpers. */
import { emit, newUid, cardDef, maxLevel, type Ctx } from './ctx.ts';
import type { CardInstance, CombatState } from './state.ts';

export function combatOrNull(ctx: Ctx): CombatState | null {
  return ctx.s.combat && ctx.s.combat.side !== 'over' ? ctx.s.combat : null;
}

export function drawCards(ctx: Ctx, n: number): number {
  const c = combatOrNull(ctx);
  if (!c) return 0;
  const maxHand = ctx.content.dungeon.rewards.maxHandSize;
  let drawn = 0;
  for (let i = 0; i < n; i++) {
    if (c.draw.length === 0) {
      if (c.discard.length === 0) break;
      c.draw = ctx.rng.shuffle(c.discard.splice(0));
      emit(ctx, { type: 'deckShuffled', count: c.draw.length });
    }
    const card = c.draw.pop() as CardInstance;
    if (c.hand.length >= maxHand) {
      c.discard.push(card);
      emit(ctx, { type: 'cardMoved', uid: card.uid, to: 'discard' });
      continue;
    }
    c.hand.push(card);
    drawn++;
    emit(ctx, { type: 'cardDrawn', uid: card.uid, id: card.id });
  }
  return drawn;
}

export function makeCard(ctx: Ctx, id: string, upgraded = false): CardInstance {
  return { uid: newUid(ctx), id, level: upgraded ? Math.min(1, maxLevel(ctx, id)) : 0 };
}

/** Upgrade one instance (in a pile or the deck); returns false if already max level. */
export function upgradeInstance(ctx: Ctx, inst: CardInstance): boolean {
  if (inst.level >= maxLevel(ctx, inst.id)) return false;
  inst.level++;
  emit(ctx, { type: 'cardUpgraded', uid: inst.uid, id: inst.id, level: inst.level });
  return true;
}

export function canUpgrade(ctx: Ctx, inst: CardInstance): boolean {
  return inst.level < maxLevel(ctx, inst.id);
}

export function isUnplayable(ctx: Ctx, inst: CardInstance): boolean {
  return cardDef(ctx, inst).cost === 'unplayable';
}

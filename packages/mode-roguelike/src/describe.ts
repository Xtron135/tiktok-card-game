/** Human-readable text generated from effect data (card text, intent tooltips, CLI). English for now; i18n later. */
import type { Content } from './content.ts';
import type { Amount, Condition, EffectOp, TargetSel } from './content-schema.ts';

const amt = (a: Amount | undefined, fb = '?'): string => (a === undefined ? fb : typeof a === 'number' ? String(a) : `(${a.formula})`);

const tgt = (t: TargetSel): string => ({
  self: '', player: '', selectedEnemy: '', frontEnemy: ' to the front enemy', randomEnemy: ' to a random enemy',
  allEnemies: ' to ALL enemies', lowestHpEnemy: ' to the weakest enemy', highestHpEnemy: ' to the strongest enemy',
  boss: ' to the boss', allMonsters: ' to all monsters',
})[t];

function cond(k: Condition): string {
  if ('hpBelowPercent' in k) return `HP below ${k.hpBelowPercent}%`;
  if ('hasStatus' in k) return `has ${k.hasStatus}`;
  if ('turnAtLeast' in k) return `turn ${k.turnAtLeast}+`;
  if ('enemiesAlive' in k) return `enemies ${k.enemiesAlive.op} ${k.enemiesAlive.value}`;
  if ('attribute' in k) return `${k.attribute} ${k.op} ${k.value}`;
  if ('gold' in k) return `gold ${k.gold.op} ${k.gold.value}`;
  if ('cardsPlayed' in k) return `cards played this turn ${k.cardsPlayed.op} ${k.cardsPlayed.value}`;
  if ('all' in k) return k.all.map(cond).join(' and ');
  if ('any' in k) return k.any.map(cond).join(' or ');
  return `not (${cond(k.not)})`;
}

/** `monster: true` describes a monster's intent: there 'player' is the opponent, not the actor. */
export function describeEffects(content: Content | null, effects: readonly EffectOp[], opts?: { monster?: boolean }): string {
  const prev = monsterView;
  monsterView = opts?.monster ?? false;
  try { return effects.map((e) => describeOne(content, e)).filter(Boolean).join(' '); } finally { monsterView = prev; }
}
let monsterView = false;
const isActor = (t: TargetSel) => t === 'self' || (t === 'player' && !monsterView);

function name(content: Content | null, kind: 'statuses' | 'cards' | 'relics' | 'potions' | 'monsters', ref: string | { pool: string }): string {
  if (typeof ref !== 'string') return `a random ${ref.pool} ${kind.replace(/es$|s$/, '')}`;
  const m = content?.[kind] as Map<string, { name?: string; title?: string }> | undefined;
  return m?.get(ref)?.name ?? ref;
}

function describeOne(c: Content | null, e: EffectOp): string {
  switch (e.op) {
    case 'damage': {
      const hits = e.hits !== undefined && e.hits !== 1 ? ` x${amt(e.hits)}` : '';
      return `Deal ${amt(e.amount)} damage${hits}${tgt(e.target)}${e.pierceBlock ? ' (ignores Block)' : ''}${e.lifesteal ? `, heal ${e.lifesteal}% of it` : ''}.`;
    }
    case 'loseHp': return isActor(e.target) ? `Lose ${amt(e.amount)} HP.` : `${amt(e.amount)} HP loss${tgt(e.target)}.`;
    case 'gainBlock': return isActor(e.target) ? `Gain ${amt(e.amount)} Block.` : `Give ${amt(e.amount)} Block${tgt(e.target)}.`;
    case 'removeBlock': return `Remove ${e.amount === 'all' ? 'all' : amt(e.amount)} Block${tgt(e.target)}.`;
    case 'heal': return `Heal ${amt(e.amount)} HP.`;
    case 'gainMaxHp': return `Gain ${amt(e.amount)} Max HP.`;
    case 'applyStatus': {
      const who = isActor(e.target) ? 'Gain' : 'Apply';
      return `${who} ${amt(e.stacks)} ${name(c, 'statuses', e.status)}${who === 'Apply' ? tgt(e.target) : ''}.`;
    }
    case 'removeStatus': return `Remove ${e.status === 'allDebuffs' ? 'all debuffs' : e.status === 'allBuffs' ? 'all buffs' : name(c, 'statuses', e.status)}.`;
    case 'gainEnergy': return `Gain ${amt(e.amount)} Energy.`;
    case 'loseEnergy': return `Lose ${amt(e.amount)} Energy.`;
    case 'draw': return `Draw ${amt(e.amount)} card${e.amount === 1 ? '' : 's'}.`;
    case 'discard': return `Discard ${amt(e.amount)} card${e.amount === 1 ? '' : 's'}${e.choice === 'random' ? ' at random' : ''}.`;
    case 'shuffleDeck': return 'Shuffle your discard pile into your draw pile.';
    case 'addCard': return `Add ${e.count !== undefined ? amt(e.count) + 'x ' : ''}${name(c, 'cards', e.card)}${e.upgraded ? '+' : ''} to your ${e.to}.`;
    case 'removeCard': return e.choice === 'player' ? 'Remove a card from your deck.' : 'Remove a random card from your deck.';
    case 'upgradeCard': return e.scope === 'allInHand' ? 'Upgrade all cards in your hand.' : `Upgrade ${amt(e.count)} ${e.scope === 'random' ? 'random ' : ''}card(s).`;
    case 'gainGold': return `Gain ${amt(e.amount)} Gold.`;
    case 'loseGold': return `Lose ${amt(e.amount)} Gold.`;
    case 'multiplyGold': return `Multiply your Gold by ${e.factor}.`;
    case 'addRelic': return `Obtain ${name(c, 'relics', e.relic)}.`;
    case 'addPotion': return `Obtain ${name(c, 'potions', e.potion)}.`;
    case 'modifyNext': {
      const who = e.scope === 'playerAttack' ? 'Your next attack' : 'The next monster attack';
      const parts = [e.add !== undefined ? `${typeof e.add === 'number' && e.add < 0 ? '' : '+'}${amt(e.add)} damage` : '', e.multiply !== undefined ? `x${e.multiply}` : '', e.execute ? 'executes the target' : ''].filter(Boolean);
      return `${who}: ${parts.join(', ')}.`;
    }
    case 'spawnMonster': return `Summon ${name(c, 'monsters', e.monster)}.`;
    case 'kill': return `Kill${tgt(e.target) || ' the target'} (not bosses).`;
    case 'skipMonsterTurns': return `Monsters skip their next ${amt(e.turns)} turn(s).`;
    case 'setNextRoom': return `The next room becomes a ${e.roomType} room.`;
    case 'setAttribute': return `${e.mode === 'add' ? 'Add' : 'Set'} ${amt(e.amount)} ${e.mode === 'add' ? 'to' : ''} ${e.attribute}.`.replace('  ', ' ');
    case 'conditional': return `If ${cond(e.if)}: ${describeEffects(c, e.then)}${e.else?.length ? ` Otherwise: ${describeEffects(c, e.else)}` : ''}`;
    case 'repeat': return `${amt(e.times)} times: ${describeEffects(c, e.effects)}`;
    case 'randomOf': return `One of: ${e.options.map((o) => describeEffects(c, o.effects)).join(' / ')}`;
  }
}

/** How long a buff/debuff lasts, in plain words (for editors and tooltips). */
export function statusLasts(s: { stacking: string; decay?: { when: string; by: number | 'all' } | undefined }): string {
  const when = s.decay?.when === 'turnStart' ? 'at the start of each turn' : 'at the end of each turn';
  if (!s.decay || s.decay.when === 'never') return s.stacking === 'none' ? 'Stays for the whole fight.' : 'Stays for the whole fight (stacks add up).';
  if (s.decay.by === 'all') return `Removed ${when.replace('each', 'the next')}.`;
  if (s.stacking === 'duration') return `Lasts as many turns as its stacks (−${s.decay.by} ${when}).`;
  return `Stacks drop by ${s.decay.by} ${when}.`;
}

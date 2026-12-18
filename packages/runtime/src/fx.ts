/**
 * Visual effects feed (Phase 8). Engine events of one command → a short list of render hints the game view
 * animates in order (card fly, hit numbers, block, buff/debuff pops, deaths, turn banners, gift actions,
 * Super Attack). The game state snapshot is already final; FX only add motion on top of it, so a page that
 * misses FX (reload, slow PC, "Low" quality) still shows the right game.
 * Pure: no I/O, unit-tested.
 */
import { cardDef, type Content, type EngineEvent, type RunState } from '@tcg/mode-roguelike';

export type FxTarget = 'player' | number;
export type Fx =
  | { t: 'card'; name: string; cardType: string; target: number | null; attack: boolean }
  | { t: 'hit'; target: FxTarget; hp: number; blocked: number; dodged: boolean; gift: boolean; source: FxTarget | null; hpAfter?: number | undefined; blockAfter?: number | undefined }
  | { t: 'heal'; target: FxTarget; amount: number; hpAfter?: number | undefined }
  | { t: 'block'; target: FxTarget; amount: number; blockAfter?: number | undefined }
  | { t: 'status'; target: FxTarget; name: string; kind: 'buff' | 'debuff' | 'neutral'; delta: number }
  | { t: 'die'; target: number; boss: boolean }
  | { t: 'spawn'; target: number }
  | { t: 'turn'; side: 'player' | 'monster'; turn: number }
  | { t: 'act'; monster: number }
  | { t: 'skip' }
  | { t: 'gift'; label: string; who: string[] }
  | { t: 'super'; count: number }
  | { t: 'combat'; boss: boolean }
  | { t: 'gold'; delta: number }
  | { t: 'won' }
  | { t: 'end'; result: 'victory' | 'defeat' };

export type FxBatch = { seq: number; at: string; source: 'host' | 'gift'; fx: Fx[]; test?: boolean };

/** Info about a gift action, looked up by id (label + viewer display names). */
export type ActionInfo = (id: string) => { label: string; who: string[] } | null;

const ref = (r: { kind?: string; uid?: number } | 'player' | number | null | undefined): FxTarget | null => {
  if (r === 'player' || typeof r === 'number') return r;
  return null;
};

/**
 * `before` is the state the command started from (for card names of played uids), `after` the new state.
 * `burstCount` > 0 marks a Super Attack.
 */
export function buildFx(content: Content, before: RunState, after: RunState, events: readonly EngineEvent[], action: ActionInfo, burstCount = 0): Fx[] {
  const out: Fx[] = [];
  if (burstCount > 0) out.push({ t: 'super', count: burstCount });
  let segStart = out.length;
  const monsterCat = (uid: number): string => {
    const m = after.combat?.monsters.find((x) => x.uid === uid) ?? before.combat?.monsters.find((x) => x.uid === uid);
    return m ? content.monsters.get(m.id)?.category ?? 'normal' : 'normal';
  };
  const hand = before.combat?.hand ?? [];
  // Running HP/block per entity so the view can step bars down hit by hit while it replays (hpAfter/blockAfter).
  const hp = new Map<FxTarget, number>([['player', before.player.hp]]);
  const blk = new Map<FxTarget, number>([['player', before.player.block]]);
  for (const m of before.combat?.monsters ?? []) { hp.set(m.uid, m.hp); blk.set(m.uid, m.block); }
  const known = (t: FxTarget) => hp.has(t);
  for (const e of events) {
    switch (e.type) {
      case 'trigger': segStart = out.length; break;
      case 'cardPlayed': {
        const inst = hand.find((x) => x.uid === e.uid) ?? { id: e.id, level: 0 };
        const d = (() => { try { return cardDef(content, inst as never); } catch { return content.cards.get(e.id); } })();
        out.push({ t: 'card', name: d?.name ?? e.id, cardType: d?.type ?? 'skill', target: e.target, attack: e.isAttack });
        segStart = out.length;
        break;
      }
      case 'damage':
        if (e.amount + e.blocked <= 0 && !e.dodged) break;
        if (known(e.target)) { hp.set(e.target, Math.max(0, hp.get(e.target)! - e.hpLost)); blk.set(e.target, Math.max(0, (blk.get(e.target) ?? 0) - e.blocked)); }
        out.push({ t: 'hit', target: e.target, hp: e.hpLost, blocked: e.blocked, dodged: !!e.dodged, gift: e.external, source: ref(e.source as never), hpAfter: hp.get(e.target), blockAfter: blk.get(e.target) });
        break;
      case 'hpLost':
        if (e.amount <= 0) break;
        if (known(e.target)) hp.set(e.target, Math.max(0, hp.get(e.target)! - e.amount));
        out.push({ t: 'hit', target: e.target, hp: e.amount, blocked: 0, dodged: false, gift: false, source: null, hpAfter: hp.get(e.target), blockAfter: blk.get(e.target) });
        break;
      case 'healed':
        if (e.amount <= 0) break;
        if (known(e.target)) hp.set(e.target, hp.get(e.target)! + e.amount);
        out.push({ t: 'heal', target: e.target, amount: e.amount, hpAfter: hp.get(e.target) });
        break;
      case 'blockGained':
        if (e.amount <= 0) break;
        blk.set(e.target, (blk.get(e.target) ?? 0) + e.amount);
        out.push({ t: 'block', target: e.target, amount: e.amount, blockAfter: blk.get(e.target) });
        break;
      case 'blockLost': blk.set(e.target, Math.max(0, (blk.get(e.target) ?? 0) - e.amount)); break;
      case 'statusChanged': {
        if (e.delta === 0) break;
        const d = content.statuses.get(e.status);
        out.push({ t: 'status', target: e.target, name: d?.name ?? e.status, kind: d?.kind ?? 'neutral', delta: e.delta });
        break;
      }
      case 'monsterDied': out.push({ t: 'die', target: e.uid, boss: monsterCat(e.uid) === 'boss' }); break;
      case 'monsterSpawned': {
        const m = after.combat?.monsters.find((x) => x.uid === e.uid);
        hp.set(e.uid, m?.maxHp ?? 0); blk.set(e.uid, 0);
        out.push({ t: 'spawn', target: e.uid });
        break;
      }
      case 'turnStarted': if (e.side === 'player') blk.set('player', 0); out.push({ t: 'turn', side: e.side, turn: e.turn }); break;
      case 'monsterActed': blk.set(e.monster, 0); out.push({ t: 'act', monster: e.monster }); break;
      case 'monsterTurnSkipped': out.push({ t: 'skip' }); break;
      case 'combatStarted':
        for (const m of e.monsters) { hp.set(m.uid, m.hp); blk.set(m.uid, 0); }
        blk.set('player', 0);
        out.push({ t: 'combat', boss: e.monsters.some((m) => content.monsters.get(m.id)?.category === 'boss') }); break;
      case 'goldChanged': if (e.delta !== 0) out.push({ t: 'gold', delta: e.delta }); break;
      case 'runEnded': out.push({ t: 'end', result: e.result }); break;
      case 'externalResult':
        if (e.status === 'executed') {
          const info = action(e.actionId);
          if (info) out.splice(segStart, 0, { t: 'gift', label: info.label, who: info.who });
          segStart = out.length;
        }
        break;
      default: break;
    }
  }
  if (before.phase === 'combat' && after.phase !== 'combat' && after.phase !== 'defeat' && after.phase !== 'victory') out.push({ t: 'won' });
  return out;
}

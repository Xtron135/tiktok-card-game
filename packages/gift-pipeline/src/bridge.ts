/**
 * [5] Engine bridge: connects the Pending Action Queue to the game engine without the engine knowing about gifts.
 * - Host commands carry `inject` with the actions waiting for each trigger point (proposal §5.1 safe windows).
 * - Immediate actions run one at a time between host commands, spaced by `executionDelayMs` (Panel D).
 * - Super Attack: on the host's next attack while armed, all queued actions + skipMonsterTurns run in one burst.
 * Engine results (`externalResult`) decide completed / deferred / cancelled.
 */
import {
  cardDef, reduce, type Command, type Content, type EffectOp, type EngineEvent, type ExternalAction, type ReduceResult, type RunState, type TriggerPoint,
} from '@tcg/mode-roguelike';
import type { Clock } from '@tcg/shared';
import { renderLabel, type ActionInstance } from './action.ts';
import { triggerFor } from './action-queue.ts';
import type { GiftPipeline } from './pipeline.ts';

export type BurstInfo = { id: string; actionIds: string[] };
export type BridgeResult = ReduceResult & { burst?: BurstInfo | undefined };

export class EngineBridge {
  readonly content: Content;
  readonly pipeline: GiftPipeline;
  readonly clock: Clock;
  #state: RunState;
  #nextExecAt = 0;
  #burstSeq = 0;
  /** Engine command journal (seed + commands = exact replay). */
  readonly journal: Command[] = [];

  constructor(opts: { content: Content; state: RunState; pipeline: GiftPipeline; clock: Clock }) {
    this.content = opts.content;
    this.pipeline = opts.pipeline;
    this.clock = opts.clock;
    this.#state = opts.state;
  }

  get state(): RunState { return this.#state; }

  /** A command from the host (game view / CLI). Waiting gift actions are injected at their trigger points. */
  hostCommand(cmd: Command): BridgeResult {
    const paq = this.pipeline.actions;
    const inject: Partial<Record<TriggerPoint, ExternalAction[]>> = {};
    const used: ActionInstance[] = [];
    let burst: BurstInfo | undefined;

    if (!paq.paused) {
      const sa = this.pipeline.superAttack;
      if (sa.armed && this.#isSuperAttackTrigger(cmd)) {
        const list = sa.burstActions(paq);
        if (list.length) {
          burst = { id: `burst-${this.clock.now()}-${++this.#burstSeq}`, actionIds: list.map((a) => a.id) };
          const acts: ExternalAction[] = list.map((a) => this.#external(a));
          if (sa.settings.skipMonsterTurns > 0) acts.push({ id: `${burst.id}:skip`, effects: [{ op: 'skipMonsterTurns', turns: sa.settings.skipMonsterTurns }] });
          inject['combat.beforePlayerAttack'] = acts;
          for (const a of list) { a.burstId = burst.id; used.push(a); }
        }
      }
      for (const [point, list] of paq.byTrigger()) {
        for (const a of list) {
          if (used.includes(a)) continue;
          (inject[point] ??= []).push(this.#external(a));
          used.push(a);
        }
      }
    }
    const prev = new Map(used.map((a) => [a.id, a.status] as const));
    for (const a of used) paq.setStatus(a, 'executing');
    const command: Command = Object.keys(inject).length ? { ...cmd, inject: { ...(cmd.inject ?? {}), ...inject } } : cmd;
    const r = reduce(this.content, this.#state, command);
    if (!r.ok) {
      for (const a of used) { delete a.burstId; paq.setStatus(a, prev.get(a.id) ?? 'waitingForTrigger'); }
      return r;
    }
    if (burst) this.pipeline.journal.append({ k: 'superAttack', phase: 'fired', id: burst.id, actionIds: burst.actionIds });
    this.journal.push(command);
    this.#state = r.state;
    this.#applyResults(r.events, used);
    if (burst) {
      this.pipeline.journal.append({ k: 'superAttack', phase: 'done', id: burst.id, actionIds: burst.actionIds });
      this.pipeline.superAttack.fired(paq);
    }
    this.pipeline.superAttack.update(paq);
    return { ...r, burst };
  }

  /**
   * Run the next immediate action if its turn has come. Call it often (e.g. every 100 ms) or after
   * `nextStepAt()`. Returns null when nothing ran.
   */
  step(): BridgeResult | null {
    const now = this.clock.now();
    if (now < this.#nextExecAt) return null;
    const s = this.#state;
    if (s.phase === 'victory' || s.phase === 'defeat') return null;
    if (s.combat && s.combat.side === 'monster') return null;
    const a = this.pipeline.actions.nextImmediate();
    if (!a) return null;
    this.pipeline.actions.setStatus(a, 'executing');
    const cmd: Command = { type: 'external', actions: [this.#external(a)] };
    const r = reduce(this.content, s, cmd);
    if (!r.ok) {
      this.pipeline.actions.setStatus(a, 'pending');
      return r;
    }
    this.journal.push(cmd);
    this.#state = r.state;
    this.#applyResults(r.events, [a]);
    this.#nextExecAt = now + this.pipeline.actions.settings.executionDelayMs;
    this.pipeline.superAttack.update(this.pipeline.actions);
    return r;
  }

  nextStepAt(): number { return this.#nextExecAt; }

  // ---------- internals ----------

  #isSuperAttackTrigger(cmd: Command): boolean {
    const s = this.#state;
    if (cmd.type !== 'playCard' || s.phase !== 'combat' || !s.combat || s.combat.side !== 'player') return false;
    const inst = s.combat.hand.find((x) => x.uid === cmd.uid);
    if (!inst) return false;
    const sa = this.pipeline.superAttack.settings;
    if (sa.triggerOn === 'attackCard') {
      const type = cardDef(this.content, inst).type;
      if (!this.content.cardTypes.get(type)?.countsAsAttack) return false;
    }
    const bosses = s.combat.monsters.filter((m) => m.alive && this.content.monsters.get(m.id)?.category === 'boss');
    if (bosses.length) {
      if (sa.allowOnBoss === false) return false;
      if (sa.allowOnBoss === 'notFinalPhase' && bosses.some((m) => m.phase >= (this.content.monsters.get(m.id)?.phases.length ?? 1) - 1)) return false;
    }
    return true;
  }

  /** Action → engine external action, with player protection applied (gift damage never takes HP below the minimum). */
  #external(a: ActionInstance): ExternalAction {
    const minHp = this.pipeline.rules.balancing.playerMinHpFromGifts;
    let effects: EffectOp[] = a.effects;
    if (minHp !== undefined) {
      let room = Math.max(0, this.#state.player.hp - minHp);
      effects = effects.map((e) => {
        if ((e.op === 'damage' || e.op === 'loseHp') && e.target === 'player' && typeof e.amount === 'number') {
          const hits = e.op === 'damage' && typeof e.hits === 'number' ? Math.max(1, e.hits) : 1;
          const allowed = Math.min(e.amount, Math.floor(room / hits));
          room -= allowed * hits;
          return { ...e, amount: allowed };
        }
        return e;
      });
    }
    return { id: a.id, effects, vars: a.vars };
  }

  #applyResults(events: EngineEvent[], used: ActionInstance[]): void {
    const paq = this.pipeline.actions;
    const now = this.clock.now();
    const byId = new Map(used.map((a) => [a.id, a]));
    for (const e of events) {
      if (e.type !== 'externalResult') continue;
      const a = byId.get(e.actionId);
      if (!a) continue;
      byId.delete(e.actionId);
      if (e.status === 'executed') {
        a.executedAt = now;
        paq.current = a;
        paq.setStatus(a, 'completed');
      } else if (e.status === 'notTriggered') {
        delete a.burstId;
        paq.setStatus(a, triggerFor(a.timing) ? 'waitingForTrigger' : 'pending');
      } else if (a.onInvalid === 'cancel') {
        paq.setStatus(a, 'cancelled', e.reason ?? 'invalid');
      } else {
        // defer: wait for the next combat
        a.timing = 'nextEncounter';
        a.expiresAt = null;
        a.notes.push(`deferred (${e.reason ?? 'invalid'}) → next encounter`);
        a.label = renderLabel(undefined, a);
        delete a.burstId;
        paq.setStatus(a, 'waitingForTrigger');
      }
    }
    // anything we marked executing but the engine never reported (should not happen) goes back
    for (const a of byId.values()) { delete a.burstId; paq.setStatus(a, triggerFor(a.timing) ? 'waitingForTrigger' : 'pending'); }
  }
}

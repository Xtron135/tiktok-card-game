/**
 * Super Attack controller (owner decisions D3/D4, proposal §13.2). A policy of the Pending Action Queue:
 * when waiting actions >= threshold it arms; the host's next attack fires ALL queued actions in one burst and
 * the next monster turn is skipped for all monsters. Threshold is hot-editable during a live.
 */
import type { ActionInstance } from './action.ts';
import type { PendingActionQueue } from './action-queue.ts';
import type { SuperAttackSettings } from './rules.ts';

export type SuperAttackView = { enabled: boolean; threshold: number; count: number; armed: boolean; bursts: number };

export class SuperAttackController {
  settings: SuperAttackSettings;
  #armed = false;
  #count = 0;
  #bursts = 0;
  listener: (v: SuperAttackView, change: 'armed' | 'disarmed' | 'count' | 'fired') => void = () => {};

  constructor(settings: SuperAttackSettings) { this.settings = settings; }

  get armed(): boolean { return this.#armed; }
  get count(): number { return this.#count; }

  view(): SuperAttackView {
    return { enabled: this.settings.enabled, threshold: this.settings.threshold, count: this.#count, armed: this.#armed, bursts: this.#bursts };
  }

  /** Live change from the Control Panel. Lowering below the count arms at once; raising disarms before the next attack. */
  setThreshold(n: number, paq: PendingActionQueue): void {
    this.settings = { ...this.settings, threshold: Math.max(0, Math.min(1000, Math.floor(n))) };
    this.update(paq);
  }

  setEnabled(on: boolean, paq: PendingActionQueue): void {
    this.settings = { ...this.settings, enabled: on };
    this.update(paq);
  }

  counted(paq: PendingActionQueue): ActionInstance[] {
    return paq.waiting().filter((a) => this.settings.countFilter === 'all' || a.side === 'helpPlayer');
  }

  update(paq: PendingActionQueue): void {
    const list = this.counted(paq);
    const count = this.settings.countBasis === 'actions' ? list.length : list.reduce((s, a) => s + a.totalCoins, 0);
    const armed = this.settings.enabled && this.settings.threshold > 0 && count >= this.settings.threshold && !paq.paused;
    const countChanged = count !== this.#count;
    this.#count = count;
    if (armed !== this.#armed) { this.#armed = armed; this.listener(this.view(), armed ? 'armed' : 'disarmed'); }
    else if (countChanged) this.listener(this.view(), 'count');
  }

  /**
   * Snapshot of the actions that fire in a burst (later gifts wait for the next cycle). Actions that only make
   * sense on a monster attack stay queued, because there is no monster attack this round.
   */
  burstActions(paq: PendingActionQueue): ActionInstance[] {
    let list = paq.waiting()
      .filter((a) => this.settings.include === 'all' || a.side === 'helpPlayer')
      .filter((a) => a.timing !== 'nextMonsterAttack' && a.timing !== 'nextMonsterTurn');
    if (this.settings.maxActionsPerBurst) list = list.slice(0, this.settings.maxActionsPerBurst);
    return list;
  }

  fired(paq: PendingActionQueue): void {
    this.#bursts++;
    this.#armed = false;
    this.listener(this.view(), 'fired');
    this.update(paq);
  }
}

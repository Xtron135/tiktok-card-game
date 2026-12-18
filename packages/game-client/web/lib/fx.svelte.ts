/**
 * FX player (Phase 8). Replays the runtime's `game.fx` batches as animations + sound, in order.
 *
 * The runtime state is already final when a batch arrives. For the enemy turn and Super Attack the view "holds"
 * the previous snapshot and steps HP/block down hit by hit (hpAfter/blockAfter), then shows the new snapshot.
 * Everything else animates on top of the live state. Missing FX never break the game (state is the truth).
 */
import type { GameView } from '../../../runtime/src/view.ts';
import type { Fx, FxBatch, FxTarget } from '../../../runtime/src/fx.ts';
import { look } from './look.svelte.ts';
import { sfx } from './sfx.ts';

export type { Fx, FxBatch };
type Banner = { id: number; text: string; sub: string; kind: 'player' | 'enemy' | 'super' | 'boss' | 'victory' | 'defeat' | 'info' };
type GiftToast = { id: number; label: string; who: string };

const BASE_MS: Partial<Record<Fx['t'], number>> = {
  card: 220, hit: 260, heal: 160, block: 160, status: 120, die: 450, spawn: 300, act: 380, skip: 1000, gift: 380, super: 1750, gold: 60,
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const keyOf = (t: FxTarget | null | undefined): string => (t === 'player' ? 'player' : t === null || t === undefined ? '' : `m${t}`);

class FxPlayer {
  /** The game state the screen shows (live state, or the held one during a replay). */
  shown = $state<GameView | null>(null);
  holding = $state(false);
  banner = $state<Banner | null>(null);
  gifts = $state<GiftToast[]>([]);
  superId = $state(0);
  ending = $state<'victory' | 'defeat' | null>(null);
  readonly els = new Map<string, HTMLElement>();
  #lastSeq: number | null = null;
  #queue: FxBatch[] = [];
  #running = false;
  #pending: GameView | null = null;
  #stateTimer: ReturnType<typeof setTimeout> | null = null;
  #ids = 0;

  /** New snapshot from the runtime. Applied a moment later so an FX batch sent with it can start a hold first. */
  onState(g: GameView | null): void {
    if (this.shown === null || g === null) { this.shown = g; return; }
    this.#pending = g;
    if (this.#stateTimer) return;
    this.#stateTimer = setTimeout(() => {
      this.#stateTimer = null;
      if (!this.holding && this.#pending) { this.shown = this.#pending; this.#pending = null; }
    }, 30);
  }

  onFx(list: FxBatch[]): void {
    if (this.#lastSeq === null) { this.#lastSeq = list.at(-1)?.seq ?? 0; return; } // don't replay old FX on page load
    const fresh = list.filter((b) => b.seq > this.#lastSeq!);
    if (!fresh.length) return;
    this.#lastSeq = fresh.at(-1)!.seq;
    this.#queue.push(...fresh);
    if (this.#queue.length > 8) this.#queue = this.#queue.slice(-8);
    void this.#run();
  }

  #speed(): number {
    const backlog = this.#queue.length > 2 ? 0.55 : 1;
    return (look.quality === 'low' ? 0.4 : 1) * backlog;
  }

  async #run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      while (this.#queue.length) {
        const b = this.#queue.shift()!;
        const hold = !b.test && b.fx.some((f) => (f.t === 'turn' && f.side === 'monster') || f.t === 'super' || f.t === 'won');
        if (hold) {
          if (this.#stateTimer) { clearTimeout(this.#stateTimer); this.#stateTimer = null; }
          this.holding = true;
          if (this.shown) this.shown = $state.snapshot(this.shown) as GameView; // own copy we may step
        }
        try {
          for (const f of b.fx) await this.#play(f, hold);
        } catch { /* an FX error must never stop the game */ }
        if (hold) {
          await sleep(120 * this.#speed());
          this.holding = false;
          if (this.#pending) { this.shown = this.#pending; this.#pending = null; }
        }
      }
    } finally { this.#running = false; }
  }

  #banner(text: string, sub: string, kind: Banner['kind'], ms: number): void {
    const id = ++this.#ids;
    this.banner = { id, text, sub, kind };
    setTimeout(() => { if (this.banner?.id === id) this.banner = null; }, ms);
  }

  #setHp(t: FxTarget, hp?: number, block?: number): void {
    const g = this.shown;
    if (!g) return;
    if (t === 'player') { if (hp !== undefined) g.player.hp = hp; if (block !== undefined) g.player.block = block; return; }
    const m = g.combat?.monsters.find((x) => x.uid === t);
    if (m) { if (hp !== undefined) m.hp = hp; if (block !== undefined) m.block = block; }
  }

  async #play(f: Fx, hold: boolean): Promise<void> {
    const sp = this.#speed();
    const wait = (f.t === 'hit' && f.gift ? 160 : BASE_MS[f.t] ?? 0) * sp;
    switch (f.t) {
      case 'card':
        sfx('card');
        this.flyCard(f.name, f.cardType, f.target);
        break;
      case 'hit': {
        const k = keyOf(f.target);
        if (f.dodged) { this.float(k, 'MISS', 'miss'); sfx('miss'); break; }
        if (hold) this.#setHp(f.target, f.hpAfter, f.blockAfter);
        if (f.hp > 0) this.float(k, `-${f.hp}`, f.gift ? 'gift' : 'dmg', f.hp >= 10);
        if (f.blocked > 0) this.float(k, `🛡${f.blocked}`, 'blocked');
        if (f.hp > 0) {
          this.shake(k, f.hp >= 10 ? 14 : 8);
          this.flash(k);
          if (f.target === 'player') { this.shake('stage', f.hp >= 10 ? 10 : 5); this.vignette(); }
          if (look.fancy) this.sparks(k, f.gift ? '#c49bff' : '#ffb27a');
          sfx(f.hp >= 10 ? 'bigHit' : 'hit', Math.min(1, f.hp / 20));
        } else sfx('blockHit');
        break;
      }
      case 'heal': if (hold) this.#setHp(f.target, f.hpAfter); this.float(keyOf(f.target), `+${f.amount}`, 'heal'); sfx('heal'); break;
      case 'block': if (hold) this.#setHp(f.target, undefined, f.blockAfter); this.float(keyOf(f.target), `+${f.amount} 🛡`, 'block'); this.pop(keyOf(f.target)); sfx('block'); break;
      case 'status': this.float(keyOf(f.target), `${f.delta > 0 ? '+' : ''}${f.delta} ${f.name}`, f.kind === 'debuff' ? 'debuff' : f.kind === 'buff' ? 'buff' : 'neutral'); sfx(f.kind === 'debuff' ? 'debuff' : 'buff'); break;
      case 'die': {
        if (hold) { const m = this.shown?.combat?.monsters.find((x) => x.uid === f.target); if (m) { m.alive = false; m.hp = 0; } }
        sfx(f.boss ? 'bossDie' : 'die');
        if (f.boss) this.shake('stage', 16);
        break;
      }
      case 'spawn': sfx('spawn'); break;
      case 'turn':
        if (f.side === 'monster') { sfx('enemyTurn'); this.#banner('ENEMY TURN', '', 'enemy', 650 * sp + 200); await sleep(650 * sp); }
        else { if (hold) this.#setHp('player', undefined, 0); sfx('turn'); this.#banner('YOUR TURN', `Turn ${f.turn}`, 'player', 900); await sleep(300 * sp); }
        break;
      case 'act': if (hold) this.#setHp(f.monster, undefined, 0); this.lunge(keyOf(f.monster)); break;
      case 'skip': this.#banner('MONSTERS SKIP THEIR TURN', 'Super Attack / gift effect', 'super', 1100); sfx('buff'); break;
      case 'gift': {
        const id = ++this.#ids;
        const who = f.who.filter((w) => !f.label.startsWith(`${w}:`)).join(', ');
        this.gifts = [...this.gifts.slice(-3), { id, label: f.label, who }];
        setTimeout(() => { this.gifts = this.gifts.filter((x) => x.id !== id); }, 2800);
        if (look.giftSfx) sfx('gift');
        break;
      }
      case 'super':
        this.superId = ++this.#ids;
        sfx('super');
        setTimeout(() => this.shake('stage', 18), 850 * sp);
        { const id = this.superId; setTimeout(() => { if (this.superId === id) this.superId = 0; }, 1900 * sp + 300); }
        break;
      case 'combat': if (f.boss) { this.#banner('BOSS FIGHT', '', 'boss', 1500); sfx('bigHit'); } break;
      case 'gold': if (f.delta > 0) { this.float('gold', `+${f.delta}`, 'gold'); sfx('coin'); } break;
      case 'won': this.#banner('VICTORY', '', 'victory', 1300); sfx('victory'); await sleep(1000 * sp); break;
      case 'end':
        this.ending = f.result;
        sfx(f.result);
        setTimeout(() => { this.ending = null; }, 3500);
        break;
    }
    if (wait > 0) await sleep(wait);
  }

  // ---------- DOM effects (imperative: cheap, no re-render) ----------

  #stage(): { el: HTMLElement; scale: number } | null {
    const el = this.els.get('stage');
    if (!el) return null;
    return { el, scale: el.getBoundingClientRect().width / 1920 || 1 };
  }

  /** Centre of a registered element in stage coordinates. */
  #center(key: string): { x: number; y: number } | null {
    const st = this.#stage();
    const el = this.els.get(key);
    if (!st || !el) return null;
    const s = st.el.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - s.left) / st.scale, y: (r.top + r.height / 2 - s.top) / st.scale };
  }

  float(key: string, text: string, kind: string, big = false): void {
    const st = this.#stage();
    const c = this.#center(key);
    if (!st || !c) return;
    const d = document.createElement('div');
    d.className = `fxfloat ${kind}${big ? ' big' : ''}`;
    d.textContent = text;
    const jx = (Math.random() - 0.5) * 70;
    d.style.left = `${c.x + jx}px`;
    d.style.top = `${c.y - 60}px`;
    st.el.appendChild(d);
    const motion = look.motion;
    const a = d.animate(motion
      ? [{ transform: 'translate(-50%, 0) scale(.6)', opacity: 0 }, { transform: 'translate(-50%, -30px) scale(1.15)', opacity: 1, offset: 0.15 }, { transform: 'translate(-50%, -110px) scale(1)', opacity: 0 }]
      : [{ transform: 'translate(-50%, 0)', opacity: 1 }, { transform: 'translate(-50%, 0)', opacity: 1, offset: 0.7 }, { transform: 'translate(-50%, 0)', opacity: 0 }],
    { duration: motion ? 1100 : 900, easing: 'ease-out' });
    a.onfinish = () => d.remove();
  }

  shake(key: string, px: number): void {
    if (!look.motion) return;
    const el = this.els.get(key);
    if (!el) return;
    el.animate([{ translate: '0 0' }, { translate: `${-px}px ${px / 3}px` }, { translate: `${px}px ${-px / 3}px` }, { translate: `${-px / 2}px 0` }, { translate: '0 0' }], { duration: 260, easing: 'ease-out' });
  }

  flash(key: string): void {
    const el = this.els.get(key);
    if (!el) return;
    el.animate([{ filter: 'brightness(2.2) saturate(.3)' }, { filter: 'none' }], { duration: look.motion ? 220 : 120 });
  }

  pop(key: string): void {
    if (!look.motion) return;
    this.els.get(key)?.animate([{ scale: '1' }, { scale: '1.06' }, { scale: '1' }], { duration: 220 });
  }

  lunge(key: string): void {
    if (!look.motion) return;
    this.els.get(key)?.animate([{ translate: '0 0' }, { translate: '-70px 10px', offset: 0.4 }, { translate: '0 0' }], { duration: 340, easing: 'ease-in-out' });
  }

  vignette(): void {
    const st = this.#stage();
    if (!st) return;
    const d = document.createElement('div');
    d.className = 'fxvignette';
    st.el.appendChild(d);
    d.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 450 }).onfinish = () => d.remove();
  }

  sparks(key: string, color: string): void {
    const st = this.#stage();
    const c = this.#center(key);
    if (!st || !c) return;
    for (let i = 0; i < 10; i++) {
      const d = document.createElement('div');
      d.className = 'fxspark';
      d.style.background = color;
      d.style.left = `${c.x}px`; d.style.top = `${c.y}px`;
      st.el.appendChild(d);
      const ang = Math.random() * Math.PI * 2, dist = 60 + Math.random() * 90;
      d.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(.2)`, opacity: 0 }],
        { duration: 450 + Math.random() * 250, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => d.remove();
    }
  }

  flyCard(name: string, type: string, target: number | null): void {
    const st = this.#stage();
    if (!st) return;
    const from = this.#center('hand') ?? { x: 960, y: 900 };
    const to = (target !== null ? this.#center(`m${target}`) : null) ?? { x: 1100, y: 420 };
    const d = document.createElement('div');
    d.className = `fxcard ${type}`;
    d.textContent = name;
    d.style.left = `${from.x}px`; d.style.top = `${from.y}px`;
    st.el.appendChild(d);
    const dx = to.x - from.x, dy = to.y - from.y;
    const frames = look.motion
      ? [{ transform: 'translate(-50%,-50%) scale(1) rotate(0)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx * 0.6}px), calc(-50% + ${dy * 0.6}px)) scale(.8) rotate(-6deg)`, opacity: 1, offset: 0.6 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.3) rotate(8deg)`, opacity: 0 }]
      : [{ transform: 'translate(-50%,-50%)', opacity: 1 }, { transform: 'translate(-50%,-50%)', opacity: 0 }];
    d.animate(frames, { duration: look.motion ? 380 : 250, easing: 'ease-in' }).onfinish = () => d.remove();
  }
}

export const fx = new FxPlayer();

/** Svelte action: register an element as an FX target (`use:fxEl={'player'}`, `use:fxEl={'m' + uid}`). */
export function fxEl(node: HTMLElement, key: string) {
  let k = key;
  fx.els.set(k, node);
  return {
    update(nk: string) { if (fx.els.get(k) === node) fx.els.delete(k); k = nk; fx.els.set(k, node); },
    destroy() { if (fx.els.get(k) === node) fx.els.delete(k); },
  };
}

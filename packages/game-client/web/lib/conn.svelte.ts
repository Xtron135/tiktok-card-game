/**
 * WebSocket client for the Live Runtime (@tcg/protocol v1): subscribe to topics, keep the latest snapshot
 * of each in reactive state, send commands and wait for their result. Reconnects automatically.
 * One Connection per page: the game view, the control panel and each overlay subscribe to what they show.
 */
import type { GameView, LogEntry, QueueView } from '../../../runtime/src/view.ts';
import type { BoardView } from '../../../runtime/src/leaderboard.ts';
import type { TikTokView } from '../../../runtime/src/tiktok.ts';
import type { GiftAlert } from '../../../runtime/src/session.ts';
import type { RulesView } from '../../../runtime/src/rules-view.ts';
import type { FxBatch } from '../../../runtime/src/fx.ts';
import type { VisualView } from '../../../runtime/src/visual.ts';

const V = 1;
type Pending = { resolve: (r: { ok: boolean; error?: string }) => void };

export type SuperAttackView = { enabled: boolean; threshold: number; count: number; armed: boolean; bursts: number };
export type TikTokConnView = Partial<TikTokView> & { available: boolean; savedUsername: string; savedKey: boolean; state: string; message: string };
export type SimGift = { id: string; name: string; coinValue: number; streakable?: boolean };
export type SimViewer = { id: string; uniqueId?: string; nickname: string };
export type Health = {
  ok: boolean; difficulty: string; difficulties: string[]; gifts: SimGift[]; viewers: SimViewer[];
  overlays: { path: string; name: string; size: string }[];
  characters: { id: string; name: string; description: string; maxHp: number }[];
};
export type { BoardView, GiftAlert, QueueView, LogEntry, GameView, RulesView, FxBatch, VisualView };

export class Connection {
  status = $state<'connecting' | 'online' | 'offline'>('connecting');
  /** Latest snapshot per topic. */
  data = $state<Record<string, unknown>>({});
  readonly topics: string[];
  #ws: WebSocket | null = null;
  #pending = new Map<string, Pending>();
  #seq = 0;
  #retry = 500;

  constructor(topics: string[]) { this.topics = topics; }

  get game(): GameView | null { return (this.data['game.state'] as GameView | undefined) ?? null; }
  get fx(): FxBatch[] { return (this.data['game.fx'] as FxBatch[] | undefined) ?? []; }
  get visual(): VisualView | null { return (this.data['settings.visual'] as VisualView | undefined) ?? null; }
  get log(): LogEntry[] { return (this.data['game.log'] as LogEntry[] | undefined) ?? []; }
  get health(): Health | null { return (this.data['runtime.health'] as Health | undefined) ?? null; }
  get difficulties(): string[] { return this.health?.difficulties ?? ['normal']; }
  get characters(): Health['characters'] { return this.health?.characters ?? []; }
  get superAttack(): SuperAttackView | null { return (this.data['queues.superAttack'] as SuperAttackView | undefined) ?? null; }
  get queue(): QueueView | null { return (this.data['queues.actions'] as QueueView | undefined) ?? null; }
  get tiktok(): TikTokConnView | null { return (this.data['connection.tiktok'] as TikTokConnView | undefined) ?? null; }
  get alerts(): GiftAlert[] { return (this.data['alerts.gift'] as GiftAlert[] | undefined) ?? []; }
  get rules(): RulesView | null { return (this.data['rules.gift'] as RulesView | undefined) ?? null; }
  board(scope: 'session' | 'daily' | 'alltime'): BoardView | null { return (this.data[`leaderboard.${scope}`] as BoardView | undefined) ?? null; }

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.#ws = ws;
    this.status = 'connecting';
    ws.onopen = () => {
      this.status = 'online';
      this.#retry = 500;
      ws.send(JSON.stringify({ v: V, t: 'subscribe', topics: this.topics }));
    };
    ws.onmessage = (ev) => {
      let m: any;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.t === 'snapshot' && typeof m.topic === 'string') {
        this.data[m.topic] = m.data;
      } else if (m.t === 'commandResult') {
        const p = this.#pending.get(m.id);
        if (p) { this.#pending.delete(m.id); p.resolve({ ok: m.ok, error: m.error }); }
      }
    };
    ws.onclose = () => {
      this.status = 'offline';
      for (const p of this.#pending.values()) p.resolve({ ok: false, error: 'Disconnected' });
      this.#pending.clear();
      setTimeout(() => this.connect(), this.#retry);
      this.#retry = Math.min(this.#retry * 2, 5000);
    };
  }

  command(name: string, args: unknown = {}): Promise<{ ok: boolean; error?: string }> {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, error: 'Not connected to the game runtime' });
    const id = `c${++this.#seq}`;
    return new Promise((resolve) => {
      this.#pending.set(id, { resolve });
      ws.send(JSON.stringify({ v: V, t: 'command', id, name, args }));
    });
  }

  /** Send an engine command (playCard, endTurn, selectNode...). */
  play(cmd: Record<string, unknown>) { return this.command('game.command', { cmd }); }
}

/** The game view's connection. */
export const conn = new Connection(['game.state', 'game.log', 'game.fx', 'settings.visual', 'runtime.health', 'queues.superAttack', 'queues.actions']);

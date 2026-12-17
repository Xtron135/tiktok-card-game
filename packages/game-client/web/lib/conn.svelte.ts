/**
 * WebSocket client for the Live Runtime (@tcg/protocol v1): subscribe to topics, keep the latest snapshot
 * of each in reactive state, send commands and wait for their result. Reconnects automatically.
 */
import type { GameView, LogEntry } from '../../../runtime/src/view.ts';

const V = 1;
type Pending = { resolve: (r: { ok: boolean; error?: string }) => void };

class Connection {
  status = $state<'connecting' | 'online' | 'offline'>('connecting');
  game = $state<GameView | null>(null);
  log = $state<LogEntry[]>([]);
  difficulties = $state<string[]>(['normal']);
  #ws: WebSocket | null = null;
  #pending = new Map<string, Pending>();
  #seq = 0;
  #retry = 500;

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.#ws = ws;
    this.status = 'connecting';
    ws.onopen = () => {
      this.status = 'online';
      this.#retry = 500;
      ws.send(JSON.stringify({ v: V, t: 'subscribe', topics: ['game.state', 'game.log', 'runtime.health'] }));
    };
    ws.onmessage = (ev) => {
      let m: any;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.t === 'snapshot') {
        if (m.topic === 'game.state') this.game = m.data as GameView;
        else if (m.topic === 'game.log') this.log = m.data as LogEntry[];
        else if (m.topic === 'runtime.health' && Array.isArray(m.data?.difficulties)) this.difficulties = m.data.difficulties;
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

export const conn = new Connection();

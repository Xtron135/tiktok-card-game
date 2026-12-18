/** Control panel state: its runtime connection plus a small toast for command errors. */
import { Connection } from '../lib/conn.svelte.ts';

export const c = new Connection([
  'game.state', 'game.log', 'runtime.health', 'queues.actions', 'queues.superAttack', 'connection.tiktok',
  'leaderboard.session', 'leaderboard.daily', 'leaderboard.alltime', 'alerts.gift', 'rules.gift', 'settings.visual',
]);

class Toast {
  text = $state('');
  error = $state(false);
  #t: ReturnType<typeof setTimeout> | null = null;
  show(text: string, error = false) {
    this.text = text; this.error = error;
    if (this.#t) clearTimeout(this.#t);
    this.#t = setTimeout(() => (this.text = ''), error ? 6000 : 2500);
  }
}
export const toast = new Toast();

/** Send a command; show its error (if any) as a toast. */
export async function cmd(name: string, args: unknown = {}, okText?: string): Promise<boolean> {
  const r = await c.command(name, args);
  if (!r.ok) toast.show(r.error ?? 'Failed', true);
  else if (okText) toast.show(okText);
  return r.ok;
}

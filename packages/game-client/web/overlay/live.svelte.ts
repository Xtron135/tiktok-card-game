/**
 * One shared runtime connection per overlay page, subscribed to the topics that page needs plus
 * `settings.visual` (theme + this overlay's design from the control panel's overlay designer).
 * `?preview=1` (designer preview) shows sample content when there is no real data.
 */
import { Connection } from '../lib/conn.svelte.ts';

export const preview = new URLSearchParams(location.search).has('preview');
export const overlayKey = document.body.dataset.overlay ?? '';
let current: Connection | null = null;

export function liveConnection(topics: string[]): Connection {
  if (current) return current;
  const c = new Connection([...topics, 'settings.visual']);
  c.connect();
  current = c;
  return c;
}

/** The page's connection (for Stage: theme + overlay style). */
export const pageConnection = (): Connection | null => current;

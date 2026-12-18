/** One shared runtime connection per overlay page, subscribed to the topics that page needs. */
import { Connection } from '../lib/conn.svelte.ts';

export function liveConnection(topics: string[]): Connection {
  const c = new Connection(topics);
  c.connect();
  return c;
}

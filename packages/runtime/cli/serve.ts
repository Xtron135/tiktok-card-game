/**
 * Start the Live Runtime: game engine + local web server.
 *   node packages/runtime/cli/serve.ts [--project examples/starter-project] [--difficulty normal] [--seed abc] [--port 7420]
 * Open http://127.0.0.1:7420/game.html in a browser (or as a LIVE Studio Link source).
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { parseRuleSet } from '@tcg/gift-pipeline';
import { JsonlJournal } from '@tcg/gift-pipeline/node';
import { SystemClock } from '@tcg/shared';
import { LiveSession } from '../src/session.ts';
import { startServer } from '../src/server.ts';

const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };

async function main(): Promise<void> {
  const dir = resolve(arg('project', 'examples/starter-project'));
  const loaded = await loadContentFromDir(dir);
  if (!loaded.ok) { console.error(loaded.error); process.exit(1); }
  const rs = parseRuleSet(JSON.parse(readFileSync(join(dir, 'live', 'gift_rules.json'), 'utf8')));
  if (!rs.ok) { for (const i of rs.issues) console.error(`gift_rules.json ${i.path}: ${i.message}`); process.exit(1); }
  const staticDir = resolve(arg('static', 'packages/game-client/dist'));
  if (!existsSync(join(staticDir, 'game.html'))) { console.error(`Game client not built (${staticDir}). Run: run.bat game (it builds first).`); process.exit(1); }
  const clock = new SystemClock();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const journal = new JsonlJournal(resolve('userdata', 'sessions', stamp, 'pipeline.jsonl'), clock);
  const session = new LiveSession({ content: loaded.value, rules: rs.value, clock, journal, difficulty: arg('difficulty', 'normal'), seed: process.argv.includes('--seed') ? arg('seed', '') : undefined });
  session.start();
  const srv = await startServer({ session, staticDir, port: Number(arg('port', '7420')) });
  console.log('');
  console.log(`  Game view:  ${srv.url}/game.html`);
  console.log('  (open it in Edge/Chrome, or add it as a Link source in TikTok LIVE Studio)');
  console.log('  Press Ctrl+C to stop.');
  const stop = () => { session.stop(); journal.flush(); void srv.close().then(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => { console.error(e instanceof Error && 'code' in e && e.code === 'EADDRINUSE' ? 'Port 7420 is busy: is another copy (or the studio-check spike) still running?' : e); process.exit(1); });

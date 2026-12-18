/**
 * Start the Live Runtime: game engine + local web server.
 *   node packages/runtime/cli/serve.ts [--project examples/starter-project] [--difficulty normal] [--character id] [--seed abc] [--port 7420]
 * Open http://127.0.0.1:7420/game.html (play) and /control.html (control panel) in a browser.
 */
import { readFileSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { parseRuleSet } from '@tcg/gift-pipeline';
import { JsonlJournal } from '@tcg/gift-pipeline/node';
import { SystemClock } from '@tcg/shared';
import { LiveSession } from '../src/session.ts';
import { startServer } from '../src/server.ts';
import { Leaderboards } from '../src/leaderboard.ts';
import { LeaderboardFiles } from '../src/leaderboard-fs.ts';
import { SettingsStore } from '../src/settings.ts';
import { tiktokDriverFactory } from '../src/tiktok-connector.ts';
import { resolveLiveProject } from '../src/live-project.ts';
import { RuleSwitchFile } from '../src/rules-view.ts';

const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };

async function main(): Promise<void> {
  const userdata = resolve('userdata');
  const live = resolveLiveProject({ appRoot: process.cwd(), userdata, projectArg: process.argv.includes('--project') ? arg('project', '') : undefined });
  const dir = live.contentDir;
  const loaded = await loadContentFromDir(dir);
  if (!loaded.ok) { console.error(loaded.error); process.exit(1); }
  const rs = parseRuleSet(JSON.parse(readFileSync(join(dir, 'live', 'gift_rules.json'), 'utf8')));
  if (!rs.ok) { for (const i of rs.issues) console.error(`gift_rules.json ${i.path}: ${i.message}`); process.exit(1); }
  const staticDir = resolve(arg('static', 'packages/game-client/dist'));
  if (!existsSync(join(staticDir, 'game.html'))) { console.error(`Game client not built (${staticDir}). Run: run.bat game (it builds first).`); process.exit(1); }
  const clock = new SystemClock();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const journal = new JsonlJournal(join(userdata, 'sessions', stamp, 'pipeline.jsonl'), clock);
  const files = new LeaderboardFiles(userdata, stamp);
  const start = files.load(new Date());
  for (const w of start.warnings) console.warn(`  leaderboard: ${w} (use "Rebuild" in the control panel)`);
  const leaderboards = new Leaderboards({ sessionId: stamp, now: () => clock.wallClock(), persistence: files, alltime: start.alltime, daily: start.daily });
  const session = new LiveSession({
    content: loaded.value, rules: rs.value, clock, journal, leaderboards, readLedgers: () => files.readAllLedgers(),
    tiktokDriver: tiktokDriverFactory, tiktokSettings: new SettingsStore(userdata), ruleSwitches: new RuleSwitchFile(userdata, basename(live.sourceDir)),
    difficulty: arg('difficulty', 'normal'), character: process.argv.includes('--character') ? arg('character', '') : undefined, seed: process.argv.includes('--seed') ? arg('seed', '') : undefined });
  session.start();
  const srv = await startServer({ session, staticDir, port: Number(arg('port', '7420')), mediaDir: live.mediaDir });
  console.log('');
  console.log(`  Project:        ${live.sourceDir}${live.buildId ? `  (build ${live.buildId})` : ''}`);
  if (live.note) console.log(`  Note:           ${live.note}`);
  console.log(`  Game view:      ${srv.url}/game.html`);
  console.log(`  Control panel:  ${srv.url}/control.html   (gift simulator, queue, Super Attack, TikTok connect, overlay links)`);
  console.log('  Overlays:       see the control panel (each one is its own .html Link source for TikTok LIVE Studio)');
  console.log('  Press Ctrl+C to stop.');
  let stopping = false;
  const stop = () => {
    if (stopping) return; stopping = true;
    console.log('  Saving leaderboards...');
    void session.shutdown().catch(() => {}).then(() => { journal.flush(); return srv.close(); }).then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => { console.error(e instanceof Error && 'code' in e && e.code === 'EADDRINUSE' ? 'Port 7420 is busy: is another copy (or the studio-check spike) still running?' : e); process.exit(1); });

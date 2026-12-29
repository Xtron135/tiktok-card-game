/**
 * Start the Live Runtime: game engine + local web server.
 *   node packages/runtime/cli/serve.ts [--project examples/starter-project] [--difficulty normal] [--character id] [--seed abc] [--port 7420]
 * Open http://127.0.0.1:7420/game.html (play) and /control.html (control panel) in a browser.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { parseRuleSet } from '@tcg/gift-pipeline';
import { JsonlJournal } from '@tcg/gift-pipeline/node';
import { SystemClock } from '@tcg/shared';
import { lanLines, loadLanSettings } from '@tcg/shared/lan';
import { LiveSession } from '../src/session.ts';
import { startServer } from '../src/server.ts';
import { Leaderboards } from '../src/leaderboard.ts';
import { LeaderboardFiles } from '../src/leaderboard-fs.ts';
import { SettingsStore } from '../src/settings.ts';
import { tiktokDriverFactory } from '../src/tiktok-connector.ts';
import { buildIsStale, resolveLiveProject } from '../src/live-project.ts';
import { RuleSwitchFile } from '../src/rules-view.ts';
import { VisualFile } from '../src/visual.ts';
import { GiftIconFile } from '../src/gift-icons.ts';
import { GiftCatalogFile } from '../src/gift-catalog.ts';

const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };

async function main(): Promise<void> {
  const userdata = resolve('userdata');
  const projectArg = process.argv.includes('--project') ? arg('project', '') : undefined;
  let live = resolveLiveProject({ appRoot: process.cwd(), userdata, projectArg });
  // Saved changes in Studio (gift rules, cards, art...) go into the game automatically: rebuild when the
  // project's files are newer than its latest build (owner: "aku set 5 saat, game masih 10 saat").
  const isStarter = live.sourceDir === resolve('examples', 'starter-project');
  if (!isStarter && !process.argv.includes('--no-build') && buildIsStale(live.sourceDir)) {
    console.log(`  Project changed since its last build: building it for LIVE first...`);
    try {
      const { buildProject } = await import('../../studio/src/build.ts');
      const r = await buildProject(live.sourceDir);
      console.log(`  Built ${r.buildId} in ${r.ms} ms.`);
      live = resolveLiveProject({ appRoot: process.cwd(), userdata, projectArg });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`  ! Could not build the project (${msg}). Playing the OLD build: fix the problems in Studio (Build tab → Check project).`);
      live = { ...live, note: `Your latest changes are NOT in the game: the build failed (${msg}). Open Studio → Build → Check project.` };
    }
  }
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
    tiktokDriver: tiktokDriverFactory, tiktokSettings: new SettingsStore(userdata), ruleSwitches: new RuleSwitchFile(userdata, basename(live.sourceDir)), visual: new VisualFile(userdata), giftIcons: new GiftIconFile(userdata), giftCatalog: new GiftCatalogFile(userdata),
    difficulty: arg('difficulty', 'normal'), character: process.argv.includes('--character') ? arg('character', '') : undefined, seed: process.argv.includes('--seed') ? arg('seed', '') : undefined });
  session.start();
  void session.refreshGiftCatalog(); // in the background; offline = keep the saved list
  let stop: () => void = () => {};
  // "✎ Studio" button (game view / control panel): only works when started by the launcher (run.bat), which
  // starts the Studio after we exit.
  const onSwitch = process.send ? (to: 'studio') => { setTimeout(() => { process.send?.({ type: 'switch', to }); stop(); }, 100); return true; } : undefined;
  const giftIconDir = join(userdata, 'gift-icons'); // host's own gift pictures, linked as /gift-icons/<file>
  try { mkdirSync(giftIconDir, { recursive: true }); } catch { /* optional */ }
  const lan = await loadLanSettings(userdata);
  const srv = await startServer({ session, lan, staticDir, port: Number(arg('port', '7420')), mediaDir: live.mediaDir, giftIconDir, onSwitch });
  console.log('');
  console.log(`  Project:        ${live.sourceDir}${live.buildId ? `  (build ${live.buildId})` : ''}`);
  if (live.note) console.log(`  Note:           ${live.note}`);
  console.log(`  Game view:      ${srv.url}/game.html`);
  console.log(`  Control panel:  ${srv.url}/control.html   (gift simulator, queue, Super Attack, TikTok connect, overlay links)`);
  console.log('  Overlays:       see the control panel (each one is its own .html Link source for TikTok LIVE Studio)');
  for (const l of lanLines(lan, srv.port, ['/game.html', '/control.html'])) console.log(l);
  if (!process.send) console.log('  Press Ctrl+C to stop.');
  let stopping = false;
  stop = () => {
    if (stopping) return; stopping = true;
    console.log('  Saving leaderboards...');
    void session.shutdown().catch(() => {}).then(() => { journal.flush(); return srv.close(); }).then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('message', (m: unknown) => { if ((m as { type?: string } | null)?.type === 'stop') stop(); });
  process.send?.({ type: 'ready' });
}

main().catch((e) => { console.error(e instanceof Error && 'code' in e && e.code === 'EADDRINUSE' ? 'Port 7420 is busy: is another copy (or the studio-check spike) still running?' : e); process.exit(1); });

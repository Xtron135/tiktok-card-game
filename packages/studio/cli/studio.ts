/**
 * Start the Studio (Configuration Mode):  node packages/studio/cli/studio.ts [--port 7430]
 * Open http://127.0.0.1:7430/studio.html. Separate from the Live Runtime: you can run both, and editing here
 * never changes a running stream (Live only loads a build when it starts).
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lanLines, loadLanSettings } from '@tcg/shared/lan';
import { ProjectStore } from '../src/projects.ts';
import { startStudio } from '../src/server.ts';

const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };

async function main(): Promise<void> {
  const app = process.cwd();
  const staticDir = resolve(arg('static', 'packages/game-client/dist'));
  if (!existsSync(join(staticDir, 'studio.html'))) { console.error(`Studio page not built (${staticDir}). Run: run.bat studio (it builds first).`); process.exit(1); }
  const userdata = resolve('userdata');
  const store = new ProjectStore({ root: join(app, 'projects'), template: join(app, 'examples', 'starter-project'), trash: join(userdata, 'trash', 'projects') });
  let stop: () => void = () => {};
  // "▶ Play" button: only when started by the launcher (run.bat), which starts the game after we exit.
  const onSwitch = process.send ? (to: 'game') => { setTimeout(() => { process.send?.({ type: 'switch', to }); stop(); }, 100); return true; } : undefined;
  const lan = await loadLanSettings(userdata);
  const s = await startStudio({ store, lan, staticDir, userdata, port: Number(arg('port', '7430')), onSwitch });
  console.log('');
  console.log(`  Studio:    ${s.url}/studio.html`);
  console.log(`  Projects:  ${store.root}`);
  for (const l of lanLines(lan, s.port, ['/studio.html'])) console.log(l);
  if (!process.send) console.log('  Press Ctrl+C to stop. (The LIVE game is separate: run.bat game)');
  stop = () => { void s.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('message', (m: unknown) => { if ((m as { type?: string } | null)?.type === 'stop') stop(); });
  process.send?.({ type: 'ready' });
}

main().catch((e) => { console.error(e instanceof Error && 'code' in e && e.code === 'EADDRINUSE' ? 'Port 7430 is busy: is the Studio already running?' : e); process.exit(1); });

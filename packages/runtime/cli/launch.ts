/**
 * Play / Studio launcher (one terminal window for both, never both at once):
 *   node packages/runtime/cli/launch.ts --mode game|studio [--difficulty normal]
 *
 * Runs the game (Live Runtime) OR the Studio as a child process and switches between them when you press
 * "✎ Studio" in the game / control panel or "▶ Play" in the Studio (the child tells us over IPC, shuts down
 * cleanly and we start the other one). Keys in this window: G = game, S = Studio, O = open in browser,
 * Q or Ctrl+C = stop and go back to the run.bat menu (the window stays open).
 *
 * Ctrl+C: stdin is in raw mode, so Ctrl+C arrives here as a key instead of killing PowerShell (which closed
 * the whole window before). The child gets a clean "stop" so leaderboards are saved.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

type Mode = 'game' | 'studio';
const arg = (n: string, fb: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fb; };

const ROOT = process.cwd();
const SCRIPTS: Record<Mode, string> = { game: join('packages', 'runtime', 'cli', 'serve.ts'), studio: join('packages', 'studio', 'cli', 'studio.ts') };
const URLS: Record<Mode, string[]> = { game: ['http://127.0.0.1:7420/control.html', 'http://127.0.0.1:7420/game.html'], studio: ['http://127.0.0.1:7430/studio.html'] };

let mode: Mode = arg('mode', 'game') === 'studio' ? 'studio' : 'game';
const difficulty = arg('difficulty', '');
let child: ChildProcess | null = null;
let next: Mode | null = null;
let quitting = false;
/** Open the browser for the first start and for switches made with keys (a browser switch moves its own tab). */
let openOnStart = !process.argv.includes('--no-open');

function openUrls(urls: string[]): void {
  urls.forEach((u, i) => setTimeout(() => {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', u], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    else console.log(`  Open ${u}`);
  }, i * 700));
}

function help(): void {
  console.log('');
  console.log(`  ── ${mode === 'game' ? 'GAME is running' : 'STUDIO is running'} ──  keys: [G] game  [S] Studio  [O] open in browser  [Q]/Ctrl+C back to menu`);
  console.log(`  Switch from the browser too: "✎ Studio" in the game / control panel, "▶ Play" in the Studio.`);
}

function start(m: Mode): void {
  mode = m;
  next = null;
  const args = ['--disable-warning=ExperimentalWarning', SCRIPTS[m]];
  if (m === 'game' && difficulty) args.push('--difficulty', difficulty);
  console.log('');
  console.log(m === 'game' ? '  Starting the GAME...' : '  Starting the STUDIO...');
  // stdin ignored: the child must not touch the console mode (raw mode stays ours)
  const c = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, TCG_LAUNCHER: '1' } });
  child = c;
  let ready = false;
  c.on('message', (msg: unknown) => {
    const x = msg as { type?: string; to?: string } | null;
    if (x?.type === 'ready' && !ready) {
      ready = true;
      help();
      if (openOnStart) openUrls(URLS[m]);
      openOnStart = false;
    } else if (x?.type === 'switch' && (x.to === 'game' || x.to === 'studio')) {
      next = x.to;
      console.log(`  Switching to ${x.to === 'game' ? 'the GAME' : 'the STUDIO'}...`);
    }
  });
  c.on('exit', (code) => {
    child = null;
    if (quitting) { finish(0); return; }
    if (next) { start(next); return; }
    console.log(`  ${m === 'game' ? 'Game' : 'Studio'} stopped${code ? ` (exit code ${code})` : ''}.`);
    finish(code ?? 0);
  });
}

/** Ask the child to stop cleanly (saves leaderboards); force after 6 s. */
function stopChild(): void {
  const c = child;
  if (!c) return;
  try { c.send({ type: 'stop' }); } catch { c.kill(); }
  setTimeout(() => { if (child === c) c.kill(); }, 6000).unref();
}

function switchTo(m: Mode): void {
  if (!child) { start(m); return; }
  if (m === mode) { openUrls(URLS[m]); return; }
  next = m;
  openOnStart = true;
  console.log(`  Switching to ${m === 'game' ? 'the GAME' : 'the STUDIO'}...`);
  stopChild();
}

function finish(code: number): void {
  if (process.stdin.isTTY) { try { process.stdin.setRawMode(false); } catch { /* ignore */ } }
  process.stdin.pause();
  process.exit(code);
}

function quit(): void {
  if (quitting) { child?.kill(); finish(0); return; } // second Ctrl+C: don't wait
  quitting = true;
  console.log('  Stopping... (press Ctrl+C again to force)');
  if (child) stopChild(); else finish(0);
}

if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', (buf: Buffer) => {
    const k = buf.toString('utf8').toLowerCase();
    if (k === '\u0003' || k === 'q' || k === '\u001b') quit();
    else if (k === 'g') switchTo('game');
    else if (k === 's') switchTo('studio');
    else if (k === 'o') openUrls(URLS[mode]);
    else if (k === 'h' || k === '?') help();
  });
}
process.on('SIGINT', quit); // when not a TTY
start(mode);

// First-run environment check (master prompt §19 "first-run environment checks").
// Run: npm run doctor
import net from 'node:net';
import os from 'node:os';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_DIR, loadConfig } from './tiktok/config.mjs';

const results = [];
const ok = (name, detail) => results.push({ s: '✓', name, detail });
const warn = (name, detail) => results.push({ s: '!', name, detail });
const fail = (name, detail) => results.push({ s: '✗', name, detail });

// Node version
const major = Number(process.versions.node.split('.')[0]);
if (major === 24) ok('Node.js', `${process.version} (recommended LTS line)`);
else if (major >= 22) warn('Node.js', `${process.version} works, but the project pins Node 24 LTS. Install it from https://nodejs.org`);
else fail('Node.js', `${process.version} is too old. Install Node 24 LTS from https://nodejs.org`);

const plat = `${process.platform}-${process.arch}, ${os.cpus().length} CPU threads, ${(os.totalmem() / 1073741824).toFixed(1)} GB RAM`;
process.platform === 'win32' ? ok('Platform', plat) : warn('Platform', `${plat}. Only Windows 10/11 is supported.`);

// Dependencies load (catches missing native binaries for sharp)
for (const mod of ['tiktok-live-connector', 'ws', 'sharp']) {
  try {
    const m = await import(mod);
    const v = mod === 'sharp' ? `${m.default.versions.sharp} (libvips ${m.default.versions.vips})` : mod === 'tiktok-live-connector' ? m.VERSION : 'ok';
    ok(`module ${mod}`, v);
  } catch (e) {
    fail(`module ${mod}`, `cannot load: ${e.message.split('\n')[0]}. Run  npm ci  in the spikes folder.`);
  }
}

// Write permission for .local
try {
  await mkdir(LOCAL_DIR, { recursive: true });
  const p = path.join(LOCAL_DIR, '.write-test');
  await writeFile(p, 'x'); await rm(p);
  ok('write access', LOCAL_DIR);
} catch (e) { fail('write access', `${LOCAL_DIR}: ${e.message}`); }

// Local port for the overlay server
const port = Number(process.env.PORT) || 7420;
const free = await new Promise((res) => { const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(port, '127.0.0.1'); });
free ? ok('port', `${port} is free on 127.0.0.1`) : warn('port', `${port} is in use; the server will pick the next free port`);

// Internet reachability (TikTok + Euler sign server)
for (const [name, url] of [['tiktok.com', 'https://www.tiktok.com/'], ['Euler Stream', 'https://www.eulerstream.com/']]) {
  try {
    const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
    ok(`reach ${name}`, `HTTP ${r.status}`);
  } catch (e) { warn(`reach ${name}`, `not reachable (${e.cause?.code || e.name}). TikTok connection will fail until this works.`); }
}

// Setup state
const cfg = await loadConfig();
cfg.username ? ok('TikTok setup', `@${cfg.username}, Euler key ${cfg.eulerApiKey ? 'set' : 'not set (free tier)'}`) : warn('TikTok setup', 'not done yet. Run  npm run setup');

console.log('\n=== doctor ===');
for (const r of results) console.log(`${r.s} ${r.name.padEnd(28)} ${r.detail}`);
const failed = results.filter((r) => r.s === '✗').length;
console.log(failed ? `\n${failed} problem(s) must be fixed.` : '\nAll required checks passed.');
process.exit(failed ? 1 : 0);

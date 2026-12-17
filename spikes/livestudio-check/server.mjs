// Spike B: TikTok LIVE Studio capture check (proposal §14.3a, Phase 0).
// Serves a landscape game-view mock and a transparent overlay over HTTP, and pushes fake gift/queue
// events over WebSocket from 127.0.0.1. Answers: does the LIVE Studio Link source render transparency?
// can it open ws://127.0.0.1? what does the DOM/CSS renderer cost in CPU/GPU/RAM?
//
// Run: npm run studio-check   (optional: PORT=7420)

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { onStopKeys } from '../lib/keys.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const HOST = '127.0.0.1';
const START_PORT = Number(process.env.PORT) || 7420;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
// TikTok LIVE Studio's Link source only accepts URLs ending in .html, so every page is served by its .html name.
const ROUTES = { '/': 'index.html' };

async function handle(req, res) {
  const url = new URL(req.url, `http://${HOST}`);
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, clients: wss.clients.size, rssMB: +(process.memoryUsage().rss / 1048576).toFixed(1) }));
  }
  const file = ROUTES[url.pathname] || url.pathname.slice(1);
  const full = path.join(PUBLIC, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
  if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(full);
    res.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}
const server = http.createServer(handle);

const wss = new WebSocketServer({ noServer: true });
for (const srv of [server]) {
  srv.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
}
let seq = 0;
const broadcast = (msg) => {
  const s = JSON.stringify({ v: 1, seq: ++seq, ts: Date.now(), ...msg });
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
};
wss.on('connection', (ws, req) => {
  const who = new URL(req.url, `http://${HOST}`).searchParams.get('client') || 'unknown';
  console.log(`ws + ${who} (${wss.clients.size} clients)`);
  ws.send(JSON.stringify({ v: 1, t: 'hello', seq, serverRssMB: +(process.memoryUsage().rss / 1048576).toFixed(1) }));
  ws.on('message', (data) => {
    try {
      const m = JSON.parse(data);
      if (m.t === 'report') console.log(`report from ${who}:`, m.data);
    } catch { /* ignore */ }
  });
  ws.on('close', () => console.log(`ws - ${who}`));
});

// Fake gift traffic: bursts like a real LIVE (quiet, then streaks)
const VIEWERS = ['Viewer123', 'kak_ros', 'abg.gamer', 'NightOwl', 'si_comel', 'BossFan99'];
const GIFTS = [{ name: 'Rose', coins: 1 }, { name: 'Finger Heart', coins: 5 }, { name: 'Perfume', coins: 20 }, { name: 'Doughnut', coins: 30 }];
const ACTIONS = ['Deal {v} Damage', 'Add {v} Block', 'Heal {v} HP', 'Poison +{v}'];
let queue = 0;
setInterval(() => {
  if (Math.random() < 0.35) return;
  const user = VIEWERS[Math.floor(Math.random() * VIEWERS.length)];
  const gift = GIFTS[Math.floor(Math.random() * GIFTS.length)];
  const qty = Math.random() < 0.3 ? Math.ceil(Math.random() * 10) : 1;
  broadcast({ t: 'gift', data: { user, gift: gift.name, qty, coins: qty * gift.coins } });
  const v = qty * gift.coins;
  queue++;
  broadcast({ t: 'action', data: { id: seq, source: user, text: ACTIONS[Math.floor(Math.random() * ACTIONS.length)].replace('{v}', v), queue } });
  if (queue >= 10) { broadcast({ t: 'superAttack', data: { count: queue } }); queue = 0; }
}, 900);

function listen(port, tries = 10) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && tries > 0) { console.log(`port ${port} busy, trying ${port + 1}`); listen(port + 1, tries - 1); }
    else { console.error(e); process.exit(1); }
  });
  server.listen(port, HOST, () => {
    const base = `http://${HOST}:${port}`;
    console.log('\n=== TikTok LIVE Studio capture check ===');
    console.log(`Game view    (open in Chrome/Edge, window-capture it): ${base}/game.html`);
    console.log('LIVE Studio "Link" sources:');
    console.log(`  Queue panel        ${base}/queue.html          (options: ?max=6  ?meter=0)`);
    console.log(`  Super Attack popup ${base}/super-attack.html   (option: ?test=1 shows it every 5 s)`);
    console.log('\nFake gifts are sent every ~1 s. Press Q or Ctrl+C to stop and go back to the menu.\n');
  });
}
listen(START_PORT);

onStopKeys(() => {
  console.log('\nStopping server…');
  for (const c of wss.clients) c.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
});

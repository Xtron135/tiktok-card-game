/**
 * Local HTTP + WebSocket server for the game view, control panel and (Phase 5) overlays.
 * - Static files from the built client (packages/game-client/dist). Only `.html` pages (LIVE Studio Link source rule).
 * - WebSocket at /ws using the @tcg/protocol envelope: hello → subscribe → snapshot per topic, command → commandResult.
 * - Refuses WebSocket connections from web pages of other sites (Origin check).
 * - Binds to 127.0.0.1 only, unless `lan` is on: then other devices on the same network get in with the access code
 *   (see @tcg/shared/lan).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { PROTOCOL_VERSION, SeqCounter, TOPICS, parseClientMessage, type ServerMessage, type Topic } from '@tcg/protocol';
import { LanGuard, type LanSettings } from '@tcg/shared/lan';
import type { LiveSession } from './session.ts';
import { LOCAL_ICON_RE } from './gift-icons.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.gif': 'image/gif', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

export type ServerOptions = { session: LiveSession; staticDir: string; port?: number | undefined; /** Local network access; left out = this PC only. */ lan?: LanSettings | undefined; version?: string | undefined; /** Built project images, served at /media/. */ mediaDir?: string | null | undefined;
  /** Host's own gift icon files (userdata/gift-icons/), served at /gift-icons/. */ giftIconDir?: string | null | undefined;
  /** `app.switch` command ("✎ Studio" button): set when started by the launcher; returns false if not possible. */
  onSwitch?: ((to: 'studio') => boolean) | undefined };
export type RunningServer = { server: Server; port: number; url: string; close(): Promise<void> };

export async function startServer(o: ServerOptions): Promise<RunningServer> {
  const root = resolve(o.staticDir);
  const session = o.session;
  const seq = new SeqCounter();
  const subs = new Map<WebSocket, Set<Topic>>();

  const media = o.mediaDir ? resolve(o.mediaDir) : null;
  const icons = o.giftIconDir ? resolve(o.giftIconDir) : null;
  const guard = new LanGuard(o.lan);
  const server = createServer((req, res) => {
    void guard.handle(req, res).then((done) => (done ? undefined : serveStatic(session, root, req, res, media, icons)))
      .catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/ws' || guard.check(req) !== 'ok' || !guard.originOk(req)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  const snapshot = (topic: Topic, n: number): ServerMessage => ({ v: PROTOCOL_VERSION, t: 'snapshot', topic, seq: n, data: session.view(topic) });

  wss.on('connection', (ws) => {
    subs.set(ws, new Set());
    send(ws, { v: PROTOCOL_VERSION, t: 'hello', serverVersion: o.version ?? '0.5.0', buildId: 'dev', topics: [...TOPICS] });
    ws.on('message', (data) => {
      const msg = parseClientMessage(String(data));
      if (!msg) return;
      if (msg.t === 'subscribe' || msg.t === 'resync') {
        const topics = msg.t === 'subscribe' ? msg.topics : [msg.topic];
        for (const t of topics) { subs.get(ws)?.add(t); send(ws, snapshot(t, seq.current(t))); }
      } else if (msg.t === 'command') {
        let r: { ok: boolean; error?: string };
        try {
          if (msg.name === 'app.switch') r = o.onSwitch?.('studio') ? { ok: true } : { ok: false, error: 'Start the game with run.bat (menu Play) to switch to the Studio from here.' };
          else r = session.handle(msg.name, msg.args);
        } catch (e) { r = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
        send(ws, { v: PROTOCOL_VERSION, t: 'commandResult', id: msg.id, ok: r.ok, ...(r.error ? { error: r.error } : {}) });
      }
    });
    ws.on('close', () => subs.delete(ws));
    ws.on('error', () => subs.delete(ws));
  });

  const off = session.onChange((topics) => {
    for (const t of topics) {
      const watchers = [...subs].filter(([, s]) => s.has(t));
      if (!watchers.length) continue;
      const m = snapshot(t, seq.next(t));
      const text = JSON.stringify(m);
      for (const [ws] of watchers) if (ws.readyState === WebSocket.OPEN) ws.send(text);
    }
  });

  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(o.port ?? 7420, guard.bindHost, () => { server.off('error', fail); ok(); }); });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : (o.port ?? 7420);
  return {
    server, port, url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((ok) => { off(); for (const ws of subs.keys()) ws.terminate(); wss.close(); server.close(() => ok()); }),
  };
}

async function serveStatic(session: LiveSession, root: string, req: IncomingMessage, res: ServerResponse, media: string | null = null, icons: string | null = null): Promise<void> {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    let path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    if (path === '/') { res.writeHead(302, { location: '/control.html' }).end(); return; }
    if (path === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (path === '/api/health') { res.writeHead(200, { 'content-type': TYPES['.json']! }).end('{"ok":true}'); return; }
    if (path === '/api/gift-catalog') { res.writeHead(200, { 'content-type': TYPES['.json']!, 'cache-control': 'no-cache' }).end(req.method === 'HEAD' ? undefined : JSON.stringify(session.giftCatalog())); return; }
    if (path.startsWith('/media/')) {
      const name = path.slice(7);
      if (!media || !/^[A-Za-z0-9_.-]+\.webp$/.test(name)) { res.writeHead(404).end(); return; }
      const body = await readFile(join(media, name)).catch(() => null);
      if (!body) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES['.webp']!, 'cache-control': 'max-age=86400, immutable' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (path.startsWith('/gift-icons/')) {
      if (!icons || !LOCAL_ICON_RE.test(path)) { res.writeHead(404).end(); return; }
      const body = await readFile(join(icons, path.slice(12))).catch(() => null);
      if (!body) { res.writeHead(404).end(); return; }
      const ext = extname(path).toLowerCase();
      res.writeHead(200, { 'content-type': TYPES[ext === '.jpeg' ? '.jpg' : ext] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    path = normalize(path).replace(/^([/\\])+/, '');
    const file = join(root, path);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found. Pages: /game.html, /control.html, /overlay/*.html'); return; }
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': type, 'cache-control': extname(file) === '.html' ? 'no-cache' : 'max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    if (!res.headersSent) res.writeHead(500).end();
  }
}

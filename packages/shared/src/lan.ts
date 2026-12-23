/**
 * Local network (LAN) access for the game server (7420) and the Studio (7430).
 *  - This PC (127.0.0.1) never needs a code, so TikTok LIVE Studio links keep working.
 *  - Other devices must be on a private network address and type the 6-digit access code once per device. A cookie
 *    remembers them (cookies ignore the port, so one login covers the game and the Studio).
 *  - Host and Origin must name this PC, so a website you visit can't reach the servers through DNS tricks.
 * Settings: userdata/settings/lan.json (`run.bat lan` turns it on/off or makes a new code).
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { writeFileAtomic } from './fs-safe.ts';

export type LanSettings = { enabled: boolean; code: string; secret: string };

const COOKIE = 'tcg_lan';
const LOGIN_PATH = '/lan-login';
const WINDOW_MS = 10 * 60_000;
const MAX_PER_DEVICE = 10;
const MAX_TOTAL = 60;

const lanFile = (userdata: string) => join(userdata, 'settings', 'lan.json');
export const newLanCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Reads the settings; the first time (or if the file is damaged) creates them: ON, with a random code. */
export async function loadLanSettings(userdata: string): Promise<LanSettings> {
  try {
    const x = JSON.parse(readFileSync(lanFile(userdata), 'utf8')) as Partial<LanSettings>;
    if (typeof x.enabled === 'boolean' && /^\d{6}$/.test(x.code ?? '') && (x.secret ?? '').length >= 32) return x as LanSettings;
  } catch { /* missing or damaged */ }
  const s: LanSettings = { enabled: true, code: newLanCode(), secret: randomBytes(32).toString('hex') };
  await saveLanSettings(userdata, s);
  return s;
}
export async function saveLanSettings(userdata: string, s: LanSettings): Promise<void> {
  await writeFileAtomic(lanFile(userdata), JSON.stringify(s, null, 2) + '\n');
}

const bareIp = (a: string | undefined) => (a ?? '').replace(/^::ffff:/, '');
export function isLoopback(address: string | undefined): boolean {
  const a = bareIp(address);
  return a === '::1' || /^127(\.\d{1,3}){3}$/.test(a);
}
/** Home/office ranges, link-local, and 100.64/10 (Tailscale and similar). */
export function isPrivateAddress(address: string | undefined): boolean {
  const p = bareIp(address).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = p as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** This PC's IPv4 addresses for other devices, real adapters first (virtual ones only if there is nothing else). */
export function lanAddresses(nets: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const all = Object.entries(nets).flatMap(([name, list]) => (list ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal && isPrivateAddress(i.address) && !i.address.startsWith('169.254.'))
    .map((i) => ({ address: i.address, virtual: /vethernet|virtual|vmware|vmnet|vbox|wsl|docker|hyper-v|^br-|^veth/i.test(name) })));
  const real = all.filter((x) => !x.virtual);
  return (real.length ? real : all).map((x) => x.address);
}

/** Does this host name (from a Host or Origin header) mean this PC? */
function isThisPc(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || isLoopback(h)) return true;
  const me = hostname().toLowerCase();
  if ([me, `${me}.local`, `${me}.lan`, `${me}.home`].includes(h)) return true;
  return Object.values(networkInterfaces()).some((l) => l?.some((i) => i.address === h));
}
const hostOf = (url: string): string | null => { try { return new URL(url).hostname; } catch { return null; } };

export class LanGuard {
  readonly #s: LanSettings | null;
  readonly #now: () => number;
  #fails: { ip: string; at: number }[] = [];

  /** Without settings (or when off) only this PC gets in. */
  constructor(settings?: LanSettings | null, now: () => number = Date.now) {
    this.#s = settings?.enabled ? settings : null;
    this.#now = now;
  }

  get enabled(): boolean { return !!this.#s; }
  get bindHost(): string { return this.#s ? '0.0.0.0' : '127.0.0.1'; }

  /** The page that sent this request belongs to this PC (or sent no Origin, like LIVE Studio). */
  originOk(req: IncomingMessage): boolean {
    const o = req.headers.origin;
    if (!o || o === 'null') return true;
    const h = hostOf(o);
    return h !== null && isThisPc(h);
  }

  check(req: IncomingMessage): 'ok' | 'login' | 'forbidden' {
    const host = req.headers.host ? hostOf(`http://${req.headers.host}`) : null;
    if (req.headers.host && (host === null || !isThisPc(host))) return 'forbidden';
    const ip = req.socket.remoteAddress;
    if (isLoopback(ip)) return 'ok';
    if (!this.#s || !isPrivateAddress(ip)) return 'forbidden';
    const cookie = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
    return cookie && same(cookie.slice(COOKIE.length + 1), this.#token(this.#s)) ? 'ok' : 'login';
  }

  /** Call first for every HTTP request. True = already answered (refused, or the access code page). */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const r = this.check(req);
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (r === 'forbidden') { res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden'); return true; }
    if (path === LOGIN_PATH) { await this.#login(req, res, r === 'ok'); return true; }
    if (r === 'ok') return false;
    if (req.method === 'GET' && (path === '/' || path.endsWith('.html'))) page(res, 401, req.url ?? '/');
    else res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end('{"error":"Access code needed: reload this page."}');
    return true;
  }

  async #login(req: IncomingMessage, res: ServerResponse, already: boolean): Promise<void> {
    const s = this.#s;
    if (req.method !== 'POST' || already || !s) { res.writeHead(303, { location: '/' }).end(); return; }
    let text = '';
    for await (const c of req) {
      text += String(c);
      if (text.length > 4096) { res.writeHead(413, { connection: 'close' }).end(); return; }
    }
    const form = new URLSearchParams(text);
    const next = safeNext(form.get('next'));
    const ip = bareIp(req.socket.remoteAddress);
    const now = this.#now();
    this.#fails = this.#fails.filter((f) => now - f.at < WINDOW_MS);
    if (this.#fails.length >= MAX_TOTAL || this.#fails.filter((f) => f.ip === ip).length >= MAX_PER_DEVICE) {
      page(res, 429, next, 'Too many wrong codes. Wait 10 minutes and try again.');
      return;
    }
    if (!same((form.get('code') ?? '').replace(/\s/g, ''), s.code)) {
      this.#fails.push({ ip, at: now });
      page(res, 401, next, 'Wrong code. Check the run.bat window on the PC.');
      return;
    }
    res.writeHead(303, { location: next, 'set-cookie': `${COOKIE}=${this.#token(s)}; Path=/; Max-Age=15552000; HttpOnly; SameSite=Lax`, 'cache-control': 'no-store' }).end();
  }

  /** Depends on the code, so a new code signs every device out. */
  #token(s: LanSettings): string { return createHmac('sha256', s.secret).update(s.code).digest('hex'); }
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** Only paths on this server ("//site" and "/\site" would leave it). */
function safeNext(n: string | null): string { return n && /^\/(?![/\\])[\x21-\x7e]*$/.test(n) ? n : '/'; }

function page(res: ServerResponse, status: number, next: string, error = ''): void {
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Access code</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f14;color:#e8e6e3;font:18px "Segoe UI",system-ui,sans-serif}form{width:min(320px,88vw);text-align:center}h1{font-size:24px}p{color:#8b93a7;font-size:15px}.e{color:#ff8d8d}input,button{box-sizing:border-box;width:100%;padding:12px;border-radius:10px;border:1px solid #3a4f8a;font:inherit}input{background:#171b26;color:inherit;text-align:center;font-size:30px;letter-spacing:8px}button{margin-top:12px;background:#3a4f8a;color:#fff;font-weight:600}</style>
<form method="post" action="${LOGIN_PATH}"><h1>Access code</h1><p>Type the 6-digit code shown in the run.bat window on the PC.</p>${error ? `<p class="e">${esc(error)}</p>` : ''}
<input name="code" inputmode="numeric" autocomplete="off" maxlength="7" aria-label="Access code" autofocus required><input type="hidden" name="next" value="${esc(safeNext(next))}"><button>Open</button></form></html>`);
}

/** Lines for the run.bat window. */
export function lanLines(s: LanSettings, port: number, pages: string[]): string[] {
  if (!s.enabled) return ['  Other devices:  OFF (turn on with run.bat, menu 14)'];
  const ips = lanAddresses();
  if (!ips.length) return ['  Other devices:  no Wi-Fi / LAN connection found'];
  return [
    '  Other devices on the same Wi-Fi / LAN:',
    ...ips.flatMap((ip) => pages.map((p) => `                  http://${ip}:${port}${p}`)),
    `  Access code:    ${s.code}   (asked once per device; new code or OFF: run.bat, menu 14)`,
  ];
}

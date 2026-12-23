import { afterEach, describe, expect, it } from 'vitest';

import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanGuard, isLoopback, isPrivateAddress, lanAddresses, lanLines, loadLanSettings, saveLanSettings, type LanSettings } from '../src/lan.ts';

const S: LanSettings = { enabled: true, code: '123456', secret: 'x'.repeat(64) };
const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

/** Real HTTP server where the remote address is faked to look like another device. */
async function serve(guard: LanGuard, ip = '192.168.1.50') {
  const server = createServer((req, res) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: ip, configurable: true });
    void guard.handle(req, res).then((done) => { if (!done) res.end('INSIDE'); });
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  return (path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<{ status: number; text: string; headers: IncomingMessage['headers'] }>((ok, fail) => {
    const r = request({ port, host: '127.0.0.1', path, method: o.method ?? 'GET', headers: o.headers ?? {} }, (res) => {
      let text = ''; res.on('data', (d) => (text += d)); res.on('end', () => ok({ status: res.statusCode ?? 0, text, headers: res.headers }));
    });
    r.on('error', fail); r.end(o.body);
  });
}
const login = (code: string, next = '/game.html') => ({ method: 'POST', body: new URLSearchParams({ code, next }).toString() });

describe('LAN access', () => {
  it('address helpers', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('192.168.1.2')).toBe(false);
    for (const a of ['10.0.0.1', '172.16.0.1', '172.31.9.9', '192.168.0.5', '::ffff:192.168.0.5', '100.100.1.1']) expect(isPrivateAddress(a)).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:db8::1', '', undefined]) expect(isPrivateAddress(a)).toBe(false);
    const n = (address: string) => [{ address, family: 'IPv4', internal: false } as never];
    expect(lanAddresses({ 'vEthernet (WSL)': n('172.20.0.1'), 'Wi-Fi': n('192.168.1.20') })).toEqual(['192.168.1.20']);
    expect(lanAddresses({ 'vEthernet (WSL)': n('172.20.0.1') })).toEqual(['172.20.0.1']);
  });

  it('creates settings once, repairs a damaged file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcg-lan-'));
    const a = await loadLanSettings(dir);
    expect(a.enabled).toBe(true);
    expect(a.code).toMatch(/^\d{6}$/);
    expect(await loadLanSettings(dir)).toEqual(a);
    await saveLanSettings(dir, { ...a, enabled: false });
    expect((await loadLanSettings(dir)).enabled).toBe(false);
    expect(lanLines({ ...a, enabled: false }, 7420, ['/game.html'])[0]).toContain('OFF');
    writeFileSync(join(dir, 'settings', 'lan.json'), '{oops');
    expect((await loadLanSettings(dir)).code).toMatch(/^\d{6}$/);
  });

  it('this PC needs no code; other devices do; off = this PC only', async () => {
    const local = await serve(new LanGuard(S), '127.0.0.1');
    expect((await local('/game.html')).text).toBe('INSIDE');
    const off = new LanGuard({ ...S, enabled: false });
    expect(off.bindHost).toBe('127.0.0.1');
    expect((await (await serve(off))('/game.html')).status).toBe(403);
    expect((await (await serve(new LanGuard(S), '8.8.8.8'))('/game.html')).status).toBe(403);

    const go = await serve(new LanGuard(S));
    const p = await go('/game.html?x=1');
    expect(p.status).toBe(401);
    expect(p.text).toContain('value="/game.html?x=1"');
    expect((await go('/api/projects')).headers['content-type']).toContain('json');
    expect((await go('/lan-login', login('000000'))).status).toBe(401);
    const ok = await go('/lan-login', login('123 456'));
    expect(ok.status).toBe(303);
    expect(ok.headers.location).toBe('/game.html');
    const cookie = ok.headers['set-cookie']![0]!.split(';')[0]!;
    expect((await go('/api/projects', { headers: { cookie: `a=b; ${cookie}` } })).text).toBe('INSIDE');
    // a new code signs the device out
    expect((await (await serve(new LanGuard({ ...S, code: '654321' })))('/game.html', { headers: { cookie } })).status).toBe(401);
  });

  it('never redirects to another site and escapes the page', async () => {
    const go = await serve(new LanGuard(S));
    for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example', '/a\r\nb']) expect((await go('/lan-login', login('123456', next))).headers.location).toBe('/');
    expect((await go('/lan-login', login('1', '/"><script>'))).text).not.toContain('<script>');
  });

  it('blocks guessing for a while', async () => {
    let t = 0;
    const go = await serve(new LanGuard(S, () => t));
    for (let i = 0; i < 10; i++) expect((await go('/lan-login', login('000000'))).status).toBe(401);
    expect((await go('/lan-login', login('123456'))).status).toBe(429);
    t = 10 * 60_000 + 1;
    expect((await go('/lan-login', login('123456'))).status).toBe(303);
  });

  it('refuses host names and origins that are not this PC, even from this PC', async () => {
    const g = new LanGuard(S);
    const go = await serve(g, '127.0.0.1');
    expect((await go('/game.html', { headers: { host: 'evil.example:7420' } })).status).toBe(403);
    expect((await go('/game.html', { headers: { host: 'localhost:7420' } })).status).toBe(200);
    const o = (origin?: string) => g.originOk({ headers: { origin } } as unknown as IncomingMessage);
    expect(o()).toBe(true);
    expect(o('http://127.0.0.1:7420')).toBe(true);
    expect(o('http://localhost:5173')).toBe(true);
    expect(o('https://evil.example')).toBe(false);
    expect(o('http://127.evil.example')).toBe(false);
  });
});

/**
 * Local TikTok connection settings: userdata/settings/tiktok.json (git-ignored, never inside a project).
 * The optional Euler Stream API key is encrypted with Windows DPAPI (CurrentUser scope), so only this Windows
 * account on this PC can read it back (proposal §9.2: never store the key in project files).
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '@tcg/shared';

export type TikTokSettings = { username: string; eulerKey: string | undefined };
type Stored = { username?: string; eulerKey?: { dpapi?: string; plain?: string } | null; savedAt?: string };

function ps(script: string, secret: string): Promise<string> {
  return new Promise((ok, fail) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, TCG_SECRET: secret }, windowsHide: true, timeout: 15_000 }, (e, out) => (e ? fail(e) : ok(String(out).trim())));
  });
}
const PROTECT = "Add-Type -AssemblyName System.Security; $b=[Text.Encoding]::UTF8.GetBytes($env:TCG_SECRET); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String($env:TCG_SECRET); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

export class SettingsStore {
  readonly file: string;
  readonly #win: boolean;
  constructor(userdata: string, platform: string = process.platform) {
    this.file = join(userdata, 'settings', 'tiktok.json');
    this.#win = platform === 'win32';
  }

  #read(): Stored {
    if (!existsSync(this.file)) return {};
    try { return JSON.parse(readFileSync(this.file, 'utf8')) as Stored; } catch { return {}; }
  }

  /** Username + whether a key is saved (never returns the key itself). */
  peek(): { username: string; keySet: boolean } {
    const s = this.#read();
    return { username: s.username ?? '', keySet: !!(s.eulerKey?.dpapi || s.eulerKey?.plain) };
  }

  async load(): Promise<TikTokSettings> {
    const s = this.#read();
    let key: string | undefined;
    if (s.eulerKey?.dpapi && this.#win) { try { key = await ps(UNPROTECT, s.eulerKey.dpapi); } catch { key = undefined; } }
    else if (s.eulerKey?.plain) key = s.eulerKey.plain;
    return { username: s.username ?? '', eulerKey: key || undefined };
  }

  /** `eulerKey`: string = set, '' = remove, undefined = keep the saved one. */
  async save(username: string, eulerKey: string | undefined): Promise<void> {
    const cur = this.#read();
    let stored = cur.eulerKey ?? null;
    if (eulerKey === '') stored = null;
    else if (eulerKey) stored = this.#win ? { dpapi: await ps(PROTECT, eulerKey) } : { plain: eulerKey };
    const out: Stored = { username, eulerKey: stored, savedAt: new Date().toISOString() };
    await writeFileAtomic(this.file, JSON.stringify(out, null, 2) + '\n');
  }
}

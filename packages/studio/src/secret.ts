/**
 * Small secret store for local keys (same approach as the runtime's TikTok settings): Windows DPAPI, CurrentUser
 * scope, so only this Windows account on this PC can read it back. Never inside a project folder.
 * Off Windows (tests/dev only) the value is kept as plain text.
 */
import { execFile } from 'node:child_process';

export type StoredSecret = { dpapi?: string; plain?: string } | null | undefined;

function ps(script: string, secret: string): Promise<string> {
  return new Promise((ok, fail) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, TCG_SECRET: secret }, windowsHide: true, timeout: 15_000 }, (e, out) => (e ? fail(e) : ok(String(out).trim())));
  });
}
const PROTECT = "Add-Type -AssemblyName System.Security; $b=[Text.Encoding]::UTF8.GetBytes($env:TCG_SECRET); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String($env:TCG_SECRET); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

export async function protect(value: string, platform: string = process.platform): Promise<StoredSecret> {
  return platform === 'win32' ? { dpapi: await ps(PROTECT, value) } : { plain: value };
}
export async function unprotect(s: StoredSecret, platform: string = process.platform): Promise<string | undefined> {
  if (s?.dpapi && platform === 'win32') { try { return (await ps(UNPROTECT, s.dpapi)) || undefined; } catch { return undefined; } }
  return s?.plain || undefined;
}
export const hasSecret = (s: StoredSecret) => !!(s?.dpapi || s?.plain);

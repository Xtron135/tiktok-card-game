// Spike-only local config. Stored in spikes/.local/ (git-ignored).
// The real app will keep the Euler API key in the OS credential store, never in project files (proposal §9.2).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const SPIKES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LOCAL_DIR = path.join(SPIKES_DIR, '.local');
export const CONFIG_PATH = path.join(LOCAL_DIR, 'tiktok.json');

/** Accepts "name", "@name" or "https://www.tiktok.com/@name/live". Returns '' if invalid. */
export function normalizeUsername(input) {
  let s = String(input || '').trim();
  const m = s.match(/tiktok\.com\/@([^/?#]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@/, '').trim();
  return /^[A-Za-z0-9._]{2,24}$/.test(s) ? s : '';
}

export async function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(await readFile(CONFIG_PATH, 'utf8')); } catch { /* not set up yet */ }
  // Environment variables override the file (handy for one-off runs)
  if (process.env.TIKTOK_USERNAME) cfg.username = normalizeUsername(process.env.TIKTOK_USERNAME);
  if (process.env.EULER_API_KEY) cfg.eulerApiKey = process.env.EULER_API_KEY;
  return cfg;
}

export async function saveConfig(cfg) {
  await mkdir(LOCAL_DIR, { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

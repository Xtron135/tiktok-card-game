// Setup wizard: TikTok username (required) + Euler Stream API key (optional).
// Run: npm run setup
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadConfig, saveConfig, normalizeUsername, CONFIG_PATH } from './config.mjs';

const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
/** Works for interactive terminals and piped input alike. */
async function ask(q) { stdout.write(q); const r = await lines.next(); return r.done ? '' : r.value; }
const current = await loadConfig();

console.log('\n=== TikTok LIVE connection setup (spike) ===\n');
console.log('Connection is read-only and anonymous: NO TikTok password or login is needed or asked for.');
console.log('Signing goes through Euler Stream (third-party, not TikTok). Free tier works without a key, with rate limits.\n');

let username = '';
for (let tries = 0; !username; tries++) {
  if (tries >= 5) { console.error('Giving up.'); process.exit(1); }
  const hint = current.username ? ` [${current.username}]` : '';
  const answer = (await ask(`1) TikTok username to listen to (e.g. @yourname)${hint}: `)).trim();
  username = answer ? normalizeUsername(answer) : (current.username || '');
  if (!username) console.log('   ✗ Not a valid TikTok username. Use letters, numbers, "." or "_" (2-24 chars).');
}

console.log('\n2) Euler Stream API key (OPTIONAL). Press Enter to skip and use the free tier.');
console.log('   Only needed if you see "rate limit" errors. Get one at https://www.eulerstream.com');
const keyHint = current.eulerApiKey ? ' [keep existing key: press Enter, type "none" to remove]' : '';
const keyAnswer = (await ask(`   API key${keyHint}: `)).trim();
let eulerApiKey = current.eulerApiKey || '';
if (keyAnswer.toLowerCase() === 'none') eulerApiKey = '';
else if (keyAnswer) eulerApiKey = keyAnswer;

rl.close();
await saveConfig({ username, eulerApiKey: eulerApiKey || undefined, savedAt: new Date().toISOString() });

console.log(`\n✓ Saved to ${CONFIG_PATH}`);
console.log(`  username: @${username}`);
console.log(`  Euler key: ${eulerApiKey ? 'set (' + eulerApiKey.slice(0, 4) + '…)' : 'not set (free tier)'}`);
console.log('\nNext: go LIVE on TikTok, then run  npm run tiktok\n');

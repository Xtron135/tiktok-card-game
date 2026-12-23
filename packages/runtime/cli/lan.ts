/**
 * Local network access settings:  node packages/runtime/cli/lan.ts [--on | --off | --new-code]   (run.bat lan, menu 14)
 * Used by the game and the Studio the next time they start.
 */
import { resolve } from 'node:path';
import { lanAddresses, loadLanSettings, newLanCode, saveLanSettings } from '@tcg/shared/lan';

const userdata = resolve('userdata');
const has = (f: string) => process.argv.includes(`--${f}`);
const s = await loadLanSettings(userdata);
const before = JSON.stringify(s);
if (has('on')) s.enabled = true;
if (has('off')) s.enabled = false;
if (has('new-code')) s.code = newLanCode();
const changed = JSON.stringify(s) !== before;
if (changed) await saveLanSettings(userdata, s);

console.log('');
console.log(`  Local network access: ${s.enabled ? 'ON' : 'OFF (only this PC)'}`);
if (s.enabled) {
  console.log(`  Access code:          ${s.code}`);
  for (const ip of lanAddresses()) console.log(`  Game http://${ip}:7420   Studio http://${ip}:7430`);
}
if (changed) console.log('  Saved. If the game or Studio is running, restart it to apply.');

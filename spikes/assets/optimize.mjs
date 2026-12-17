// Spike C: asset pipeline with sharp (proposal §6.2).
// Makes "live" and "thumb" WebP variants and reports sizes, time and decoded-memory estimates.
//
// Run: npm run assets                         (generates a 2048x2048 test image first)
//      npm run assets -- path/to/art.png ...  (your own PNG/JPG/WebP/GIF/SVG files)

import sharp from 'sharp';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_DIR } from '../tiktok/config.mjs';

const OUT = path.join(LOCAL_DIR, 'assets-out');
await mkdir(OUT, { recursive: true });

const VARIANTS = [
  { name: 'live', maxSize: 512, quality: 80 },  // card art in Live Mode
  { name: 'thumb', maxSize: 256, quality: 70 }, // asset browser
];

let inputs = process.argv.slice(2);
if (inputs.length === 0) {
  const test = path.join(OUT, 'test-2048.png');
  // Busy gradient + shapes so compression numbers are realistic-ish
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048">
    <defs><radialGradient id="g"><stop offset="0" stop-color="#ffcc66"/><stop offset="1" stop-color="#3b1f5a"/></radialGradient></defs>
    <rect width="2048" height="2048" fill="url(#g)"/>
    ${Array.from({ length: 120 }, (_, i) => `<circle cx="${(i * 389) % 2048}" cy="${(i * 211) % 2048}" r="${20 + (i % 9) * 12}" fill="hsl(${(i * 47) % 360},70%,55%)" fill-opacity=".7"/>`).join('')}
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(test);
  console.log(`(no input given, generated ${test})`);
  inputs = [test];
}

const report = [];
for (const file of inputs) {
  const t0 = performance.now();
  const meta = await sharp(file, { animated: true }).metadata();
  const srcBytes = (await stat(file)).size;
  const frames = meta.pages || 1;
  const row = {
    file: path.basename(file), format: meta.format, width: meta.width, height: meta.pageHeight || meta.height, frames,
    sourceKB: +(srcBytes / 1024).toFixed(1),
    sourceDecodedMB: +((meta.width * (meta.pageHeight || meta.height) * 4 * frames) / 1048576).toFixed(1),
    variants: [],
  };
  for (const v of VARIANTS) {
    const out = path.join(OUT, `${path.parse(file).name}.${v.name}.webp`);
    const info = await sharp(file, { animated: frames > 1 })
      .resize({ width: v.maxSize, height: v.maxSize, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: v.quality, effort: 4 })
      .toFile(out);
    row.variants.push({
      name: v.name, width: info.width, height: info.height, kB: +(info.size / 1024).toFixed(1),
      decodedMB: +((info.width * info.height * 4 * frames) / 1048576).toFixed(2),
    });
  }
  row.ms = Math.round(performance.now() - t0);
  report.push(row);
  console.log(`\n${row.file}: ${row.width}x${row.height} ${row.format}${frames > 1 ? `, ${frames} frames` : ''}, ${row.sourceKB} KB on disk, ~${row.sourceDecodedMB} MB decoded`);
  for (const v of row.variants) console.log(`  → ${v.name}: ${v.width}x${v.height}, ${v.kB} KB, ~${v.decodedMB} MB decoded`);
  console.log(`  time: ${row.ms} ms`);
}

const summary = { node: process.version, platform: `${process.platform}-${process.arch}`, sharp: sharp.versions, report };
await writeFile(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2));
console.log(`\nsharp/libvips: ${sharp.versions.sharp}/${sharp.versions.vips} on ${summary.platform}. Output + report.json in ${OUT}`);

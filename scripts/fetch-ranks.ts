// Downloads the Dota medal icons into public/ranks so production never hotlinks an external CDN.
// Usage: npm run fetch:ranks [-- --force]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const CDN = 'https://www.opendota.com/assets/images/dota2/rank_icons/rank_icon_';
const OUT = fileURLToPath(new URL('../public/ranks/', import.meta.url));
// The table shows them at 18 px; 64 px keeps them sharp on high-density screens without growing the repo.
const SIZE = 64;
const force = process.argv.includes('--force');
const TIERS = [1, 2, 3, 4, 5, 6, 7, 8];

mkdirSync(OUT, { recursive: true });

let downloaded = 0;
const failed: string[] = [];
for (const tier of TIERS) {
  const file = `${OUT}rank-${tier}.png`;
  if (!force && existsSync(file)) continue;
  try {
    const res = await fetch(`${CDN}${tier}.png`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const png = await sharp(Buffer.from(await res.arrayBuffer())).resize(SIZE, SIZE).png({ compressionLevel: 9 }).toBuffer();
    writeFileSync(file, png);
    downloaded += 1;
  } catch (error) {
    failed.push(`tier ${tier} (${(error as Error).message})`);
  }
}
console.log(`Downloaded ${downloaded} medal icons, ${failed.length} failed.`);
if (failed.length > 0) {
  console.error(failed.join('\n'));
  process.exit(1);
}

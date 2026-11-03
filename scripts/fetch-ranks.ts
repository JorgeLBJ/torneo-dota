// Downloads the Dota medal icons and star strips into public/ranks so production never hotlinks an
// external CDN. The tier medal and its stars are separate assets in the game, so they are combined on screen.
// Usage: npm run fetch:ranks [-- --force]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const CDN = 'https://www.opendota.com/assets/images/dota2/rank_icons/rank_icon_';
const STAR_CDN = 'https://cdn.stratz.com/images/dota2/seasonal_rank/star_';
const OUT = fileURLToPath(new URL('../public/ranks/', import.meta.url));
// The table shows them at 18 px; 64 px keeps them sharp on high-density screens without growing the repo.
const SIZE = 64;
const force = process.argv.includes('--force');
const TIERS = [1, 2, 3, 4, 5, 6, 7, 8];
// star_N is a strip with exactly N gold stars on a mostly empty canvas; trim() keeps just the stars.
const STARS = [1, 2, 3, 4, 5];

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
for (const stars of STARS) {
  const file = `${OUT}stars-${stars}.png`;
  if (!force && existsSync(file)) continue;
  try {
    const res = await fetch(`${STAR_CDN}${stars}.png`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const png = await sharp(Buffer.from(await res.arrayBuffer()))
      .trim()
      .resize({ height: 24 })
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(file, png);
    downloaded += 1;
  } catch (error) {
    failed.push(`stars ${stars} (${(error as Error).message})`);
  }
}
console.log(`Downloaded ${downloaded} rank files, ${failed.length} failed.`);
if (failed.length > 0) {
  console.error(failed.join('\n'));
  process.exit(1);
}

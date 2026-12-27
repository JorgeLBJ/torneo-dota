// Renders the picture at the top of every email (1120x340 JPEG, shown at 560x170) with Chromium.
// Usage: npm run render:mail   (needs Chrome installed, or CHROME_PATH=/path/to/chrome; the font comes from Google Fonts)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const IMG_DIR = fileURLToPath(new URL('../public/img/', import.meta.url));
// Inlined as a data URL: a page set from a string cannot load file:// images.
const HERO_BG = `data:image/jpeg;base64,${readFileSync(`${IMG_DIR}hero-bg.jpg`).toString('base64')}`;
const SIZE = { width: 560, height: 170 };
/** It travels inside every message, so it has to stay light. */
const MAX_BYTES = 60 * 1024;

const HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cinzel:wght@800&display=swap">
<style>
  html, body { margin: 0; background: #07080a; }
  .head { position: relative; isolation: isolate; width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; display: grid; place-content: end start; }
  .head::before { content: ""; position: absolute; inset: 0; z-index: -1;
    background: linear-gradient(0deg, rgba(7,8,10,.94), rgba(7,8,10,.1) 72%), url("${HERO_BG}") 46% 46% / 118%; }
  .head p { margin: 0 0 20px 32px; font: 800 30px/1 "Cinzel", serif; letter-spacing: .06em; text-transform: uppercase; color: #e8e4dc; }
  .head em { font-style: normal; color: #f0dcaa; }
</style></head><body><div class="head"><p>Torneos <em>Dota</em></p></div></body></html>`;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 2 });
  await page.setContent(HTML, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => document.fonts.check('800 20px Cinzel')))) throw new Error('Cinzel did not load (offline?): refusing to render with a fallback font');

  let quality = 85;
  let jpeg = await page.screenshot({ type: 'jpeg', quality });
  while (jpeg.length > MAX_BYTES && quality > 40) jpeg = await page.screenshot({ type: 'jpeg', quality: (quality -= 5) });
  writeFileSync(`${IMG_DIR}mail-head.jpg`, jpeg);
  console.log(`mail-head.jpg: ${SIZE.width * 2}x${SIZE.height * 2}, quality ${quality}, ${(jpeg.length / 1024).toFixed(0)} KB`);
} finally {
  await browser.close();
}

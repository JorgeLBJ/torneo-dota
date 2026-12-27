import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';

const squeeze = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>()])\s*/g, '$1').trim();
const sheet = (file: string): string => squeeze(readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'));
/** What a stylesheet says for exactly this selector, outside media queries unless one is given. */
const rule = (css: string, selector: string, media = ''): string => {
  const blocks = [...css.matchAll(/@media([^{]*)\{((?:[^{}]*\{[^{}]*\})*)\}/g)];
  const source = media === '' ? blocks.reduce((rest, [all]) => rest.replace(all, ''), css) : blocks.filter(([, query]) => query!.includes(squeeze(media))).map(([, , body]) => body).join('');
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, list]) => list!.split(',').includes(squeeze(selector)))
    .map(([, , body]) => body)
    .join(';');
};
const em = (body: string, property: string): number => Number(body.match(new RegExp(`(?:^|;)${property}:(-?[\\d.]*\\.?\\d+)em`))?.[1] ?? 0);

const site = sheet('site.css');
const admin = sheet('admin.css');
const registrations = sheet('registrations.css');

describe('titles with accents', () => {
  it('keeps the accent of a capital inside the gradient that paints every title', () => {
    const h1 = rule(site, 'h1');
    expect(h1).toContain('background-clip:text');
    // Cinzel puts the accent of a capital 0.97em over the baseline, and the line box starts lower than that.
    expect(em(h1, 'padding-top')).toBeGreaterThanOrEqual(0.12);
    expect(em(h1, 'margin-top')).toBe(-em(h1, 'padding-top'));
    expect(em(h1, 'padding-bottom')).toBeGreaterThanOrEqual(0.06);
    expect(em(h1, 'margin-bottom')).toBe(-em(h1, 'padding-bottom'));
  });

  it('leaves room between the two lines of a long title', () => {
    expect(Number(rule(site, 'h1').match(/font:900 .*?\/([\d.]+) var/)?.[1])).toBeGreaterThanOrEqual(1.1);
  });

  it('does not cut the accents of the names that end in an ellipsis', () => {
    for (const name of ['.who strong', '.team strong', '.slot strong', '.pv .tc h3']) {
      const body = rule(site, name);
      expect(body, name).toContain('overflow:hidden');
      expect(em(body, 'padding-top'), name).toBeGreaterThanOrEqual(0.12);
      expect(em(body, 'margin-top'), name).toBe(-em(body, 'padding-top'));
    }
  });
});

describe('fields that show their whole value', () => {
  it('gives the IBAN the full width of its card, and only the IBAN', async () => {
    const t = await makeApp();
    const html = await (await t.get('/admin/medios-de-pago', await t.login())).text();
    expect(html.match(/<div class="f wide">\s*<label for="[^"]*"/g)?.map((tag) => tag.match(/for="([^"]*)"/)![1])).toEqual(['iban-account']);
    expect(rule(sheet('payment-methods.css'), '.account .fields .wide')).toContain('grid-column:1 / -1');
    t.db.close();
  });

  it('fits the closing date with its time and «p. m.» in the form of a new tournament', () => {
    expect(rule(registrations, '.signup .fields')).toMatch(/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\s?minmax\(2[3-9]\dpx,/);
    // The same date and time, in two fields, in «Configuración».
    expect(rule(registrations, '.pay-card .fields')).toMatch(/\)\s?minmax\(29\dpx,/);
    expect(rule(registrations, '.signup .fields>:last-child', '(max-width:1100px)')).toContain('grid-column:span 2');
  });
});

describe('the previa on a laptop', () => {
  it('never lets a team card grow past its column', () => {
    for (const card of ['.draft-team', '.draft-tcard']) expect(rule(admin, card), card).toContain('grid-template-columns:minmax(0,1fr)');
  });

  it('drops from three to two columns of teams when three do not fit', () => {
    expect(rule(admin, '.draft-tgrid')).toMatch(/grid-template-columns:repeat\(auto-fill,minmax\(max\(var\(--card\),/);
    expect(rule(admin, '.draft-tgrid.board')).toMatch(/--card:\d+px/);
  });

  it('keeps the buttons of the picker in sight on a short window: the grid of rounds is what shrinks', () => {
    expect(rule(admin, '.draft-picker')).toContain('flex:1 0 auto');
    expect(rule(admin, '.draft-pklist')).toMatch(/flex:1 1 \d+px/);
    expect(rule(admin, '.draft-gridcard')).toContain('flex:0 1 auto');
    expect(rule(admin, '.draft-gridcard .draft-gridwrap')).toContain('overflow:auto');
  });

  it('keeps the text of the disabled spin button readable with the pointer over it', () => {
    expect(rule(admin, '.draft-spinbtn:disabled:hover')).toBe(rule(admin, '.draft-spinbtn:disabled'));
    expect(rule(admin, '.draft-spinbtn:disabled:hover')).toContain('color:var(--muted)');
  });
});

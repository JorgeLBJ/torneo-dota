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
    const names = ['.who strong', '.team strong', '.slot strong', '.pv .tc h3', '.lr-team strong'].map((name) => [name, rule(site, name)] as const);
    const heads = ['.draft-rgrid thead th .tn', '.draft-rgrid thead th .tn .tl'].map((name) => [name, rule(admin, name)] as const);
    for (const [name, body] of [...names, ...heads]) {
      // A single long word of the live match is cut by its own class.
      expect(name === '.lr-team strong' ? rule(site, 'strong.fit.one') : body, name).toContain('overflow:hidden');
      expect(em(body, 'padding-top'), name).toBeGreaterThanOrEqual(0.12);
      expect(em(body, 'margin-top'), name).toBe(-em(body, 'padding-top'));
    }
  });
});

describe('fields that show their whole value', () => {
  it('gives the two fields of the IBAN the full width of their card, and only those', async () => {
    const t = await makeApp();
    const html = await (await t.get('/admin/medios-de-pago', await t.login())).text();
    expect(html.match(/<div class="f wide">\s*<label for="[^"]*"/g)?.map((tag) => tag.match(/for="([^"]*)"/)![1])).toEqual(['iban-account', 'iban-holder']);
    expect(rule(sheet('payment-methods.css'), '.account .fields .wide')).toContain('grid-column:1 / -1');
    // Next to the menu, two cards side by side are too narrow for it on a tablet.
    expect(rule(sheet('payment-methods.css'), '.accounts', '(max-width:900px)')).toContain('grid-template-columns:minmax(0,1fr)');
    t.db.close();
  });

  it('fits the closing date with its time and «p. m.» in the form of a new tournament', () => {
    expect(rule(registrations, '.signup .fields')).toMatch(/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\s?minmax\(2[3-9]\dpx,/);
    // The same date and time, in two fields, in «Configuración».
    expect(rule(registrations, '.pay-card .fields')).toMatch(/\)\s?minmax\(29\dpx,/);
    expect(rule(registrations, '.signup .fields>:last-child', '(max-width:1100px)')).toContain('grid-column:span 2');
  });

  it('puts the closing time under its date before either of them is cut', () => {
    expect(rule(registrations, '.pair-in')).toContain('flex-wrap:wrap');
    // 149 px show «09/01/2027» with its button and 129 px show «08:00 p. m.».
    expect(Number(rule(registrations, '.pair-in input').match(/flex:1 1 (\d+)px/)?.[1])).toBeGreaterThanOrEqual(129);
    expect(Number(rule(registrations, '.pair-in input[type=date]').match(/flex-basis:(\d+)px/)?.[1])).toBeGreaterThanOrEqual(149);
  });
});

describe('the previa on a laptop', () => {
  it('never lets a team card grow past its column', () => {
    for (const card of ['.draft-team', '.draft-tcard']) expect(rule(admin, card), card).toContain('grid-template-columns:minmax(0,1fr)');
  });

  it('takes away a column of teams when a card would cut the name of its captain', () => {
    expect(rule(admin, '.draft-tgrid')).toMatch(/grid-template-columns:repeat\(auto-fill,minmax\(max\(var\(--card\),/);
    const least = (selector: string): number => Number(rule(admin, selector).match(/--card:(\d+)px/)?.[1]);
    expect(least('.draft-tgrid')).toBeGreaterThanOrEqual(224);
    expect(least('.draft-tgrid.board')).toBeGreaterThanOrEqual(250);
    // The width of the card decides at every size: nothing else sets the columns, or a width that never applies.
    expect(rule(admin, '.draft-tgrid', '(max-width:1180px)')).toBe('');
    expect(rule(admin, '.draft-ccols .draft-tgrid')).toBe('');
  });

  it('keeps the buttons of the picker in sight on a short window: the grid of rounds is what shrinks', () => {
    expect(rule(admin, '.draft-picker')).toContain('flex:1 0 auto');
    expect(rule(admin, '.draft-pklist')).toMatch(/flex:1 1 \d+px/);
    expect(rule(admin, '.draft-gridcard')).toContain('flex:0 1 auto');
    expect(rule(admin, '.draft-gridcard .draft-gridwrap')).toContain('overflow:auto');
    // Its heading and the round in play still fit in the smallest card.
    expect(rule(admin, '.draft-gridcard thead th')).toContain('position:sticky');
    expect(Number(rule(admin, '.draft-gridcard').match(/min-height:(\d+)px/)?.[1])).toBeGreaterThanOrEqual(118);
    expect(rule(admin, '.draft-gridcard .grid-h h2')).toContain('white-space:nowrap');
    expect(rule(admin, '.draft-gridcard .grid-h p', '(max-height:700px)')).toContain('display:none');
  });

  it('scrolls the wheel screen whole where it does not fit, down to its last line and no further', () => {
    const small = '(max-width:1180px),(max-height:640px)';
    expect(rule(admin, '.draft-turn[open]', small)).toContain(squeeze('overflow:auto;grid-template-rows:max-content max-content max-content'));
    // The top bar takes a second line on a narrow window, and nothing covers it.
    expect(rule(admin, '.draft-turn-top')).toContain('min-height:60px');
    expect(rule(admin, '.draft-turn-top', '(max-width:960px)')).toContain('flex-wrap:wrap');
    // With more than eight teams the strip takes two rows, and the screen stops fitting earlier.
    expect(rule(admin, '.draft-turn[open]:has(.draft-strip .st:nth-child(9))', '(max-height:740px)')).toContain(squeeze('overflow:auto;grid-template-rows:max-content max-content max-content'));
    // The list takes the height of its players up to a limit. The radio of a row out of sight counts inside its row,
    // not for the height of the screen, and the list follows the keyboard.
    expect(rule(admin, '.draft-pklist', small)).toMatch(/flex:0 1 auto;max-height:\d+px/);
    expect(rule(admin, '.draft-pkrow')).toContain('position:relative');
  });

  it('keeps the buttons of the wheel screen inside it, however long the texts next to them are', () => {
    // The pills of the rounds that do not fit are left out whole, so «Cerrar» never leaves the bar.
    expect(rule(admin, '.draft-rs')).toMatch(/flex-wrap:wrap;.*height:30px;.*overflow:hidden;.*flex:0 1 auto/);
    expect(rule(admin, '.draft-picker .pk-foot .verdict')).not.toContain('nowrap');
    expect(rule(admin, '.draft-picker .pk-nums')).toContain('flex:none');
    // On a phone the buttons go under the verdict, one below the other if needed.
    for (const part of ['.draft-picker .pk-foot', '.draft-picker .pk-foot .acts']) expect(rule(admin, part, '(max-width:760px)'), part).toContain('flex-wrap:wrap');
  });

  it('keeps the text of the disabled spin button readable with the pointer over it', () => {
    expect(rule(admin, '.draft-spinbtn:disabled:hover')).toBe(rule(admin, '.draft-spinbtn:disabled'));
    expect(rule(admin, '.draft-spinbtn:disabled:hover')).toContain('color:var(--muted)');
  });
});

describe('the list of players and the inbox', () => {
  const players = sheet('players.css');

  it('keeps «Ficha» in sight while the table scrolls inside its card', () => {
    const last = rule(players, '.pl-table td:last-child');
    expect(last).toContain('position:sticky');
    expect(last).toContain('right:0');
    expect(last).toContain('background:var(--panel)');
    // On a tablet the columns get closer, so the state in the tournament is not left under it.
    expect(rule(players, '.pl-table td', '(max-width:1100px)')).toMatch(/padding-inline:[45]px/);
    for (const cell of ['.roster td:last-child', '.roster th:last-child']) expect(rule(registrations, cell), cell).toMatch(/position:sticky;right:-\d+px;background:var\(--panel\)/);
    // A nickname of 40 letters takes its own lines, not the width of what is missing.
    expect(rule(registrations, '.roster td.who')).toContain('white-space:normal;overflow-wrap:anywhere');
    // The mark beside it is never broken in two.
    for (const [name, css] of [['.roster td.who .pill', registrations], ['.pl-who .pill', players]] as const) expect(rule(css, name), name).toContain('white-space:nowrap');
    expect(rule(registrations, '.pend .missing')).toMatch(/min-width:\d{3}px/);
  });

  it('shows the four tabs on a phone', () => {
    expect(rule(players, '.qtabs', '(max-width:760px)')).toContain('grid-template-columns:1fr 1fr');
  });

  it('breaks a nickname without spaces instead of writing it over what is next to it', () => {
    for (const [name, body] of [['.req b', rule(sheet('payments.css'), '.req b')], ['.verify .who-col', rule(players, '.verify .who-col')]] as const) expect(body, name).toContain('overflow-wrap:anywhere');
    expect(rule(players, '.verify .who-col')).toContain('min-width:0');
  });
});

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { setPaymentVisible } from '../src/services/payment-methods.js';
import { confirmRegistration } from '../src/services/registrations.js';
import { makeApp, type TestApp } from './helpers/app.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

// The public page of a tournament that takes registrations (mockup 01).

const NOW = new Date('2026-12-25T15:00:00.000Z');
/** 10 January 2027, 23:59 in Lima. */
const CLOSES = '2027-01-11T04:59:00.000Z';

let t: TestApp;
let tournament: Tournament;

beforeEach(async () => {
  t = await makeApp({ now: () => NOW });
  setUpMethods(t.repo);
  tournament = openTournament(t.repo, { format: 'draft_league', seats: 4, registrationClosesAt: CLOSES });
  t.repo.setActiveTournament(tournament.id);
  t.repo.replaceScheduleDays(tournament.id, [
    { date: '2027-01-16', phase: 'semifinal', startTimes: ['14:00'], slotMinutes: 60 },
    { date: '2027-01-17', phase: 'final', startTimes: ['14:00'], slotMinutes: 60 },
  ]);
});
afterEach(() => t.db.close());

const page = async (path = '/t/relampago-enero') => (await t.get(path)).text();
const patch = (over: Partial<Tournament>) => t.repo.updateTournament(tournament.id, over);

function confirm(name: string, mmr = 4000, region = 'PE') {
  const player = addToRegistry(t.repo, name, { mmr, region });
  const sent = sendPayment(t.repo, tournament.id, player.id, { operation: String(1000 + player.id) });
  const done = confirmRegistration(t.repo, sent.id, 'admin', NOW);
  if (!done.ok) throw new Error(done.error);
  return player;
}

/** The registration block alone. */
const block = (html: string) => /<div class="join"[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
const list = (html: string) => /id="p-inscritos"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('registration block', () => {
  it('tells price, places, closing date and methods, with links that leave the Google Sites frame', async () => {
    const html = await page();
    const join = block(html);
    expect(text(join)).toContain('S/ 30.00 o 8.00 € desde Europa');
    expect(text(join)).toContain('Quedan 4 cupos Cierra el domingo 10 de enero, 23:59');
    for (const name of ['Yape', 'BCP', 'Bizum', 'IBAN']) expect(join).toContain(`aria-label="${name}"`);
    expect(join).toContain('href="/cuenta/crear?torneo=relampago-enero" target="_blank" rel="noopener">Inscribirme</a>');
    expect(join).toContain('href="/cuenta/entrar?torneo=relampago-enero" target="_blank" rel="noopener">Ya tengo cuenta</a>');
    // Never the accounts themselves.
    expect(html).not.toMatch(/900 ?000 ?001|19100000000001|ES91 ?2100|Marco Salas/);
    expect(html).toMatch(/href="\/assets\/portal\.css\?v=[0-9a-f]{10}"/);
  });

  it('shows only the methods this tournament can be paid with', async () => {
    patch({ payMethods: ['yape', 'bizum', 'iban'] });
    setPaymentVisible(t.repo, 'iban', false, 'admin');
    const join = block(await page());
    expect(join).toContain('aria-label="Yape"');
    expect(join).toContain('aria-label="Bizum"');
    expect(join).not.toContain('aria-label="BCP"');
    expect(join).not.toContain('aria-label="IBAN"');
  });

  it('swaps the phases for registration, previa and play dates', async () => {
    const hero = text(/<div class="phases[\s\S]*?<div class="prog"/.exec(await page())![0]);
    expect(hero).toContain('Inscripciones hasta 10 Ene');
    expect(hero).toContain('Previa Por definir');
    expect(hero).toContain('Se juega 16 y 17 Ene');
    expect(await page()).toMatch(/<div class="cur"><small>Inscripciones<\/small>/);
  });

  it('says one place in singular', async () => {
    confirm('Uno');
    confirm('Dos');
    confirm('Tres');
    expect(text(block(await page()))).toContain('Queda 1 cupo ');
  });

  it('keeps only «Ya tengo cuenta» when the places are full', async () => {
    for (const name of ['Uno', 'Dos', 'Tres', 'Cuatro']) confirm(name);
    const join = block(await page());
    expect(text(join)).toContain('Cupos completos Si se anula una inscripción, vuelve a abrirse un cupo.');
    expect(join).not.toContain('Inscribirme');
    expect(join).not.toContain('S/ 30.00');
    expect(join).toContain('Ya tengo cuenta');
  });

  it.each([
    ['closed by the admin', { registration: 'cerrada' as const }],
    ['past its closing date', { registrationClosesAt: '2026-12-24T00:00:00.000Z' }],
  ])('says registrations are closed when %s', async (_why, over) => {
    patch(over);
    const html = await page();
    const join = block(html);
    expect(text(join)).toContain('Inscripciones cerradas Lo que sigue es la previa.');
    expect(join).not.toContain('Inscribirme');
    expect(join).toContain('Ya tengo cuenta');
    expect(html).toContain('<small>Inscripciones</small><b>cerradas</b>');
    expect(html).toMatch(/<div class="cur"><small>Previa<\/small>/);
  });

  it('prices a free tournament and one paid only in euros', async () => {
    patch({ feePen: 0, feeEur: 0 });
    let join = block(await page());
    expect(text(join)).toContain('Gratis');
    expect(join).not.toContain('pay-ico');
    patch({ feeEur: 800 });
    join = block(await page());
    expect(text(join)).toContain('8.00 €');
    expect(join).not.toContain('S/');
    expect(join).not.toContain('aria-label="Yape"');
  });

  it('is also on the site root', async () => {
    expect(block(await page('/'))).toContain('Inscribirme');
  });
});

describe('list of registered players', () => {
  it('opens first and lists only confirmed players with their public data, highest MMR first', async () => {
    confirm('Menor', 3000, 'EU');
    confirm('Mayor', 6000);
    const waiting = addToRegistry(t.repo, 'Pendiente', { mmr: 5000 });
    sendPayment(t.repo, tournament.id, waiting.id, { operation: '555' });
    t.repo.createPlayerAccount({ playerId: waiting.id, email: 'pendiente@correo.example', passwordHash: 'x' });
    const html = await page();
    expect(html).toMatch(/aria-selected="true" data-tab="inscritos">\s*Inscritos/);
    expect(html.indexOf('data-tab="inscritos"')).toBeLessThan(html.indexOf('data-tab="previa"'));
    const panel = list(html);
    expect(text(panel)).toContain('Inscritos 2 de 4');
    expect(text(panel)).toContain('2 de 4 cupos ocupados');
    expect(text(panel)).toContain('Tu cupo se asegura cuando el organizador confirma tu pago.');
    expect(panel.match(/<li class="on">/g)).toHaveLength(2);
    expect(panel.match(/<li/g)).toHaveLength(4);
    expect(panel.indexOf('Mayor')).toBeLessThan(panel.indexOf('Menor'));
    expect(text(panel)).toContain('Mayor PE 6,000');
    expect(panel).toContain('class="medal');
    expect(html).not.toContain('Pendiente');
    expect(html).not.toContain('@correo.example');
  });

  it('keeps opening first after closing, until the previa picks somebody', async () => {
    const [captain, pick] = ['Capi', 'Elegido'].map((name) => confirm(name).id);
    patch({ registration: 'cerrada' });
    expect(await page()).toMatch(/aria-selected="true" data-tab="inscritos">/);
    t.repo.setDraftCaptain(tournament.id, 1, captain!);
    t.repo.addDraftPick(tournament.id, 1, pick!);
    expect(await page()).toMatch(/aria-selected="true" data-tab="previa">/);
  });

  it('says so while nobody is confirmed', async () => {
    expect(text(list(await page()))).toContain('Todavía no hay inscritos.');
  });

  it('escapes names', async () => {
    confirm('<img src=x>');
    expect(list(await page())).toContain('&lt;img src=x&gt;');
  });
});

describe('tournaments without registrations to show', () => {
  const nothing = async () => {
    const html = await page();
    expect(html).not.toContain('class="join"');
    expect(html).not.toContain('inscritos');
    expect(html).not.toContain('portal.css');
    expect(html).not.toContain('Inscripciones');
    expect(html).not.toContain('/cuenta');
  };

  it('never took registrations', async () => {
    patch({ registration: 'sin' });
    await nothing();
  });

  it('is archived', async () => {
    t.repo.archiveTournament(tournament.id);
    await nothing();
  });

  it('is finished', async () => {
    const league = openTournament(t.repo, { name: 'Liga', slug: 'liga', finalGames: 1, semifinalGames: 1 });
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((code) => t.repo.createTeam(league.id, { code, name: code }).id);
    const play = (phase: 'semifinal' | 'final', matchNumber: number, team1Id: number, team2Id: number) => {
      t.repo.insertMatches([{ tournamentId: league.id, phase, round: 1, matchNumber, team1Id, team2Id }]);
      const match = t.repo.listMatches(league.id, phase).find((m) => m.matchNumber === matchNumber)!;
      t.repo.recordResult(match.id, { winnerId: team1Id, team1Kills: 1, team1Deaths: 0, team2Kills: 0, team2Deaths: 1 });
    };
    play('semifinal', 1, a!, d!);
    play('semifinal', 2, b!, c!);
    play('final', 1, a!, b!);
    const html = await page('/t/liga');
    expect(html).not.toContain('class="join"');
    expect(html).not.toContain('p-inscritos');
  });
});

describe('live refresh', () => {
  it('carries the block and the list, with the places updated', async () => {
    confirm('Uno');
    const fragment = await page('/t/relampago-enero/partial');
    expect(text(block(fragment))).toContain('Quedan 3 cupos');
    expect(list(fragment)).toContain('Uno');
    expect(fragment).toContain('portal.css');
  });

  it.each(['/t/relampago-enero/events', '/events'])('wakes %s when a payment is decided', async (path) => {
    const reader = (await t.get(path)).body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await read()).toContain('event: hello');
    t.events.registrationsChanged();
    expect(await read()).toContain('event: change');
    await reader.cancel();
  });
});

describe('styles shared with the player area', () => {
  it('leave the table of players alone: portal.css is linked on this page too', () => {
    const portal = readFileSync(new URL('../public/portal.css', import.meta.url), 'utf8');
    for (const name of ['reg', 'who', 'med', 'mmr', 'rol', 'roles', 'flag']) expect(portal, name).not.toMatch(new RegExp(`\\.${name}[\\s{,:.]`));
  });
});

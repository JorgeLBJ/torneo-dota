import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { askCorrection, confirmRegistration, endRegistration, submitRegistration } from '../src/services/registrations.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

// «Mi cuenta» on every public page, and what the page learns about whoever is looking at it (S10).

let t: PlayerApp;
beforeEach(async () => {
  t = await makePlayerApp();
});
afterEach(() => t.db.close());

const text = (html: string | null) => (html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const BUTTON = /<a class="my-account" id="account" href="\/cuenta" target="_blank" rel="noopener">[\s\S]*?<span>Mi cuenta<\/span><\/a>/;

describe('the button', () => {
  it('is on every public page, whatever the tournament does', async () => {
    expect(await (await t.get('/')).text()).toMatch(BUTTON);
    expect(await (await t.get('/t/no-existe')).text()).toMatch(BUTTON);
    const tournament = openTournament(t.repo);
    t.repo.setActiveTournament(tournament.id);
    for (const registration of ['abierta', 'cerrada', 'sin'] as const) {
      t.repo.updateTournament(tournament.id, { registration });
      for (const path of ['/', '/t/relampago-enero']) expect(await (await t.get(path)).text()).toMatch(BUTTON);
    }
  });

  it('stays out of the part a live refresh replaces', async () => {
    const tournament = openTournament(t.repo);
    t.repo.setActiveTournament(tournament.id);
    expect(await (await t.get('/partial')).text()).not.toContain('my-account');
    const page = await (await t.get('/')).text();
    expect(page.indexOf('my-account')).toBeLessThan(page.indexOf('<div id="app"'));
  });

  it('is also a way out of an address that does not exist', async () => {
    const page = await (await t.get('/nada')).text();
    // Framed by Google Sites, the same tab would be the frame, which the player area refuses.
    expect(page).toContain('<a class="btn" href="/cuenta" target="_blank" rel="noopener">Mi cuenta</a>');
    expect(await (await t.get('/admin/nada', await t.login())).text()).not.toContain('href="/cuenta"');
  });
});

describe('who is looking', () => {
  let tournament: Tournament;
  let id: number;
  let cookie: string;
  beforeEach(async () => {
    setUpMethods(t.repo);
    tournament = openTournament(t.repo, { format: 'draft_league' });
    const player = await t.addPlayer();
    id = player.id;
    cookie = await t.enter(player.email);
  });
  const ask = async (as = cookie, slug = 'relampago-enero') => (await (await t.get(`/cuenta/yo?torneo=${slug}`, as)).json()) as { name: string | null; join: string | null };

  it('is nobody without a player session, never a trip to the sign-in page nor news of an admin', async () => {
    const res = await t.get('/cuenta/yo?torneo=relampago-enero');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ name: null, join: null });
    expect(await ask(await t.login())).toEqual({ name: null, join: null });
    await t.post('/cuenta/salir', {}, cookie);
    expect(await ask()).toEqual({ name: null, join: null });
  });

  it('is the player by name, with the general box while they are not registered', async () => {
    expect(await ask()).toEqual({ name: 'Nayra', join: null });
    expect(await ask(cookie, 'otro')).toEqual({ name: 'Nayra', join: null });
    expect(await (await t.get('/cuenta/yo', cookie)).json()).toEqual({ name: 'Nayra', join: null });
  });

  it('tells a payment in review, one to correct and a confirmed place', async () => {
    t.repo.replaceScheduleDays(tournament.id, [
      { date: '2027-01-16', phase: 'semifinal', startTimes: ['14:00'], slotMinutes: 60 },
      { date: '2027-01-17', phase: 'final', startTimes: ['14:00'], slotMinutes: 60 },
    ]);
    const sent = sendPayment(t.repo, tournament.id, id);
    const link = `href="/cuenta/inscripciones/${sent.id}" target="_blank" rel="noopener"`;
    let { join } = await ask();
    expect(text(join)).toBe('Tu pago está en revisión Tu cupo se asegura cuando el organizador lo confirme. Te avisamos por correo. Ver mi inscripción');
    expect(join).toContain(link);

    askCorrection(t.repo, sent.id, 'La captura no se lee', 'admin', t.clock.now);
    ({ join } = await ask());
    expect(text(join)).toBe('Tu inscripción necesita una corrección Mira qué falta y envíalo para asegurar tu cupo. Corregir mi inscripción');
    expect(join).toContain(link);
    // What the admin wrote is for the player's own screen.
    expect(join).not.toContain('La captura no se lee');

    confirmRegistration(t.repo, sent.id, 'admin', t.clock.now);
    ({ join } = await ask());
    expect(text(join)).toBe('Ya estás inscrito Tu cupo está confirmado. El torneo se juega el 16 y 17 de enero. Ver mi inscripción');
    expect(join).toContain(link);
  });

  it('announces the dates only until the first day of play', async () => {
    t.repo.replaceScheduleDays(tournament.id, [
      { date: '2027-01-16', phase: 'semifinal', startTimes: ['14:00'], slotMinutes: 60 },
      { date: '2027-01-17', phase: 'final', startTimes: ['14:00'], slotMinutes: 60 },
    ]);
    confirmRegistration(t.repo, sendPayment(t.repo, tournament.id, id).id, 'admin', t.clock.now);
    // Ten at night in Lima: already the next day in UTC.
    t.clock.now = new Date('2027-01-17T03:00:00.000Z');
    cookie = await t.enter(t.repo.getPoolPlayer(id)!.email!);
    expect(text((await ask()).join)).toContain('El torneo se juega el 16 y 17 de enero.');
    t.clock.now = new Date('2027-01-17T05:00:00.000Z');
    expect(text((await ask()).join)).toBe('Ya estás inscrito Tu cupo está confirmado. Ver mi inscripción');
  });

  it('keeps telling it when registrations close or fill up', async () => {
    const sent = sendPayment(t.repo, tournament.id, id);
    askCorrection(t.repo, sent.id, 'La captura no se lee', 'admin', t.clock.now);
    t.repo.updateTournament(tournament.id, { registration: 'cerrada' });
    expect(text((await ask()).join)).toContain('Tu inscripción necesita una corrección');
  });

  it('speaks of a request, not of a payment, in a free tournament', async () => {
    t.repo.updateTournament(tournament.id, { feePen: 0, feeEur: 0 });
    const sent = submitRegistration(t.repo, tournament.id, id, { mmr: 4310, roles: [2], payment: null }, t.clock.now);
    expect(sent.ok).toBe(true);
    expect(text((await ask()).join)).toContain('Tu solicitud está en revisión');
  });

  it('goes back to the general box when the registration ends, and says nothing of an archived tournament', async () => {
    const sent = sendPayment(t.repo, tournament.id, id);
    endRegistration(t.repo, sent.id, 'rechazar', { reason: 'No llegó el pago', refund: 'no' }, 'admin', t.clock.now);
    expect(await ask()).toEqual({ name: 'Nayra', join: null });
    sendPayment(t.repo, tournament.id, id);
    expect((await ask()).join).not.toBeNull();
    t.repo.archiveTournament(tournament.id);
    expect(await ask()).toEqual({ name: 'Nayra', join: null });
  });

  it('writes a hostile nickname as text', async () => {
    t.repo.updatePoolPlayer(id, { ...t.repo.getPoolPlayer(id)!, name: '<img src=x>' });
    expect((await ask()).name).toBe('<img src=x>');
  });
});

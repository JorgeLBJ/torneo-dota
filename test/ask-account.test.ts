import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { openTournament, sendPayment } from './helpers/registrations.js';

// «Inscribirme» asks «¿Ya tienes cuenta?» only to whoever has not signed in (S10, L63).

let t: PlayerApp;
beforeEach(async () => {
  t = await makePlayerApp();
});
afterEach(() => t.db.close());

const DOOR = '/cuenta/torneos/relampago-enero/inscribirme';
const ASK = '/cuenta/tienes-cuenta?torneo=relampago-enero';
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('«Inscribirme»', () => {
  it('asks who has not signed in, and both answers go on to the same tournament', async () => {
    openTournament(t.repo);
    expect((await t.get(DOOR)).headers.get('location')).toBe(ASK);
    const page = await (await t.get(ASK)).text();
    expect(text(page)).toContain('¿Ya tienes cuenta? La necesitas para inscribirte en Relámpago Enero.');
    expect(page).toMatch(/<a href="\/cuenta\/entrar\?torneo=relampago-enero"><b>Sí, ya tengo cuenta<\/b>/);
    expect(page).toMatch(/<a href="\/cuenta\/crear\?torneo=relampago-enero"><b>No, quiero crearla<\/b>/);
  });

  it('never asks a player who is signed in', async () => {
    const tournament = openTournament(t.repo);
    const { id, email } = await t.addPlayer();
    const cookie = await t.enter(email);
    expect((await t.get(DOOR, cookie)).status).toBe(200);
    expect((await t.get(ASK, cookie)).headers.get('location')).toBe(DOOR);
    const sent = sendPayment(t.repo, tournament.id, id);
    expect((await t.get(DOOR, cookie)).headers.get('location')).toBe(`/cuenta/inscripciones/${sent.id}`);
  });

  it('asks an admin who has no player session: they may want to play', async () => {
    openTournament(t.repo);
    expect((await t.get(DOOR, await t.login())).headers.get('location')).toBe(ASK);
  });

  it('sends a form whose session ended to sign in, without asking', async () => {
    openTournament(t.repo);
    expect((await t.post(DOOR, { metodo: 'yape' })).headers.get('location')).toBe('/cuenta/entrar?torneo=relampago-enero');
  });

  it('only asks for a tournament that takes registrations now', async () => {
    const tournament = openTournament(t.repo);
    t.repo.updateTournament(tournament.id, { registration: 'cerrada' });
    expect((await t.get(ASK)).headers.get('location')).toBe('/cuenta/entrar?torneo=relampago-enero');
    for (const path of ['/cuenta/tienes-cuenta', '/cuenta/tienes-cuenta?torneo=otro', '/cuenta/tienes-cuenta?torneo=%22%3E']) {
      expect((await t.get(path)).headers.get('location')).toBe('/cuenta/entrar');
    }
  });

  it('keeps the tournament for who had forgotten they were registered', async () => {
    openTournament(t.repo);
    const { email } = await t.addPlayer({ accountId: 123456789 });
    const form = { dota: '987654321', nick: 'Otra', mmr: '4310', roles: '2', pass: 'radiant2027', torneo: 'relampago-enero' };
    for (const again of [{ ...form, email }, { ...form, email: 'otra@correo.example', dota: '123456789' }]) {
      const page = await (await t.post('/cuenta/crear', again)).text();
      expect(page).toContain('href="/cuenta/recuperar?torneo=relampago-enero"');
    }
  });
});

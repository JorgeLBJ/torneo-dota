import { beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { submitRegistration } from '../src/services/registrations.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { openTournament, screenshot, sendPayment, setUpMethods } from './helpers/registrations.js';

// The roles are asked next to the MMR in every registration, and nobody marks more than three (S3, L104).
let t: PlayerApp;
let sid: string;
let cookie: string;
let tour: Tournament;
let nayra: { id: number; email: string };

beforeEach(async () => {
  t = await makePlayerApp();
  sid = await t.login();
  setUpMethods(t.repo);
  tour = openTournament(t.repo, {});
  nayra = await t.addPlayer({ accountId: 100200300 });
  cookie = await t.enter(nayra.email);
});

const PAY = '/cuenta/torneos/relampago-enero/inscribirme';
const ONE = 'Marca al menos un rol.';
const THREE = 'Marca 3 roles como máximo.';
const record = () => t.repo.getPoolPlayer(nayra.id)!;
const has = (roles: number[]) => t.repo.updatePoolPlayer(nayra.id, { ...record(), roles });
const marked = (html: string) => [...html.matchAll(/name="roles" value="(\d)" checked/g)].map((match) => Number(match[1]));
const sent = () => t.repo.listRegistrations({ playerId: nayra.id });
const free = () => t.repo.updateTournament(tour.id, { feePen: 0, feeEur: 0 });

async function pay(roles: string[], fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ mmr: '4400', method: 'yape', amount_pen: '30.00', amount_eur: '8.00', operation: '01289044', ...fields })) form.set(key, value);
  for (const role of roles) form.append('roles', role);
  form.set('proof', new Blob([new Uint8Array(await screenshot())], { type: 'image/png' }), 'captura.png');
  return t.upload(PAY, form, cookie);
}

describe('registering', () => {
  it('asks for the roles next to the MMR, with the ones they already had', async () => {
    has([2, 4]);
    for (const change of [() => undefined, free]) {
      change();
      const html = await (await t.get(PAY, cookie)).text();
      expect(html).toContain('Tu MMR y tus roles');
      expect(marked(html)).toEqual([2, 4]);
      // Both in the same card, before the payment.
      expect(html.indexOf('name="roles"')).toBeGreaterThan(html.indexOf('id="mmr"'));
      expect(html.slice(html.indexOf('id="mmr"'), html.indexOf('name="roles"'))).not.toContain('</section>');
      expect(html).toContain('data-max-checked="3"');
    }
  });

  it('saves them with the registration, paid or free', async () => {
    expect((await pay(['5', '1', '3'])).status).toBe(303);
    expect(record()).toMatchObject({ roles: [1, 3, 5], mmr: 4400, region: 'PE' });
    const cup = openTournament(t.repo, { name: 'Copa Verano', slug: 'copa-verano', feePen: 0, feeEur: 0 });
    const res = await t.post('/cuenta/torneos/copa-verano/inscribirme', { mmr: '4500', roles: ['2'] }, cookie);
    expect(res.status).toBe(303);
    expect(record().roles).toEqual([2]);
    expect(sent().map((r) => r.tournamentId).sort()).toEqual([tour.id, cup.id].sort());
  });

  it('refuses none and more than three, keeping what was typed', async () => {
    has([2]);
    for (const change of [() => undefined, free]) {
      change();
      for (const [roles, error] of [[[], ONE], [['9'], ONE], [['1', '2', '3', '4'], THREE]] as [string[], string][]) {
        const res = t.repo.getTournamentById(tour.id)!.feePen > 0 ? await pay(roles) : await t.post(PAY, { mmr: '4400', roles }, cookie);
        expect(res.status, `${roles}`).toBe(400);
        const html = await res.text();
        expect(html).toContain(error);
        expect(marked(html)).toEqual(roles.map(Number).filter((role) => role <= 5));
        expect(html).toMatch(/<input[^>]*id="mmr"[^>]*value="4400"/);
        expect(html).not.toContain('id="mmr-error"');
      }
    }
    expect(sent()).toEqual([]);
    expect(record()).toMatchObject({ roles: [2], mmr: 4310 });
  });

  it('keeps the marked roles when something else is wrong', async () => {
    const wrongPayment = await (await pay(['3'], { operation: '' })).text();
    expect(marked(wrongPayment)).toEqual([3]);
    expect(wrongPayment).not.toContain(ONE);
    // Every problem is told at once.
    const both = await (await pay([], { operation: '', mmr: '' })).text();
    for (const text of [ONE, 'Escribe tu MMR.']) expect(both).toContain(text);
    free();
    expect(marked(await (await pay(['3', '4'])).text())).toEqual([3, 4]);
    expect(record().roles).toEqual([]);
  });

  it('leaves the roles alone when the registration is refused', () => {
    t.repo.updateTournament(tour.id, { registration: 'cerrada' });
    has([2]);
    expect(submitRegistration(t.repo, tour.id, nayra.id, { mmr: 4400, roles: [5], payment: null }, t.clock.now).ok).toBe(false);
    expect(record().roles).toEqual([2]);
  });

  it('shows the organizer the new roles in the payment', async () => {
    await pay(['4', '5']);
    expect(marked(await (await t.get(`/admin/pagos/${sent()[0]!.id}`, sid)).text())).toEqual([4, 5]);
  });
});

describe('at most three roles', () => {
  it('holds in the record of the player, who may still leave them empty', async () => {
    const page = await (await t.get('/cuenta/ficha', cookie)).text();
    expect(page).toContain('data-max-checked="3"');
    expect(page).toContain('Marca hasta 3.');
    expect(page).not.toContain('Marca todos los que quieras');
    const res = await t.post('/cuenta/ficha/roles', { roles: ['1', '2', '3', '4'], region: 'EU' }, cookie);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(THREE);
    expect(marked(html)).toEqual([1, 2, 3, 4]);
    expect(record()).toMatchObject({ roles: [], region: 'PE' });
    expect((await t.post('/cuenta/ficha/roles', { roles: ['1', '2', '3'], region: 'EU' }, cookie)).status).toBe(303);
    expect(record()).toMatchObject({ roles: [1, 2, 3], region: 'EU' });
  });

  it('holds in the three forms of the organizer', async () => {
    const payment = sendPayment(t.repo, tour.id, nayra.id);
    const four = { roles: ['1', '2', '3', '4'], region: 'PE', mmr: '4310' };
    const forms: [string, string, Record<string, string>][] = [
      [`/admin/jugadores/${nayra.id}`, `/admin/jugadores/${nayra.id}`, { name: 'Nayra', accountId: '100200300', accion: 'corroborar' }],
      ['/admin/jugadores?ver=porcorroborar', `/admin/jugadores/${nayra.id}/corroborar`, { accountId: '100200300' }],
      [`/admin/pagos/${payment.id}`, `/admin/pagos/${payment.id}/corroborar`, { dota: '100200300', seen: `revision.${payment.proofId}` }],
    ];
    for (const [page, action, fields] of forms) {
      expect(await (await t.get(page, sid)).text(), page).toContain('data-max-checked="3"');
      const res = await t.post(action, { ...four, ...fields }, sid);
      expect(res.status, action).toBe(400);
      const html = await res.text();
      expect(html, action).toContain(THREE);
      expect(marked(html), action).toEqual([1, 2, 3, 4]);
      expect(record(), action).toMatchObject({ roles: [], checkedAt: null });
    }
  });

  it('never stops the organizer because of roles somebody marked before there was a limit', async () => {
    has([1, 2, 3, 4]);
    const res = await t.post(`/admin/jugadores/${nayra.id}/corroborar`, { roles: ['1', '2', '3', '4'], region: 'PE', mmr: '4310', accountId: '100200300' }, sid);
    expect(res.status).toBe(303);
    expect(record()).toMatchObject({ roles: [1, 2, 3, 4], checkedBy: 'admin' });
  });
});

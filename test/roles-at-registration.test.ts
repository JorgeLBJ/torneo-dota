import { beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { submitRegistration } from '../src/services/registrations.js';
import { cookiesOf, makePlayerApp, PLAYER_PASSWORD, type PlayerApp } from './helpers/player.js';
import { openTournament, screenshot, sendPayment, setUpMethods } from './helpers/registrations.js';

// The roles are asked next to the MMR, from one to three: at sign-up and again in every registration (S3, L104, L107).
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
// As written on the page: every group also carries both texts for the browser.
const ONE = '>Marca al menos un rol.<';
const THREE = '>Marca 3 roles como máximo.<';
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

describe('creating the account', () => {
  const form = (roles: string[], over: Record<string, string> = {}) => ({ email: 'vanta@correo.example', dota: '410001', mmr: '4310', pass: PLAYER_PASSWORD, roles, ...over });
  const create = (roles: string[], over?: Record<string, string>) => t.post('/cuenta/crear', form(roles, over));

  beforeEach(() => void t.dota.answers.set(410001, { nick: 'Vanta', rankTier: 64 }));

  it('asks for them next to the MMR and saves them with the account', async () => {
    const page = await (await t.get('/cuenta/crear')).text();
    expect(page).toContain('Son cinco datos y todos son obligatorios.');
    expect(page.indexOf('name="roles"')).toBeGreaterThan(page.indexOf('id="mmr"'));
    expect(page.indexOf('name="roles"')).toBeLessThan(page.indexOf('id="pass"'));
    expect(marked(page)).toEqual([]);
    const sent = await create(['5', '2']);
    expect(sent.headers.get('location')).toBe('/cuenta/codigo');
    await t.post('/cuenta/codigo', { code: t.mail.codeFor('vanta@correo.example') }, cookiesOf(sent));
    const player = t.repo.listPoolPlayers().find((p) => p.name === 'Vanta')!;
    expect(player.roles).toEqual([2, 5]);
    // The first registration starts from them.
    expect(marked(await (await t.get(PAY, await t.enter('vanta@correo.example'))).text())).toEqual([2, 5]);
  });

  it('refuses none and more than three, keeping what was typed', async () => {
    for (const [roles, error] of [[[], ONE], [['1', '2', '3', '4'], THREE]] as [string[], string][]) {
      const res = await create(roles);
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain(error);
      expect(html).toContain('Revisa un dato para crear tu cuenta');
      expect(html).toContain('<a href="#roles">Roles</a>');
      expect(html).toContain('id="roles"');
      expect(marked(html)).toEqual(roles.map(Number));
      expect(html).toContain('value="vanta@correo.example"');
    }
    expect(t.mail.sent).toEqual([]);
  });

  it('keeps them when another field is wrong or the ID was somebody else\'s', async () => {
    expect(marked(await (await create(['1', '3'], { pass: 'corta' })).text())).toEqual([1, 3]);
    const taken = await (await create(['1', '3'], { dota: '100200300' })).text();
    expect(taken).toContain('Ese ID de Dota ya está registrado');
    expect([...taken.matchAll(/type="hidden" name="roles" value="(\d)"/g)].map((match) => match[1])).toEqual(['1', '3']);
    expect(marked(await (await create(['1', '3'], { corregir: '1' })).text())).toEqual([1, 3]);
  });

  it('finishes a sign-up that was waiting for its code since before the roles were asked', async () => {
    const cookies = cookiesOf(await create(['2']));
    const row = t.db.prepare('SELECT rowid AS id, payload FROM email_codes').get() as { id: number; payload: string };
    const { roles, ...old } = JSON.parse(row.payload) as { roles: number[] };
    expect(roles).toEqual([2]);
    t.db.prepare('UPDATE email_codes SET payload = ? WHERE rowid = ?').run(JSON.stringify(old), row.id);
    expect((await t.post('/cuenta/codigo', { code: t.mail.codeFor('vanta@correo.example') }, cookies)).headers.get('location')).toContain('/cuenta/lista');
    expect(t.repo.listPoolPlayers().find((p) => p.name === 'Vanta')!.roles).toEqual([]);
  });
});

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
    for (const text of [ONE, '>Escribe tu MMR.<']) expect(both).toContain(text);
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

describe('from one to three roles', () => {
  it('holds in the record of the player', async () => {
    const page = await (await t.get('/cuenta/ficha', cookie)).text();
    expect(page).toContain('data-max-checked="3"');
    expect(page).toContain('Marca de 1 a 3.');
    // Also when they had more, or none, from before the rule: this is where the player puts it right.
    for (const saved of [[], [1, 2, 3, 4]]) {
      has(saved);
      for (const [roles, error] of [[[], ONE], [['1', '2', '3', '4'], THREE]] as [string[], string][]) {
        const res = await t.post('/cuenta/ficha/roles', { roles, region: 'EU' }, cookie);
        expect(res.status).toBe(400);
        const html = await res.text();
        expect(html).toContain(error);
        expect(marked(html)).toEqual(roles.map(Number));
        expect(html).toMatch(/<option value="EU" selected/);
        expect(record()).toMatchObject({ roles: saved, region: 'PE' });
      }
    }
    expect((await t.post('/cuenta/ficha/roles', { roles: ['1', '2', '3'], region: 'EU' }, cookie)).status).toBe(303);
    expect(record()).toMatchObject({ roles: [1, 2, 3], region: 'EU' });
  });

  /** The page, the address and the fields of each form where an organizer corroborates the player. */
  const organizerForms = (): [string, string, Record<string, string>][] => {
    const payment = sendPayment(t.repo, tour.id, nayra.id);
    return [
      [`/admin/jugadores/${nayra.id}`, `/admin/jugadores/${nayra.id}`, { name: 'Nayra', accountId: '100200300', accion: 'corroborar' }],
      ['/admin/jugadores?ver=porcorroborar', `/admin/jugadores/${nayra.id}/corroborar`, { accountId: '100200300' }],
      [`/admin/pagos/${payment.id}`, `/admin/pagos/${payment.id}/corroborar`, { dota: '100200300', seen: `revision.${payment.proofId}` }],
    ];
  };
  const same = { region: 'PE', mmr: '4310' };

  it('holds in the three forms of the organizer', async () => {
    has([2]);
    for (const [page, action, fields] of organizerForms()) {
      expect(await (await t.get(page, sid)).text(), page).toContain('data-max-checked="3"');
      for (const [roles, error] of [[[], ONE], [['1', '2', '3', '4'], THREE]] as [string[], string][]) {
        const res = await t.post(action, { ...same, ...fields, roles }, sid);
        expect(res.status, action).toBe(400);
        const html = await res.text();
        expect(html, action).toContain(error);
        // The boxes say which message is theirs.
        const [, id] = html.match(/data-max-checked="3"[^>]* aria-describedby="([\w-]+)"/) ?? [];
        expect(html, action).toContain(`<span class="err-text" id="${id}" role="alert"${error}`);
        expect(marked(html), action).toEqual(roles.map(Number));
        expect(record(), action).toMatchObject({ roles: [2], checkedAt: null });
      }
    }
  });

  it('never stops the organizer because of the roles a player had before the rule, only for changing them to others against it', async () => {
    const forms = organizerForms();
    for (const saved of [[], [1, 2, 3, 4]]) {
      for (const [, action, fields] of forms) {
        has(saved);
        t.db.prepare('UPDATE pool_players SET checked_at = NULL, checked_by = NULL WHERE id = ?').run(nayra.id);
        expect((await t.post(action, { ...same, ...fields, roles: ['2', '3', '4', '5'] }, sid)).status, action).toBe(400);
        const res = await t.post(action, { ...same, ...fields, roles: saved.map(String) }, sid);
        expect(res.status, action).toBe(303);
        expect(record(), action).toMatchObject({ roles: saved, checkedBy: 'admin' });
      }
    }
  });
});

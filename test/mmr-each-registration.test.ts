import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { openDatabase } from '../src/db/open.js';
import { confirmRegistration, endRegistration, registerByHand, resubmitRegistration, submitRegistration, type Payment } from '../src/services/registrations.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { flashCookie } from './helpers/app.js';
import { finish, openTournament, screenshot, sendPayment, setUpMethods } from './helpers/registrations.js';
import { migrationsUpTo } from './helpers/schema.js';

// Every registration asks for the MMR again, and an admin corroborates it again (S5, L96).
let t: PlayerApp;
let sid: string;
let cookie: string;
let tour: Tournament;
let nayra: { id: number; email: string };

beforeEach(async () => {
  t = await makePlayerApp();
  sid = await t.login();
  setUpMethods(t.repo);
  tour = openTournament(t.repo, { format: 'draft_league' });
  nayra = await t.addPlayer({ accountId: 100200300 });
  cookie = await t.enter(nayra.email);
});

const PAY = '/cuenta/torneos/relampago-enero/inscribirme';
const text = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const mine = async (path: string) => text(await (await t.get(path, cookie)).text());
const admin = async (path: string) => text(await (await t.get(path, sid)).text());
const record = () => t.repo.getPoolPlayer(nayra.id)!;
const history = () => t.repo.listMmrHistory(nayra.id).map(({ mmr, origin }) => [mmr, origin]);
/** Corroborated in an earlier tournament. */
const corroborated = () => t.repo.setPlayerChecked(nayra.id, 'admin');
const states = (mmr: number, tournament = tour) => sendPayment(t.repo, tournament.id, nayra.id, { mmr });
const another = (over: Parameters<typeof openTournament>[1] = {}) => openTournament(t.repo, { name: 'Copa Verano', slug: 'copa-verano', ...over });

async function pay(fields: Record<string, string>, path = PAY) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ roles: '2', method: 'yape', amount_pen: '30.00', amount_eur: '8.00', operation: '01289044', ...fields })) form.set(key, value);
  form.set('proof', new Blob([new Uint8Array(await screenshot())], { type: 'image/png' }), 'captura.png');
  return t.upload(path, form, cookie);
}

describe('the migration', () => {
  it('leaves every player as they were: nobody waits because of it', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'release-031-')), 'x.db');
    const before = openDatabase(file, migrationsUpTo(31));
    before.exec(`INSERT INTO pool_players (id, name, region, mmr, status, mmr_declared, checked_at, checked_by, created_at, updated_at)
      VALUES (1, 'Nayra', 'PE', 4310, 'confirmado', 0, '2026-12-01', 'admin', '2026-12-01', '2026-12-01')`);
    before.close();
    const db = openDatabase(file);
    expect(db.prepare('SELECT mmr, checked_at, mmr_recheck_at, mmr_stated FROM pool_players').get()).toEqual({ mmr: 4310, checked_at: '2026-12-01', mmr_recheck_at: null, mmr_stated: null });
    expect(() => db.exec('UPDATE pool_players SET mmr_stated = 20001')).toThrow(/CHECK/);
    db.close();
  });
});

describe('what registering does to the MMR', () => {
  it('keeps the corroborated one in force and waits for an admin with the new one', () => {
    corroborated();
    const registration = states(4500);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 4500, mmrDeclared: false, checkedBy: 'admin' });
    expect(record().recheckAt).not.toBeNull();
    expect(registration).toMatchObject({ checked: false, dotaChecked: true, mmr: 4310, mmrStated: 4500 });
    // Nothing changed yet, so nothing goes to the history.
    expect(history()).toEqual([[4310, 'player']]);
    expect(t.repo.listRegistrationEvents(registration.id)[0]).toMatchObject({ kind: 'enviado', message: 'Indicó 4,500 MMR.' });
  });

  it('asks an admin again with the same number, and in every tournament', () => {
    corroborated();
    expect(states(4310).checked).toBe(false);
    t.repo.setPlayerChecked(nayra.id, 'admin', record().recheckAt);
    expect(record()).toMatchObject({ recheckAt: null, mmrStated: null });
    t.wait(60_000);
    expect(states(4310, another()).checked).toBe(false);
  });

  it('replaces at once a number that was only the word of the player', () => {
    states(4500);
    expect(record()).toMatchObject({ mmr: 4500, mmrDeclared: true, checkedAt: null });
    expect(history()).toEqual([[4500, 'player'], [4310, 'player']]);
  });

  it('never replaces what an admin wrote, corroborated or not', () => {
    const { name, region, notes, roles, accountId } = record();
    t.repo.updatePoolPlayer(nayra.id, { name, region, notes, roles, accountId, mmr: 4100 }, { author: 'admin' });
    states(4900);
    expect(record()).toMatchObject({ mmr: 4100, mmrStated: 4900 });
  });

  it('does not touch it when the registration is refused, nor when only the screenshot is corrected', () => {
    corroborated();
    const sent = states(4500);
    const payment: Payment = { method: 'yape', amount: 3000, operation: '1', proof: new Uint8Array([1]) };
    expect(submitRegistration(t.repo, tour.id, nayra.id, { mmr: 9000, roles: [2], payment }, t.clock.now).ok).toBe(false);
    expect(record().mmrStated).toBe(4500);
    t.repo.setPlayerChecked(nayra.id, 'admin', record().recheckAt);
    expect(resubmitRegistration(t.repo, sent.id, payment, t.clock.now).ok).toBe(true);
    expect(record().recheckAt).toBeNull();
  });

  it('asks again after a cancelled registration', () => {
    corroborated();
    const sent = states(4310);
    t.repo.setPlayerChecked(nayra.id, 'admin', record().recheckAt);
    endRegistration(t.repo, sent.id, 'rechazar', { reason: 'No llegó.', refund: 'no' }, 'admin', t.clock.now);
    t.wait(60_000);
    expect(states(4400)).toMatchObject({ checked: false, mmrStated: 4400 });
  });

  it('is asked of the admin too when they register somebody by hand, without a number from the player', () => {
    corroborated();
    const exempt = { method: 'exonerado', amount: 0, paidOn: null, note: 'Organiza', proof: null } as const;
    expect(registerByHand(t.repo, tour.id, record(), exempt, 'admin', t.clock.now).ok).toBe(true);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: null });
    expect(record().recheckAt).not.toBeNull();
    // Taking the place of a payment that was waiting is the same registration: what the player said there stays.
    const cup = another();
    states(4500, cup);
    expect(registerByHand(t.repo, cup.id, record(), exempt, 'admin', t.clock.now).ok).toBe(true);
    expect(record().mmrStated).toBe(4500);
  });

  it('is not settled by a form an admin had open from before', async () => {
    corroborated();
    states(4310);
    const drawn = record().recheckAt!;
    t.wait(60_000);
    states(4800, another());
    const form = { name: 'Nayra', accountId: '100200300', mmr: '4310', region: 'PE', accion: 'corroborar', asked: drawn };
    await t.post(`/admin/jugadores/${nayra.id}`, form, sid);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 4800 });
    await t.post(`/admin/jugadores/${nayra.id}`, { ...form, mmr: '4800', asked: record().recheckAt! }, sid);
    expect(record()).toMatchObject({ mmr: 4800, mmrStated: null, recheckAt: null });
  });
});

describe('a form drawn before a later registration', () => {
  it('comes back from «Consultar», or with an error, with the number the player gave since', async () => {
    corroborated();
    const registration = states(4500);
    const asked = record().recheckAt!;
    t.dota.answers.set(100200300, { nick: 'Nayra', rankTier: 65 });
    const query = `accountId=100200300&dota=100200300&mmr=4400&region=PE&name=Nayra&asked=${encodeURIComponent(asked)}`;
    const forms = [
      `/admin/pagos/${registration.id}?consultar=1&${query}`,
      `/admin/jugadores?ver=porcorroborar&consultar=${nayra.id}&${query}`,
      `/admin/jugadores/${nayra.id}?consultar=1&${query}`,
    ];
    const typed = async (path: string) => /<input[^>]*name="mmr"[^>]*value="(\d*)"/.exec(await (await t.get(path, sid)).text())![1];
    for (const path of forms) expect(await typed(path), path).toBe('4400');
    t.wait(60_000);
    states(4800, another());
    for (const path of forms) expect(await typed(path), path).toBe('4800');
    const refused = await t.post(`/admin/jugadores/${nayra.id}/corroborar`, { accountId: '', mmr: '4400', region: 'PE', asked }, sid);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toMatch(/name="mmr"[^>]*value="4800"/);
  });
});

describe('the form of the player', () => {
  it('shows the last MMR and keeps the one that is typed', async () => {
    corroborated();
    const page = await (await t.get(PAY, cookie)).text();
    expect(page).toMatch(/<input[^>]*id="mmr"[^>]*value="4310"/);
    expect(text(page)).toContain('Tu MMR y tus roles');
    expect((await pay({ mmr: '4500' })).headers.get('location')).toBe(`${PAY}?enviada=1`);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 4500 });
    // The next form starts from what they said last.
    another();
    expect(await (await t.get('/cuenta/torneos/copa-verano/inscribirme', cookie)).text()).toMatch(/<input[^>]*id="mmr"[^>]*value="4500"/);
  });

  it.each([
    ['', 'Escribe tu MMR.'],
    ['20001', 'El MMR debe ser un número entero entre 0 y 20000.'],
    ['cuatro mil', 'El MMR debe ser un número entero entre 0 y 20000.'],
  ])('refuses «%s» without losing the rest', async (mmr, error) => {
    const res = await pay({ mmr, operation: '777' });
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(/id="mmr-error"[^]*?<\/span>/.exec(page)![0]).toContain(error);
    expect(page).toMatch(/<input[^>]*id="operation"[^>]*value="777"/);
    // A browser never fills a file back in.
    expect(page).toContain('Adjunta la captura otra vez');
    expect(t.repo.listRegistrations({ playerId: nayra.id })).toEqual([]);
    expect(record()).toMatchObject({ mmr: 4310, recheckAt: null });
  });

  it('keeps the typed MMR when something else is wrong', async () => {
    const page = await (await pay({ mmr: '4500', operation: '' })).text();
    expect(page).toMatch(/<input[^>]*id="mmr"[^>]*value="4500"/);
    expect(page).not.toContain('id="mmr-error"');
  });

  it('asks for it in a tournament without cost as well', async () => {
    corroborated();
    another({ feePen: 0, feeEur: 0 });
    const path = '/cuenta/torneos/copa-verano/inscribirme';
    const refused = await t.post(path, {}, cookie);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('Escribe tu MMR.');
    await t.post(path, { mmr: '4400', roles: '2' }, cookie);
    expect(t.repo.listRegistrations({ playerId: nayra.id })).toHaveLength(1);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 4400 });
  });

  it('says in the panel and in the record which one counts meanwhile', async () => {
    corroborated();
    states(4500);
    for (const path of ['/cuenta', '/cuenta/ficha']) {
      expect(await mine(path), path).toContain('Por corroborar Indicaste 4,500 MMR. Hasta que el organizador lo corrobore cuenta el de antes, 4,310.');
    }
    // The Dota ID stays corroborated: it is not theirs to change.
    expect(await mine('/cuenta/ficha')).toContain('ID de Dota 100200300 Corroborado');
    await t.post('/cuenta/ficha/dota', { dota: '555' }, cookie);
    expect(record().accountId).toBe(100200300);
  });
});

describe('the screens of the admin', () => {
  beforeEach(() => void corroborated());

  it('offers the new MMR in the payment, and corroborating it there settles it', async () => {
    const registration = states(4500);
    const path = `/admin/pagos/${registration.id}`;
    const page = await (await t.get(path, sid)).text();
    expect(page).toMatch(/<input[^>]*name="mmr"[^>]*value="4500"/);
    const shown = text(page);
    expect(shown).toContain('ID de Dota corroborado');
    expect(shown).toContain('MMR por corroborar Indicó 4,500 MMR. Antes tenía 4,310.');
    expect(shown).toContain('Corroborar su MMR');
    expect(shown).not.toContain('Corroborar su ID de Dota');
    const asked = /name="asked" value="([^"]*)"/.exec(page)![1]!;
    await t.post(`${path}/corroborar`, { seen: `revision.${registration.proofId}`, dota: '100200300', mmr: '4450', region: 'PE', asked }, sid);
    expect(record()).toMatchObject({ mmr: 4450, mmrStated: null, recheckAt: null, checkedBy: 'admin' });
    expect(await admin(path)).toContain('MMR corroborado 4,450 MMR.');
  });

  it('confirms without corroborating, with the MMR from before', async () => {
    const registration = states(4500);
    expect(confirmRegistration(t.repo, registration.id, 'admin', t.clock.now).ok).toBe(true);
    expect(await admin(`/admin/pagos?torneo=${tour.id}&done=${registration.id}&aviso=sent`)).toContain('Todavía falta corroborar su MMR');
    const roster = await admin(`/admin/t/${tour.id}/inscritos`);
    expect(roster).toContain('4,310 Por corroborar: indicó 4,500');
    expect(roster).toContain('Falta corroborar a Nayra.');
    const csv = await (await t.get(`/admin/t/${tour.id}/inscritos/lista.csv`, sid)).text();
    expect(csv).toContain('4310;Por corroborar: indicó 4,500;');
    const previa = await admin(`/admin/t/${tour.id}/previa`);
    expect(previa).toContain('MMR por corroborar: indicó 4,500');
    expect(previa).toContain('MMR por corroborar: 1 inscrito');
    finish(t.repo, tour);
    expect(await admin(`/admin/t/${tour.id}/previa`)).not.toMatch(/orroborar/);
  });

  it('puts the player back in «Por corroborar» and nowhere else', async () => {
    t.wait(60_000);
    // Dota shows a medal far from the MMR: it would also be in «MMR por revisar».
    t.repo.syncPoolPlayer(nayra.id, { dotaNick: 'Nayra', apiRankTier: 80, apiLeaderboardRank: null, apiSyncedAt: t.clock.now.toISOString() });
    expect(await admin('/admin/jugadores?ver=revisar')).toContain('Nayra');
    states(5800);
    expect(await admin('/admin/jugadores?ver=revisar')).not.toContain('Nayra');
    expect(await admin('/admin/jugadores')).toContain('4,310 Por corroborar: indicó 5,800');
    const page = await (await t.get('/admin/jugadores?ver=porcorroborar', sid)).text();
    expect(page).toMatch(/<input[^>]*name="mmr"[^>]*value="5800"/);
    expect(text(page)).toContain('Indicó 5,800 MMR. Antes tenía 4,310.');
    const asked = /name="asked" value="([^"]*)"/.exec(page)![1]!;
    await t.post(`/admin/jugadores/${nayra.id}/corroborar`, { accountId: '100200300', mmr: '5800', region: 'PE', asked }, sid);
    expect(record()).toMatchObject({ mmr: 5800, recheckAt: null });
    expect(history()[0]).toEqual([5800, 'admin']);
    expect(await admin('/admin/jugadores?ver=porcorroborar')).toContain('No queda ninguna cuenta por corroborar.');
  });

  it('offers it in the record, where the corroborated Dota ID cannot be thrown away', async () => {
    states(4500);
    const path = `/admin/jugadores/${nayra.id}`;
    const page = await (await t.get(path, sid)).text();
    expect(page).toMatch(/<input[^>]*id="mmr"[^>]*value="4500"/);
    expect(page).toContain('>Corroborar</button>');
    expect(text(page)).toContain('Indicó 4,500 MMR. Antes tenía 4,310.');
    t.dota.answers.set(100200300, { nick: 'Nayra', rankTier: 65 });
    expect(await admin(`${path}?consultar=1&name=Nayra&accountId=100200300&mmr=4500&region=PE`)).not.toContain('No es su cuenta');
    await t.post(`${path}/rechazar-id`, {}, sid);
    expect(record().accountId).toBe(100200300);
  });

  it('tells in the history when the player gave each number', async () => {
    const omi = await t.addPlayer({ name: 'Omi', mmr: 2000, accountId: 7 });
    sendPayment(t.repo, tour.id, omi.id, { mmr: 2300, operation: '9' });
    const shown = await admin(`/admin/jugadores/${omi.id}`);
    expect(shown).toContain('Omi, al inscribirse');
    expect(shown).toContain('Omi, al crear su cuenta');
    expect(shown).toContain('Indicó 2,300 MMR.');
  });
});

describe('what the independent review found', () => {
  const path = () => `/admin/jugadores/${nayra.id}`;
  /** What the browser sends from the record as it is drawn now. */
  const drawn = async () => {
    const html = await (await t.get(path(), sid)).text();
    const value = (name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`).exec(html)![1]!;
    return { html, fields: { name: value('name'), accountId: value('accountId'), mmr: value('mmr'), region: 'PE', was: value('was'), asked: value('asked') } };
  };
  const after = async (res: Response) => text(await (await t.get(res.headers.get('location')!, `${sid}; ${flashCookie(res)}`)).text());

  it('saves a note in the record without deciding about the MMR', async () => {
    corroborated();
    states(9000);
    const { html, fields } = await drawn();
    // Enter presses the first button of the form: it has to be the one that decides nothing.
    const buttons = [...html.slice(html.indexOf('<form id="ficha"')).matchAll(/<button[^>]*name="accion"[^>]*value="(\w+)"/g)].map((m) => m[1]);
    expect(buttons).toEqual(['guardar', 'corroborar']);
    const res = await t.post(path(), { ...fields, notes: 'Llega tarde', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 9000, notes: 'Llega tarde' });
    expect(record().recheckAt).not.toBeNull();
    expect(await after(res)).toContain('Cambios guardados. Su MMR sigue por corroborar.');
  });

  it('still lets an admin change the MMR in a form opened before the player registered', async () => {
    corroborated();
    const { fields } = await drawn();
    states(9000);
    await t.post(path(), { ...fields, mmr: '4400', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ mmr: 4400, mmrStated: 9000 });
  });

  it('lets the corroborated Dota ID be corrected while the MMR waits', async () => {
    corroborated();
    states(4500);
    const { html, fields } = await drawn();
    expect(html).toMatch(/<input id="accountId" name="accountId" value="100200300" inputmode/);
    await t.post(path(), { ...fields, accountId: '100200399', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ accountId: 100200399, mmr: 4310 });
  });

  it('says that a newer number still waits when the form was older than it', async () => {
    corroborated();
    const first = states(4500);
    const old = { name: 'Nayra', region: 'PE', mmr: '4500', asked: record().recheckAt! };
    t.wait(60_000);
    const cup = another();
    states(4800, cup);
    const posts: [string, Record<string, string>][] = [
      [`/admin/pagos/${first.id}/corroborar`, { ...old, dota: '100200300', seen: `revision.${first.proofId}` }],
      [`${path()}/corroborar`, { ...old, accountId: '100200300' }],
      [path(), { ...old, accountId: '100200300', accion: 'corroborar' }],
    ];
    for (const [url, form] of posts) {
      const shown = await after(await t.post(url, form, sid));
      expect(shown, url).toContain('Guardaste 4,500 MMR, pero Nayra tiene otra inscripción desde que abriste la página: falta corroborar su MMR. Lo último que indicó: 4,800.');
      expect(shown, url).not.toMatch(/corroborados\.|Corroboraste a/);
    }
  });

  it('brings the newer number after «No es su cuenta»', async () => {
    const omi = await t.addPlayer({ name: 'Omi', mmr: 2000, accountId: 7 });
    sendPayment(t.repo, tour.id, omi.id, { mmr: 2300, operation: '9' });
    const html = await (await t.post(`/admin/jugadores/${omi.id}/rechazar-id`, { name: 'Omi', accountId: '7', mmr: '2000', region: 'PE', asked: '' }, sid)).text();
    expect(html).toMatch(/<input id="mmr"[^>]*value="2300"/);
  });

  it('does not ask for anything in a tournament that is over', async () => {
    corroborated();
    const cup = another();
    confirmRegistration(t.repo, states(4310, cup).id, 'admin', t.clock.now);
    t.repo.setPlayerChecked(nayra.id, 'admin', record().recheckAt);
    t.wait(60_000);
    states(9000);
    const base = `/admin/t/${cup.id}`;
    const screens = [`${base}/inscritos`, `${base}/inscritos/lista.csv`, `${base}/equipos`];
    const main = async (path: string) => text((await (await t.get(path, sid)).text()).replace(/^[^]*<main/, ''));
    for (const path of screens) expect(await main(path), path).toMatch(/orroborar/);
    finish(t.repo, cup);
    for (const path of screens) expect(await main(path), path).not.toMatch(/orroborar/);
    // The same with its registrations closed, which is how most tournaments end.
    t.repo.updateTournament(cup.id, { registration: 'cerrada' });
    for (const path of screens) expect(await main(path), path).not.toMatch(/orroborar/);
  });

  it('keeps the roles of who waits next to the mark, to build the teams', async () => {
    corroborated();
    const { name, region, notes, accountId, mmr } = record();
    t.repo.updatePoolPlayer(nayra.id, { name, region, notes, accountId, mmr, roles: [2, 4] });
    const cup = another();
    confirmRegistration(t.repo, states(4500, cup).id, 'admin', t.clock.now);
    expect(await admin(`/admin/t/${cup.id}/equipos`)).toMatch(/Nayra 4,310 MID, S4 Por corroborar: indicó 4,500/);
  });

  it('names whose MMR it is when an admin registered them by hand', async () => {
    corroborated();
    registerByHand(t.repo, tour.id, record(), { method: 'exonerado', amount: 0, paidOn: null, note: 'Organiza', proof: null }, 'admin', t.clock.now);
    expect(await admin(path())).not.toContain('Lo que indicó el jugador');
    states(4500, another());
    expect(await admin(path())).toContain('Lo que indicó el jugador');
  });

  it('shows in «Por corroborar» the medal Dota gave last, without asking again', async () => {
    corroborated();
    t.wait(60_000);
    t.repo.syncPoolPlayer(nayra.id, { dotaNick: 'Nayra', apiRankTier: 80, apiLeaderboardRank: null, apiSyncedAt: t.clock.now.toISOString() });
    states(4310);
    expect(await admin('/admin/jugadores?ver=porcorroborar')).toContain('Última consulta a Dota: Inmortal No coincide: con 4,310 MMR sería Ancestral IV.');
    expect(await admin('/admin/jugadores?ver=revisar')).toContain('No hay ningún MMR por revisar.');
  });

  it('says «el último que tenemos» only of the one it has', async () => {
    const last = 'Es el último que tenemos.';
    expect(await mine(PAY)).toContain(last);
    expect(text(await (await pay({ mmr: '4500', operation: '' })).text())).not.toContain(last);
    expect(text(await (await pay({ mmr: '' })).text())).not.toContain(last);
  });

  it('keeps the typed MMR when the tournament became free meanwhile', async () => {
    t.repo.updateTournament(tour.id, { feePen: 0, feeEur: 0 });
    const res = await pay({ mmr: '4777' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Este torneo ahora es gratis');
    expect(html).toMatch(/<input[^>]*id="mmr"[^>]*value="4777"/);
    expect(t.repo.listRegistrations({ playerId: nayra.id })).toEqual([]);
  });

  it('never tells a player, nor an admin, that only the organizer changes the MMR', async () => {
    expect(await mine('/cuenta/ficha')).not.toContain('Solo lo cambia el organizador');
    expect(await mine('/cuenta/ficha')).toContain('En cada inscripción indicas tu MMR de hoy y el organizador lo corrobora.');
    expect(await admin(path())).not.toContain('el MMR solo los cambia un administrador');
  });
});

describe('what the check of those corrections found', () => {
  const path = () => `/admin/jugadores/${nayra.id}`;
  const drawn = async () => {
    const html = await (await t.get(path(), sid)).text();
    const value = (name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`).exec(html)![1]!;
    return { html, fields: { name: value('name'), accountId: value('accountId'), mmr: value('mmr'), region: 'PE', was: value('was'), asked: value('asked') } };
  };
  const after = async (res: Response) => text(await (await t.get(res.headers.get('location')!, `${sid}; ${flashCookie(res)}`)).text());

  it('keeps the MMR in force after the Dota ID is corrected, from the page as it is now and from an older one', async () => {
    corroborated();
    states(9000);
    const { fields } = await drawn();
    await t.post(path(), { ...fields, accountId: '100200399', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ mmr: 4310, checkedAt: null });
    const now = await drawn();
    expect(now.html).toContain('Guardar sin corroborar');
    await t.post(path(), { ...now.fields, notes: 'Llega tarde', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 9000, notes: 'Llega tarde' });
    await t.post(path(), { ...fields, accountId: '100200399', notes: 'Otra nota', accion: 'guardar' }, sid);
    expect(record()).toMatchObject({ mmr: 4310, mmrStated: 9000, notes: 'Otra nota' });
  });

  it('offers only «Corroborar» while the MMR is just the word of a new player', async () => {
    states(4500);
    expect((await drawn()).html).not.toContain('Guardar sin corroborar');
  });

  it('says that a typed MMR was not saved', async () => {
    corroborated();
    states(4500);
    const { fields } = await drawn();
    expect(await after(await t.post(path(), { ...fields, mmr: '4450', accion: 'guardar' }, sid))).toContain('Cambios guardados, menos el MMR: sigue en 4,310 hasta que lo corrobores.');
    t.repo.setPlayerChecked(nayra.id, 'admin', record().recheckAt);
    expect(await after(await t.post(path(), { ...fields, mmr: '4450', accion: 'guardar' }, sid))).toContain('Cambios guardados, menos el MMR: sigue en 4,310.');
    expect(record().mmr).toBe(4310);
  });

  it('does not say that the player stated a number again when an admin registered them', async () => {
    corroborated();
    states(4500);
    const { fields } = await drawn();
    t.wait(60_000);
    registerByHand(t.repo, another().id, record(), { method: 'exonerado', amount: 0, paidOn: null, note: 'Organiza', proof: null }, 'admin', t.clock.now);
    const shown = await after(await t.post(path(), { ...fields, mmr: '4450', accion: 'corroborar' }, sid));
    expect(shown).toContain('Guardaste 4,450 MMR, pero Nayra tiene otra inscripción desde que abriste la página: falta corroborar su MMR. Lo último que indicó: 4,500.');
  });

  it('remembers what Dota answered about their own ID, and nothing about another', async () => {
    corroborated();
    states(4310);
    const medal = (rankTier: number) => t.dota.answers.set(100200300, { nick: 'Nayra', rankTier });
    for (const [url, rankTier] of [[`/admin/jugadores?consultar=${nayra.id}&accountId=100200300&mmr=4310`, 80], [`${path()}?consultar=1&accountId=100200300&mmr=4310`, 65]] as const) {
      medal(rankTier);
      await t.get(url, sid);
      expect(record().apiRankTier, url).toBe(rankTier);
    }
    t.dota.answers.set(100200399, { nick: 'Otro', rankTier: 11 });
    await t.get(`${path()}?consultar=1&accountId=100200399&mmr=4310`, sid);
    expect(record()).toMatchObject({ accountId: 100200300, apiRankTier: 65 });
  });

  it('does not warn about who was never corroborated in the payments of a tournament that is over', async () => {
    const cup = another();
    states(4310, cup);
    const pending = `/admin/t/${cup.id}/inscritos?ver=pendientes`;
    expect(await admin(pending)).toContain('ID de Dota y MMR por corroborar.');
    finish(t.repo, cup);
    expect(await admin(pending)).toContain('Nayra');
    expect(await admin(pending)).not.toContain('por corroborar.');
  });
});

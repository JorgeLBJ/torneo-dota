import { beforeEach, describe, expect, it } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { flashText } from './helpers/app.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { askCorrection, confirmRegistration, endRegistration, submitRegistration } from '../src/services/registrations.js';
import { addToRegistry, openTournament, screenshot, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: PlayerApp;
let sid: string;
let tour: Tournament;

beforeEach(async () => {
  t = await makePlayerApp();
  sid = await t.login();
  setUpMethods(t.repo);
  tour = openTournament(t.repo, { format: 'draft_league' });
});

const html = async (path: string) => (await t.get(path, sid)).text();
const text = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const send = async (fields: Record<string, string>, file?: { bytes: Uint8Array; type: string }) => {
  const form = new FormData();
  const base = { torneo: String(tour.id), kind: 'efectivo', method: 'efectivo', amount: '30.00', paidOn: '2026-12-24', note: '' };
  // The page writes how far the registrations had got when it was opened.
  const seen = { seen: String(t.repo.lastRegistrationEvent()) };
  for (const [key, value] of Object.entries({ ...base, ...seen, ...fields })) form.set(key, value);
  if (file) form.set('proof', new File([new Uint8Array(file.bytes)], 'x', { type: file.type }));
  return t.upload('/admin/pagos/manual', form, sid);
};
/** The opening tag of a player's row in the list. */
const rowOf = (page: string, name: string) => page.split('<li').find((row) => row.includes(`<b>${name}</b>`))!.split('>')[0]!;
const only = () => t.repo.listRegistrations({ tournamentId: tour.id, state: 'confirmado' })[0];

describe('the form', () => {
  it('lists the registry, marks who is already in or has a payment waiting, and preselects', async () => {
    const free = addToRegistry(t.repo, 'Papuchini');
    const inside = addToRegistry(t.repo, 'Hunter');
    const waiting = addToRegistry(t.repo, 'Zippo');
    await send({ player: String(inside.id) });
    sendPayment(t.repo, tour.id, waiting.id);
    const page = await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${free.id}`);
    expect(page).toContain(`value="${free.id}" checked`);
    expect(page).toContain(`value="${inside.id}" disabled`);
    const shown = text(page);
    expect(shown).toContain('Inscrito');
    expect(shown).toContain('Por revisar');
    expect(shown).toContain('Inscribir a Papuchini');
    expect(shown).toContain('ocupa el cupo 2 de');
    expect(text(await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${waiting.id}`))).toContain('Su pago por revisar de S/ 30.00 (Yape) se reemplaza por este. ¿Llegó ese dinero?');
    const searched = await html(`/admin/pagos/manual?torneo=${tour.id}&q=papu`);
    expect(rowOf(searched, 'Papuchini')).not.toContain('hidden');
    expect(rowOf(searched, 'Zippo')).toContain('hidden');
  });

  it('keeps the whole registry within reach of the search after another tournament is chosen', async () => {
    const zippo = addToRegistry(t.repo, 'Zippo');
    const papu = addToRegistry(t.repo, 'Papuchini');
    // Changing the tournament sends what was typed; the browser filters over the rows it was given.
    const page = await html(`/admin/pagos/manual?torneo=${tour.id}&q=papu&jugador=${zippo.id}`);
    const radio = (id: number) => new RegExp(`<input type="radio" name="player" value="${id}"[^>]*>`).exec(page)?.[0];
    expect(radio(papu.id)).toBeDefined();
    // Whoever is out of sight is not the one being registered.
    expect(radio(zippo.id)).toBeDefined();
    expect(radio(zippo.id)).not.toContain('checked');
    expect(page).toMatch(/<li class="none" hidden/);
    expect(await html(`/admin/pagos/manual?torneo=${tour.id}&q=nadie`)).toMatch(/<li class="none"><p>/);
  });

  it('warns over the places without stopping', async () => {
    const free = addToRegistry(t.repo, 'Papuchini');
    await send({ player: String(addToRegistry(t.repo, 'Hunter').id) });
    t.repo.updateTournament(tour.id, { seats: 1 });
    expect(text(await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${free.id}`))).toContain('Los cupos están completos (1 de 1). Puedes inscribir de todas formas.');
    await send({ player: String(free.id) });
    expect(t.repo.getLiveRegistration(tour.id, free.id)?.state).toBe('confirmado');
  });

  it('says that the person needs an account when there is nobody to choose', async () => {
    const nobody = 'Todavía no hay jugadores registrados. Comparte el enlace de inscripción para que creen su cuenta.';
    const noMatch = 'Ningún jugador coincide con esa búsqueda. Solo aparecen quienes ya crearon su cuenta.';
    const page = async (q = '') => text(await html(`/admin/pagos/manual?torneo=${tour.id}&q=${q}`));
    expect(await page()).toContain('Para quien ya tiene cuenta y pagó fuera de la web, o no tiene que pagar.');
    expect(await page()).toContain(nobody);
    // Nobody to find is not a search that went wrong.
    expect(await page('papu')).toContain(nobody);
    addToRegistry(t.repo, 'Hunter');
    const searched = await page('papu');
    expect(searched).toContain(noMatch);
    expect(searched).not.toContain(nobody);
    t.repo.updateTournament(tour.id, { registration: 'sin' });
    expect(text(await html(`/admin/t/${tour.id}/inscritos`))).toContain('se apunten desde la web, o inscribe a mano a quien ya tenga cuenta.');
  });
});

describe('registering by hand', () => {
  it('says that a chosen file is empty instead of registering without it', async () => {
    const player = addToRegistry(t.repo, 'Papuchini');
    const res = await send({ player: String(player.id) }, { bytes: new Uint8Array(), type: 'image/png' });
    expect(res.status).toBe(400);
    expect(text(await res.text())).toContain('El archivo está vacío. Elige otra captura.');
    expect(only()).toBeUndefined();
  });

  it('confirms a cash payment with its date, note and screenshot, and tells the player', async () => {
    const nayra = await t.addPlayer();
    let changed = 0;
    t.events.onTournamentChanged(tour.id, () => (changed += 1));
    const res = await send({ player: String(nayra.id), note: 'Me pagó en persona' }, { bytes: await screenshot(), type: 'image/png' });
    expect(res.headers.get('location')).toBe(`/admin/t/${tour.id}/inscritos`);
    const registration = only()!;
    expect(registration).toMatchObject({ source: 'manual', method: 'efectivo', amount: 3000, currency: 'PEN', paidOn: '2026-12-24', note: 'Me pagó en persona', decidedBy: 'admin' });
    expect(registration.proofId).not.toBeNull();
    expect(changed).toBe(1);
    expect(t.mail.sent[0]!.to).toBe(nayra.email);
    expect(await flashText(t, res, sid)).toContain('Nayra quedó inscrito en Relámpago Enero. Le avisamos por correo.');
    const again = await send({ player: String(nayra.id) });
    expect(again.status).toBe(400);
    expect(text(await again.text())).toContain('Nayra ya está inscrito en Relámpago Enero.');
    expect(t.repo.listRegistrations({ playerId: nayra.id })).toHaveLength(1);
  });

  it('keeps euros for Bizum and replaces the payment that was waiting', async () => {
    const nayra = await t.addPlayer();
    const waiting = sendPayment(t.repo, tour.id, nayra.id);
    await send({ player: String(nayra.id), method: 'bizum', amount: '8,00' });
    expect(only()).toMatchObject({ method: 'bizum', currency: 'EUR', amount: 800 });
    expect(t.repo.getRegistration(waiting.id)!.state).toBe('anulado');
  });

  it('asks whether the replaced payment arrived, and keeps track of the money to return', async () => {
    const [nayra, omi, luz] = [addToRegistry(t.repo, 'Nayra'), addToRegistry(t.repo, 'Omi'), addToRegistry(t.repo, 'Luz')];
    const [first, second, third] = [nayra, omi, luz].map((player) => sendPayment(t.repo, tour.id, player.id));
    const form = await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${nayra.id}`);
    expect(text(form)).toContain('¿Llegó ese dinero?');
    expect(form).toMatch(/name="arrived" value="si" checked/);
    await send({ player: String(nayra.id), arrived: 'si' });
    await send({ player: String(omi.id), arrived: 'no' });
    // Without an answer the money is never forgotten.
    await send({ player: String(luz.id) });
    expect([first, second, third].map((r) => t.repo.getRegistration(r!.id)!.refund)).toEqual(['pendiente', 'no', 'pendiente']);
  });

  it('has nothing to return when the replaced request was free', async () => {
    const gratis = openTournament(t.repo, { name: 'Copa Libre', slug: 'copa-libre', feePen: 0, feeEur: 0 });
    const nayra = addToRegistry(t.repo, 'Nayra');
    const asked = submitRegistration(t.repo, gratis.id, nayra.id, { mmr: 4310, roles: [2], payment: null }, new Date('2026-12-24T15:00:00.000Z'));
    if (!asked.ok) throw new Error(asked.error);
    await send({ torneo: String(gratis.id), player: String(nayra.id), amount: '0' });
    expect(t.repo.getRegistration(asked.value.id)).toMatchObject({ state: 'anulado', refund: 'no' });
  });

  it('says who had a registration that was cancelled', async () => {
    const nayra = addToRegistry(t.repo, 'Nayra');
    addToRegistry(t.repo, 'Omi');
    endRegistration(t.repo, sendPayment(t.repo, tour.id, nayra.id).id, 'rechazar', { reason: 'No llegó', refund: 'no' }, 'admin', new Date('2026-12-24T16:00:00.000Z'));
    const list = text(await html(`/admin/pagos/manual?torneo=${tour.id}`));
    expect(list).toContain(`Nayra ${nayra.email}. Perú, 4,000 MMR. Inscripción anulada`);
    expect(list.match(/Inscripción anulada/g)).toHaveLength(1);
  });

  it('needs a reason to exempt, and charges nothing', async () => {
    const who = addToRegistry(t.repo, 'Narumi');
    const res = await send({ player: String(who.id), kind: 'exonerado', reason: ' ' });
    expect(text(await res.text())).toContain('Falta el motivo. Escribe por qué no paga.');
    expect(only()).toBeUndefined();
    await send({ player: String(who.id), kind: 'exonerado', reason: 'Ganador anterior' });
    expect(only()).toMatchObject({ method: 'exonerado', amount: 0, paidOn: null, note: 'Ganador anterior' });
    expect(t.mail.sent.map((message) => message.to)).toEqual([who.email]);
  });

  it('refuses no player, a wrong amount, a future date, a wrong method, a bad file and an unknown tournament', async () => {
    const who = String(addToRegistry(t.repo, 'Narumi').id);
    const say = async (fields: Record<string, string>, file?: { bytes: Uint8Array; type: string }) => text(await (await send({ player: who, ...fields }, file)).text());
    expect(await say({ player: '' })).toContain('Elige un jugador de la lista.');
    expect(await say({ player: '9999' })).toContain('Elige un jugador de la lista.');
    expect(await say({ amount: 'x' })).toContain('Escribe el monto que recibiste, en números.');
    expect(await say({ paidOn: '2027-01-01' })).toContain('Escribe la fecha del pago; no puede ser futura.');
    expect(await say({ method: 'gratis' })).toContain('Elige el medio de pago.');
    expect(await say({}, { bytes: new TextEncoder().encode('no'), type: 'image/png' })).toContain('Ese archivo no se puede adjuntar.');
    expect((await send({ player: who, torneo: '999' })).headers.get('location')).toBe('/admin/pagos/manual');
    expect(only()).toBeUndefined();
  });

  it('creates nobody: a form that still asks for a new player has to choose one', async () => {
    const res = await send({ player: 'new', dota: '555', name: 'MoonRaider', mmr: '3200' });
    expect(res.status).toBe(400);
    expect(text(await res.text())).toContain('Elige un jugador de la lista.');
    expect(t.repo.listPoolPlayers()).toEqual([]);
    expect(only()).toBeUndefined();
  });

  it('warns the admin whenever the player was not told', async () => {
    const [nayra, omi] = [await t.addPlayer(), await t.addPlayer({ name: 'Omi' })];
    t.repo.setPlayerEmail(nayra.id, nayra.email, false);
    const unverified = await flashText(t, await send({ player: String(nayra.id) }), sid);
    expect(unverified).toMatch(/class="flash warn"[^>]*>Nayra quedó inscrito en Relámpago Enero\. Nayra no tiene un correo verificado: avísale tú\.</);
    t.mail.fail = true;
    const failed = await flashText(t, await send({ player: String(omi.id) }), sid);
    expect(failed).toMatch(/class="flash warn"[^>]*>Omi quedó inscrito en Relámpago Enero\. No pudimos enviar el correo: avísale tú\.</);
    expect(t.repo.countRegistrations(tour.id).confirmado).toBe(2);
    expect(t.mail.sent).toEqual([]);
  });
});

describe('a blocked player', () => {
  const MARK = '<span class="pill off">Bloqueado</span>';

  it('is marked in the list, and can be registered by hand', async () => {
    const nayra = await t.addPlayer();
    addToRegistry(t.repo, 'Omi');
    const list = `/admin/pagos/manual?torneo=${tour.id}`;
    expect(await html(list)).not.toContain(MARK);
    t.repo.setPlayerBlocked(nayra.id, true);
    const rows = (await html(list)).split('<li').filter((row) => row.includes(MARK));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('<b>Nayra</b>');
    expect((await send({ player: String(nayra.id) })).status).toBe(303);
    expect(only()?.playerId).toBe(nayra.id);
  });

  it('is marked in the inbox and in the review, and their payment can be confirmed', async () => {
    const nayra = await t.addPlayer();
    const paid = sendPayment(t.repo, tour.id, nayra.id);
    const pages = [`/admin/pagos?torneo=${tour.id}`, `/admin/pagos/${paid.id}`];
    for (const path of pages) expect(await html(path), path).not.toContain(MARK);
    t.repo.setPlayerBlocked(nayra.id, true);
    for (const path of pages) expect(await html(path), path).toContain(MARK);
    const seen = /name="seen" value="([^"]+)"/.exec(await html(pages[1]!))![1]!;
    const ack = /name="ack" value="([^"]*)"/.exec(await html(pages[1]!))?.[1] ?? '';
    await t.post(`/admin/pagos/${paid.id}/confirmar`, { seen, ack }, sid);
    expect(t.repo.getRegistration(paid.id)!.state).toBe('confirmado');
  });

  it('is marked among the observed payments, which can be confirmed there too', async () => {
    const nayra = await t.addPlayer();
    const paid = sendPayment(t.repo, tour.id, nayra.id);
    askCorrection(t.repo, paid.id, 'Falta el número de operación', 'admin', new Date('2026-12-24T16:00:00.000Z'));
    const queue = `/admin/pagos?estado=observado&torneo=${tour.id}`;
    expect(await html(queue)).toContain('<b>Nayra</b>');
    expect(await html(queue)).not.toContain(MARK);
    t.repo.setPlayerBlocked(nayra.id, true);
    const page = await html(queue);
    expect(page).toContain(MARK);
    const [seen, ack] = ['seen', 'ack'].map((name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1] ?? '');
    await t.post(`/admin/pagos/${paid.id}/confirmar`, { seen: seen!, ack: ack! }, sid);
    expect(t.repo.getRegistration(paid.id)!.state).toBe('confirmado');
  });

  it('is marked in the rows of every other queue and in «Inscritos»', async () => {
    const nayra = await t.addPlayer();
    const omi = await t.addPlayer({ name: 'Omi' });
    const paid = sendPayment(t.repo, tour.id, nayra.id);
    sendPayment(t.repo, tour.id, omi.id, { operation: '777' });
    t.repo.setPlayerBlocked(nayra.id, true);
    // Up to the name of the next row: the mark is by this one.
    const marked = async (path: string) => new RegExp(`<b>Nayra</b>\\s*${MARK}`).test(await html(path));
    const others = async (path: string) => new RegExp(`<b>Omi</b>\\s*${MARK}`).test(await html(path));
    expect(await marked(`/admin/pagos?torneo=${tour.id}&ver=${omi.id}`)).toBe(true);
    expect(await marked(`/admin/t/${tour.id}/inscritos?ver=pendientes`)).toBe(true);
    confirmRegistration(t.repo, paid.id, 'admin', t.clock.now);
    expect(await marked(`/admin/pagos?estado=confirmado&torneo=${tour.id}`)).toBe(true);
    expect(await marked(`/admin/t/${tour.id}/inscritos`)).toBe(true);
    endRegistration(t.repo, paid.id, 'anular', { reason: 'No juega', refund: 'no' }, 'admin', t.clock.now);
    expect(await marked(`/admin/pagos?estado=anulado&torneo=${tour.id}`)).toBe(true);
    for (const path of [`/admin/pagos?torneo=${tour.id}`, `/admin/t/${tour.id}/inscritos?ver=pendientes`]) expect(await others(path), path).toBe(false);
  });
});

describe('a payment that changed while the form was open', () => {
  it('is shown before it is replaced', async () => {
    const nayra = addToRegistry(t.repo, 'Nayra');
    const opened = await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${nayra.id}`);
    const before = /name="seen" value="(\d+)"/.exec(opened)![1]!;
    const paid = sendPayment(t.repo, tour.id, nayra.id);
    const res = await send({ player: String(nayra.id), arrived: 'si', seen: before });
    expect(res.status).toBe(400);
    const again = await res.text();
    expect(text(again)).toContain('El pago de Nayra cambió mientras llenabas el formulario. Revisa y vuelve a inscribir.');
    expect(text(again)).toContain('¿Llegó ese dinero?');
    expect(t.repo.getRegistration(paid.id)!.state).toBe('revision');
    const seen = /name="seen" value="(\d+)"/.exec(again)![1]!;
    expect((await send({ player: String(nayra.id), arrived: 'no', seen })).status).toBe(303);
    expect(t.repo.getRegistration(paid.id)).toMatchObject({ state: 'anulado', refund: 'no' });
  });
});

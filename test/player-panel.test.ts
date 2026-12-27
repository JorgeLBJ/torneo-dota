import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { savePaymentMethod, setPaymentVisible } from '../src/services/payment-methods.js';
import { askCorrection, confirmRegistration, endRegistration, submitRegistration } from '../src/services/registrations.js';
import { flashCookie } from './helpers/app.js';
import { cookiesOf, makePlayerApp, PLAYER_PASSWORD, type PlayerApp } from './helpers/player.js';
import { finish, openTournament, screenshot, sendPayment, setUpMethods } from './helpers/registrations.js';

let t: PlayerApp;
let me: { id: number; email: string };
let cookie: string;
let other: { id: number; email: string };

beforeEach(async () => {
  t = await makePlayerApp();
  setUpMethods(t.repo);
  me = await t.addPlayer();
  other = await t.addPlayer({ name: 'Rexo', mmr: 3900 });
  cookie = await t.enter(me.email);
});
afterEach(() => {
  vi.restoreAllMocks();
  t.db.close();
});

const PAY = '/cuenta/torneos/relampago-enero/inscribirme';
const open = (over: Parameters<typeof openTournament>[1] = {}) => openTournament(t.repo, over);
const now = () => t.clock.now;
const page = async (path: string, as = cookie) => (await t.get(path, as)).text();
const registrations = () => t.repo.listRegistrations({ playerId: me.id });
const listen = () => {
  const seen = vi.fn();
  t.events.onRegistrationsChanged(seen);
  return seen;
};

interface Picture {
  bytes: Uint8Array;
  name: string;
  type: string;
}

async function pay(path: string, fields: Record<string, string> = {}, picture: Picture | null | undefined = undefined, as = cookie) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ mmr: '4310', method: 'yape', amount_pen: '30.00', amount_eur: '8.00', operation: '01289044', ...fields })) form.set(key, value);
  const file = picture === undefined ? { bytes: new Uint8Array(await screenshot()), name: 'captura.png', type: 'image/png' } : picture;
  if (file) form.set('proof', new Blob([file.bytes as BlobPart], { type: file.type }), file.name);
  return t.upload(path, form, as);
}

const observe = (id: number) => askCorrection(t.repo, id, 'La captura está cortada.', 'admin', now());
const confirm = (id: number) => confirmRegistration(t.repo, id, 'admin', now());
const reject = (id: number) => endRegistration(t.repo, id, 'rechazar', { reason: 'No encuentro el abono.', refund: 'no' }, 'admin', now());

describe('the panel', () => {
  it('offers every open tournament with its price and places, the active one first', async () => {
    open();
    const league = open({ name: 'Liga de Verano', slug: 'liga-verano', feePen: 4000, feeEur: 1000, seats: 35 });
    open({ name: 'Copa Cerrada', slug: 'copa-cerrada', registration: 'cerrada' });
    t.repo.setActiveTournament(league.id);
    const html = await page('/cuenta');
    for (const text of ['Hola, Nayra', 'Hay dos torneos con inscripciones abiertas y todavía no estás inscrito.', 'S/ 40.00', '10.00 € desde Europa', 'Quedan 35 cupos', PAY, 'Relámpago Enero', 'Tu ficha', 'MMR 4,310', 'Por corroborar']) expect(html).toContain(text);
    expect(html.indexOf('Liga de Verano')).toBeLessThan(html.indexOf('Relámpago Enero'));
    expect(html).not.toContain('Copa Cerrada');
  });

  it('says so when no tournament takes registrations', async () => {
    open({ registration: 'cerrada' });
    const html = await page('/cuenta');
    expect(html).toContain('No hay torneos con inscripciones abiertas');
    expect(html).toContain('href="/cuenta/pagos"');
  });

  it('tells the state of a registration, even when the tournament takes no more', async () => {
    const tournament = open({ seats: 1 });
    const { id } = sendPayment(t.repo, tournament.id, me.id);
    let html = await page('/cuenta');
    for (const text of ['En revisión', 'con Yape', `/cuenta/inscripciones/${id}`, 'Recibimos tu captura.']) expect(html).toContain(text);
    observe(id);
    html = await page('/cuenta');
    for (const text of ['Falta corregir', '«La captura está cortada.»', 'Enviar otra captura']) expect(html).toContain(text);
    confirm(id);
    html = await page('/cuenta');
    for (const text of ['Inscrito', 'Tu cupo está confirmado.', 'Ver mi inscripción', 'Por corroborar']) expect(html).toContain(text);
    t.repo.setPlayerChecked(me.id, 'admin', t.repo.getPoolPlayer(me.id)!.recheckAt);
    expect(await page('/cuenta')).not.toContain('Por corroborar');
  });

  it('shows why the last registration ended and lets the player try again only while it is possible', async () => {
    const tournament = open();
    const { id } = sendPayment(t.repo, tournament.id, me.id);
    reject(id);
    let html = await page('/cuenta');
    for (const text of ['Rechazado', '«No encuentro el abono.»', 'Volver a inscribirme', PAY]) expect(html).toContain(text);
    t.repo.updateTournament(tournament.id, { registration: 'cerrada' });
    html = await page('/cuenta');
    expect(html).toContain('«No encuentro el abono.»');
    expect(html).not.toContain('Volver a inscribirme');

    t.repo.updateTournament(tournament.id, { registration: 'abierta' });
    const again = sendPayment(t.repo, tournament.id, me.id);
    confirm(again.id);
    endRegistration(t.repo, again.id, 'anular', { reason: 'No podrás jugar.', refund: 'hecha' }, 'admin', now());
    html = await page('/cuenta');
    for (const text of ['Anulada', '«No podrás jugar.»', 'Devuelto S/ 30.00 el 25 dic', 'Volver a inscribirme']) expect(html).toContain(text);
  });
});

describe('registering and paying', () => {
  it('shows every account the tournament accepts, with holder, amounts, message and the QR, as plain radio buttons', async () => {
    open();
    savePaymentMethod(t.repo, 'yape', t.repo.getPaymentMethod('yape'), { image: new Uint8Array([1]), fileName: 'qr.png' }, 'admin');
    let html = await page(PAY);
    for (const text of ['Marco Salas', 'Lucía Ferrer', '900 000 001', '00219100000000000109', '600 000 000', 'ES91 2100 0418 4502 0005 1332', 'data-copy="900000001"', 'data-copy="30.00"', 'data-copy="8.00"', 'S/ 30.00', '8.00 €', '/cuenta/qr/yape?v=', 'Guardar QR', 'Sube la captura completa', 'name="amount_pen"', 'name="amount_eur"', 'name="proof"']) expect(html).toContain(text);
    for (const method of ['yape', 'bcp', 'bizum', 'iban']) expect(html).toMatch(new RegExp(`type="radio" name="method"[^>]*value="${method}"`));
    expect(await page(`${PAY}?medio=bizum`)).toMatch(/value="bizum" checked/);

    setPaymentVisible(t.repo, 'bizum', false, 'admin');
    t.repo.updateTournament(t.repo.getTournamentBySlug('relampago-enero')!.id, { payMessage: 'Pon tu apodo en el concepto.' });
    html = await page(PAY);
    expect(html).toContain('Pon tu apodo en el concepto.');
    expect(html).not.toContain('600 000 000');
  });

  it('says so instead of an empty list when no method can be used', async () => {
    open({ payMethods: [] });
    const html = await page(PAY);
    expect(html).toContain('Todavía no hay medios de pago');
    expect(html).not.toContain('name="proof"');
  });

  it('stores the payment with its screenshot once and tells the organizer', async () => {
    const tournament = open();
    const seen = listen();
    const res = await pay(PAY, { method: 'bizum', amount_eur: '8,00', operation: '' });
    expect([res.status, res.headers.get('location')]).toEqual([303, `${PAY}?enviada=1`]);
    const [row] = registrations();
    expect(row).toMatchObject({ tournamentId: tournament.id, state: 'revision', method: 'bizum', currency: 'EUR', amount: 800, fee: 800, operation: null });
    expect(t.repo.getRegistrationProof(row!.id, row!.proofId!)!.subarray(8, 12).toString()).toBe('WEBP');
    expect(seen).toHaveBeenCalledTimes(1);
    const sent = await page(`${PAY}?enviada=1`);
    for (const text of ['Captura enviada', 'está en revisión', 'Enviaste tu captura', `/cuenta/inscripciones/${row!.id}`]) expect(sent).toContain(text);

    const again = await pay(PAY);
    expect(again.headers.get('location')).toBe(`/cuenta/inscripciones/${row!.id}`);
    expect((await t.get(PAY, cookie)).headers.get('location')).toBe(`/cuenta/inscripciones/${row!.id}`);
    expect(registrations()).toHaveLength(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed when something is wrong and asks for the file again', async () => {
    open();
    const res = await pay(PAY, { method: 'bcp', amount_pen: 'treinta', operation: '12-AB' });
    const html = await res.text();
    expect(res.status).toBe(400);
    for (const text of ['Escribe el monto que pagaste, en números.', 'Solo lleva números.', 'value="treinta"', 'value="12-AB"', 'Tienes que adjuntar la captura otra vez.']) expect(html).toContain(text);
    expect(html).toMatch(/value="bcp" checked/);
    expect(registrations()).toEqual([]);
  });

  it('counts one place in singular, on the panel and on the form', async () => {
    open({ seats: 1 });
    for (const path of ['/cuenta', PAY]) {
      const html = await page(path);
      expect(html).toContain('Queda 1 cupo');
      expect(html).not.toContain('Quedan 1 cupos');
    }
  });

  it('comes back to the form when the upload is too big to be read', async () => {
    const tournament = open();
    const huge = { bytes: new Uint8Array(9.5 * 1024 * 1024), name: 'enorme.png', type: 'image/png' };
    const sent = await pay(PAY, {}, huge);
    expect([sent.status, sent.headers.get('location')]).toEqual([303, PAY]);
    const back = await page(PAY, `${cookie}; ${cookiesOf(sent)}`);
    expect(back).toContain('La imagen es demasiado grande: el máximo es 8 MB.');
    expect(registrations()).toHaveLength(0);

    const mine = sendPayment(t.repo, tournament.id, me.id);
    observe(mine.id);
    const again = await pay(`/cuenta/inscripciones/${mine.id}`, {}, huge);
    expect([again.status, again.headers.get('location')]).toEqual([303, `/cuenta/inscripciones/${mine.id}`]);
  });

  it('refuses a missing screenshot, one that is not an image and one over 8 MB', async () => {
    open();
    expect(await (await pay(PAY, {}, null)).text()).toContain('Adjunta la captura de tu pago.');
    const pdf = await pay(PAY, {}, { bytes: new TextEncoder().encode('%PDF-1.7'), name: 'comprobante.pdf', type: 'image/png' });
    expect(pdf.status).toBe(400);
    const text = await pdf.text();
    expect(text).toContain('comprobante.pdf no se puede adjuntar');
    expect(text).toContain('JPG, PNG o WebP de hasta 8 MB');
    const big = new Uint8Array(8 * 1024 * 1024 + 1);
    big.set(await screenshot());
    expect((await pay(PAY, {}, { bytes: big, name: 'grande.png', type: 'image/png' })).status).toBe(400);
    expect(registrations()).toEqual([]);
  });

  it('refuses a method the tournament does not take', async () => {
    open({ payMethods: ['yape'] });
    for (const method of ['bizum', 'efectivo', 'exonerado', '']) {
      const res = await pay(PAY, { method });
      expect([res.status, (await res.text()).includes('Elige un medio de pago.')]).toEqual([400, true]);
    }
    expect(registrations()).toEqual([]);
  });

  it('says that an empty file cannot be attached, instead of missing it', async () => {
    open();
    const html = await (await pay(PAY, {}, { bytes: new Uint8Array(), name: 'vacia.png', type: 'image/png' })).text();
    expect(html).toContain('vacia.png no se puede adjuntar');
    expect(html).toContain('El archivo está vacío. Elige otra captura.');
    expect(html).not.toContain('Falta la captura');
    expect(registrations()).toEqual([]);
  });

  it('takes no registration for a tournament that already has a champion', async () => {
    const played = open();
    finish(t.repo, played);
    expect(await page('/cuenta')).not.toContain(PAY);
    expect(await page(PAY)).toContain('Relámpago Enero ya terminó, así que ya no puedes pagar.');
    expect((await pay(PAY)).status).toBe(303);
    expect(registrations()).toEqual([]);
  });

  it('limits how many screenshots one player uploads', async () => {
    open();
    for (let i = 0; i < 10; i++) expect((await pay(PAY, { operation: 'x' })).status).toBe(400);
    const res = await pay(PAY);
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('Subiste demasiadas capturas seguidas.');
    expect(registrations()).toEqual([]);
  });

  it('takes a free tournament without method or screenshot', async () => {
    open({ feePen: 0, feeEur: 0 });
    const html = await page(PAY);
    expect(html).toContain('No tienes que pagar ni adjuntar ninguna captura.');
    expect(html).not.toContain('name="proof"');
    expect(html).not.toContain('name="method"');
    const seen = listen();
    const res = await t.post(PAY, { mmr: '4310' }, cookie);
    expect(res.headers.get('location')).toBe(`${PAY}?enviada=1`);
    expect(registrations()).toMatchObject([{ state: 'revision', method: 'gratis', amount: 0 }]);
    expect(seen).toHaveBeenCalledTimes(1);
    const sent = await page(`${PAY}?enviada=1`);
    expect(sent).toContain('Solicitud enviada');
    expect(sent).not.toContain('Ver mi inscripción');
  });

  it('closes the door when full or closed and offers the other open tournament', async () => {
    const tournament = open({ seats: 1, registrationClosesAt: '2027-01-11T05:00:00.000Z' });
    open({ name: 'Liga de Verano', slug: 'liga-verano' });
    confirm(sendPayment(t.repo, tournament.id, other.id).id);
    let html = await page(PAY);
    for (const text of ['Cupos completos', 'ya tiene 1 de 1 inscritos confirmados', 'Liga de Verano', '/cuenta/torneos/liga-verano/inscribirme']) expect(html).toContain(text);
    expect((await pay(PAY)).headers.get('location')).toBe(PAY);

    t.clock.now = new Date('2027-01-12T12:00:00.000Z');
    cookie = await t.enter(me.email);
    html = await page(PAY);
    expect(html).toContain('Inscripciones cerradas');
    expect(html).toContain('cerraron el domingo 10 de enero a las 23:59');
    expect((await pay(PAY)).headers.get('location')).toBe(PAY);
    expect(registrations()).toEqual([]);
  });

  it('sends unknown, archived and never opened tournaments back to the panel', async () => {
    open({ registration: 'sin' });
    const gone = open({ name: 'Viejo', slug: 'viejo' });
    t.repo.archiveTournament(gone.id);
    for (const slug of ['relampago-enero', 'viejo', 'nada']) {
      for (const res of [await t.get(`/cuenta/torneos/${slug}/inscribirme`, cookie), await pay(`/cuenta/torneos/${slug}/inscribirme`)]) {
        expect([res.status, res.headers.get('location')]).toEqual([303, '/cuenta']);
        expect(await page('/cuenta', `${cookie}; ${flashCookie(res)}`)).toContain('Ese torneo no está disponible.');
      }
    }
    expect(registrations()).toEqual([]);
  });
});

describe('one registration', () => {
  let tournament: Tournament;
  let id: number;
  let path: string;
  beforeEach(() => {
    tournament = open();
    id = sendPayment(t.repo, tournament.id, me.id).id;
    path = `/cuenta/inscripciones/${id}`;
  });

  it('shows what was sent, the history and the screenshot, only to its owner', async () => {
    const html = await page(path);
    const proof = `/cuenta/capturas/${id}/${t.repo.getRegistration(id)!.proofId}`;
    for (const text of ['Mi inscripción', 'En revisión', 'Relámpago Enero', 'Lo que pasó', 'Enviaste tu captura', 'El organizador revisa el pago', 'Lo que enviaste', 'S/ 30.00', '01289044', proof, 'Reemplazar captura']) expect(html).toContain(text);
    const image = await t.get(proof, cookie);
    expect([image.status, image.headers.get('content-type'), image.headers.get('x-content-type-options'), image.headers.get('cache-control')]).toEqual([200, 'image/webp', 'nosniff', 'private, no-store']);

    const rexo = await t.enter(other.email);
    for (const res of [await t.get(path, rexo), await t.get(proof, rexo), await pay(path, {}, undefined, rexo), await t.get('/cuenta/inscripciones/999', cookie), await t.get('/cuenta/inscripciones/x', cookie), await t.get(`/cuenta/capturas/${id}/999`, cookie)]) {
      expect(res.status).toBe(404);
    }
    expect(t.repo.listRegistrationEvents(id)).toHaveLength(1);
    expect((await t.get(proof)).status).toBe(303);
  });

  it('takes a new screenshot for an observed payment', async () => {
    observe(id);
    let html = await page(path);
    for (const text of ['Necesita corrección', 'El organizador pidió una corrección', '«La captura está cortada.»', 'Envía una nueva captura', 'Captura anterior', 'value="01289044"', 'value="30.00"']) expect(html).toContain(text);
    const seen = listen();
    const first = t.repo.getRegistration(id)!.proofId;
    const res = await pay(path, { operation: '555' });
    expect([res.status, res.headers.get('location')]).toEqual([303, `${path}?reenviada=1`]);
    expect(t.repo.getRegistration(id)).toMatchObject({ state: 'revision', operation: '555', message: null });
    expect(t.repo.getRegistration(id)!.proofId).toBeGreaterThan(first!);
    expect(seen).toHaveBeenCalledTimes(1);
    html = await page(`${path}?reenviada=1`);
    for (const text of ['Captura enviada', 'Enviaste otra captura']) expect(html).toContain(text);
  });

  it('keeps the old payment when the new one is wrong', async () => {
    observe(id);
    const res = await pay(path, { operation: 'abc' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('value="abc"');
    expect(html).toContain('Tienes que adjuntar la captura otra vez.');
    expect(await (await pay(path, {}, null)).text()).toContain('Adjunta la captura de tu pago.');
    expect(t.repo.getRegistration(id)).toMatchObject({ state: 'observado', operation: '01289044' });
  });

  it('refuses a new screenshot once it was decided', async () => {
    confirm(id);
    const seen = listen();
    const res = await pay(path, { operation: '555' });
    expect(res.headers.get('location')).toBe(path);
    expect(await page(path, `${cookie}; ${flashCookie(res)}`)).toContain('Este pago ya cambió de estado.');
    expect(t.repo.getRegistration(id)).toMatchObject({ state: 'confirmado', operation: '01289044' });
    expect(seen).not.toHaveBeenCalled();
  });

  it('takes no new screenshot once the tournament is archived', async () => {
    observe(id);
    t.repo.archiveTournament(tournament.id);
    expect(await page(path)).not.toContain('name="proof"');
    const res = await pay(path, { operation: '555' });
    expect(res.headers.get('location')).toBe(path);
    expect(t.repo.getRegistration(id)).toMatchObject({ state: 'observado', operation: '01289044' });
  });

  it('tells the place of a confirmed player', async () => {
    confirm(sendPayment(t.repo, tournament.id, other.id).id);
    t.wait(1000);
    confirm(id);
    const html = await page(path);
    for (const text of ['Inscrito', 'Eres el jugador 2 de 30', 'Tu cupo está asegurado.', 'Pago confirmado']) expect(html).toContain(text);
    expect(html).not.toContain('name="proof"');
  });

  it('shows a rejected payment and a cancelled place with their refund', async () => {
    reject(id);
    let html = await page(path);
    for (const text of ['El organizador rechazó tu pago', '«No encuentro el abono.»', 'Pago rechazado', 'Volver a inscribirme']) expect(html).toContain(text);

    const again = sendPayment(t.repo, tournament.id, me.id).id;
    confirm(again);
    endRegistration(t.repo, again, 'anular', { reason: 'No podrás jugar.', refund: 'pendiente' }, 'admin', now());
    html = await page(`/cuenta/inscripciones/${again}`);
    for (const text of ['Tu inscripción se anuló', 'No podrás jugar.', 'Devolución pendiente: el organizador te devolverá S/ 30.00', 'Inscripción anulada', 'Volver a inscribirme']) expect(html).toContain(text);
  });
});

describe('my payments', () => {
  it('lists every payment of the player and nobody else’s', async () => {
    expect(await page('/cuenta/pagos')).toContain('Todavía no tienes pagos');
    const tournament = open();
    const free = open({ name: 'Gratis', slug: 'gratis', feePen: 0, feeEur: 0 });
    submitRegistration(t.repo, free.id, me.id, { mmr: 4310, payment: null }, now());
    sendPayment(t.repo, tournament.id, other.id);
    expect(await page('/cuenta/pagos')).toContain('Todavía no tienes pagos');
    const { id } = sendPayment(t.repo, tournament.id, me.id);
    const html = await page('/cuenta/pagos');
    for (const text of ['Relámpago Enero', 'Yape, 25 dic 2026', 'S/ 30.00', 'En revisión', `/cuenta/inscripciones/${id}`]) expect(html).toContain(text);
    expect(html.match(/\/cuenta\/inscripciones\//g)).toHaveLength(1);
  });
});

describe('my record', () => {
  const post = (path: string, form: Record<string, string | string[]>, as = cookie) => t.post(path, form, as);

  it('shows the competitive data as read only and the Dota ID form while it is not corroborated', async () => {
    let html = await page('/cuenta/ficha');
    for (const text of ['Mi ficha', 'Solo lo cambia el organizador', '4,310', 'Ancestral', '/assets/ranks/rank-6.png', 'Es el que indicaste. El organizador lo revisa y puede corregirlo. No frena tu inscripción ni tu pago.', 'Tu MMR lo actualizas cada vez que te inscribes a un torneo.', 'action="/cuenta/ficha/roles"', 'action="/cuenta/ficha/dota"', 'nayra@correo.example', 'Verificado']) expect(html).toContain(text);
    expect(html).not.toContain('name="mmr"');
    expect(html).not.toContain('wa.me');
    t.repo.setHelpWhatsapp('+51 900 000 001');
    t.repo.setPlayerChecked(me.id, 'admin');
    html = await page('/cuenta/ficha');
    expect(html).toContain('Corroborado');
    expect(html).toContain('https://wa.me/51900000001');
    expect(html).not.toContain('/cuenta/ficha/dota');
    expect(html).not.toContain('Es el MMR que indicaste');
  });

  it('lets the player choose their roles and region, corroborated or not, and nothing else', async () => {
    const seen = listen();
    const chosen = (html: string) => [...html.matchAll(/name="roles" value="(\d)" checked/g)].map((match) => match[1]);
    t.repo.updatePoolPlayer(me.id, { ...t.repo.getPoolPlayer(me.id)!, notes: 'Llega tarde' });
    t.repo.setPlayerChecked(me.id, 'admin');
    const before = t.repo.getPoolPlayer(me.id)!;
    expect(chosen(await page('/cuenta/ficha'))).toEqual([]);
    const res = await post('/cuenta/ficha/roles', { roles: ['5', '4', '4', '9', 'constructor'], region: 'EU', mmr: '9999', name: 'Otro' });
    expect([res.status, res.headers.get('location')]).toEqual([303, '/cuenta/ficha']);
    expect(t.repo.getPoolPlayer(me.id)).toEqual({ ...before, roles: [4, 5], region: 'EU', updatedAt: expect.any(String) });
    // The public page lists both, so whoever is looking at it gets them.
    expect(seen).toHaveBeenCalledTimes(1);
    const html = await page('/cuenta/ficha', `${cookie}; ${flashCookie(res)}`);
    expect(html).toContain('Roles y región guardados');
    expect(chosen(html)).toEqual(['4', '5']);
    expect(html).toMatch(/<option value="EU" selected/);
    await post('/cuenta/ficha/roles', { region: 'EU' });
    expect(t.repo.getPoolPlayer(me.id)!.roles).toEqual([]);
    expect(t.repo.getPoolPlayer(other.id)).toMatchObject({ roles: [], region: 'PE' });
  });

  it('refuses a region that is not in the list and keeps what was marked', async () => {
    for (const region of ['', 'US']) {
      const res = await post('/cuenta/ficha/roles', { roles: ['2'], region });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain('Elige tu región de la lista.');
      expect(html).toMatch(/name="roles" value="2" checked/);
    }
    expect(t.repo.getPoolPlayer(me.id)).toMatchObject({ roles: [], region: 'PE' });
  });

  it('asks for the roles in the panel until there are some', async () => {
    expect(await page('/cuenta')).toContain('Todavía no elegiste tus roles.');
    await post('/cuenta/ficha/roles', { roles: ['1'], region: 'PE' });
    expect(await page('/cuenta')).not.toContain('Todavía no elegiste tus roles.');
  });

  it('saves a new Dota ID only while nobody corroborated it', async () => {
    t.dota.answers.set(555555, { nick: 'Otra', rankTier: 53 });
    t.repo.updatePoolPlayer(other.id, { ...t.repo.getPoolPlayer(other.id)!, accountId: 777777 });
    for (const [dota, error] of [['', 'Escribe tu ID de Dota.'], ['12a', 'solo lleva números'], ['777777', 'Ese ID de Dota ya está en otra cuenta.']] as const) {
      const res = await post('/cuenta/ficha/dota', { dota });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(error);
    }
    const res = await post('/cuenta/ficha/dota', { dota: '555555' });
    expect(res.headers.get('location')).toBe('/cuenta/ficha');
    expect(t.repo.getPoolPlayer(me.id)).toMatchObject({ accountId: 555555, dotaNick: 'Otra', apiRankTier: 53, mmr: 4310, name: 'Nayra' });

    t.repo.setPlayerChecked(me.id, 'admin');
    const late = await post('/cuenta/ficha/dota', { dota: '666666' });
    expect(await page('/cuenta/ficha', `${cookie}; ${flashCookie(late)}`)).toContain('Tu ID ya está corroborado');
    expect(t.repo.getPoolPlayer(me.id)).toMatchObject({ accountId: 555555 });
  });

  it('changes the email only after the code sent to the new one', async () => {
    for (const [email, error] of [['nayra', 'Escribe un correo válido.'], [me.email, 'Ese ya es tu correo.'], [other.email, 'Ese correo ya tiene una cuenta.']] as const) {
      const res = await post('/cuenta/ficha/correo', { email, mailPass: PLAYER_PASSWORD });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(error);
    }
    expect(t.mail.sent).toEqual([]);
    const res = await post('/cuenta/ficha/correo', { email: 'Nueva@correo.example', mailPass: PLAYER_PASSWORD });
    expect(res.headers.get('location')).toBe('/cuenta/codigo');
    expect(t.repo.getPoolPlayer(me.id)!.email).toBe(me.email);
    const jar = cookiesOf(res, cookie);
    const done = await post('/cuenta/codigo', { code: t.mail.codeFor('nueva@correo.example') }, jar);
    expect(done.headers.get('location')).toBe('/cuenta/ficha');
    expect(t.repo.getPoolPlayer(me.id)!.email).toBe('nueva@correo.example');
  });

  it('asks for the current password before sending a code to a new email', async () => {
    const mailForm = async (body: Record<string, string>) => {
      const res = await post('/cuenta/ficha/correo', body);
      const html = await res.text();
      // The form stays open with what was typed, except the password.
      expect(html).toContain('<details class="record-change" open="">');
      expect(html).not.toContain('otra-clave-1');
      return [res.status, html] as const;
    };
    expect(await page('/cuenta/ficha')).toMatch(/<form[^>]*action="\/cuenta\/ficha\/correo"[\s\S]*?<input id="mailPass" name="mailPass" type="password"[^>]*autocomplete="current-password"/);
    for (const [body, error] of [
      [{}, 'Escribe tu contraseña actual.'],
      [{ mailPass: '' }, 'Escribe tu contraseña actual.'],
      [{ mailPass: 'otra-clave-1' }, 'Esa no es tu contraseña actual.'],
      [{ mailPass: ` ${PLAYER_PASSWORD}` }, 'Esa no es tu contraseña actual.'],
    ] as [Record<string, string>, string][]) {
      const [status, html] = await mailForm({ email: 'nueva@correo.example', ...body });
      expect([status, html.includes(error), html.includes('value="nueva@correo.example"')]).toEqual([400, true, true]);
    }
    // Both mistakes at once, and nobody else's address is told to who does not know the password.
    const [, both] = await mailForm({ email: 'nayra', mailPass: '' });
    expect([both.includes('Escribe un correo válido.'), both.includes('Escribe tu contraseña actual.')]).toEqual([true, true]);
    expect((await mailForm({ email: other.email, mailPass: 'otra-clave-1' }))[1]).not.toContain('ya tiene una cuenta');
    expect(t.mail.sent).toEqual([]);
    expect(t.db.prepare('SELECT COUNT(*) FROM email_codes').pluck().get()).toBe(0);
    expect(t.repo.getPoolPlayer(me.id)!.email).toBe(me.email);
  });

  it('limits guessing the current password there with the very limits of signing in', async () => {
    const guess = () => post('/cuenta/ficha/correo', { email: 'nueva@correo.example', mailPass: 'mala-clave' });
    for (let i = 0; i < 4; i += 1) expect((await guess()).status).toBe(400);
    // The right one clears the count, as signing in does: a player who corrects the address is never shut out.
    expect((await post('/cuenta/ficha/correo', { email: other.email, mailPass: PLAYER_PASSWORD })).status).toBe(400);
    for (let i = 0; i < 5; i += 1) expect((await guess()).status).toBe(400);
    for (const res of [
      await guess(),
      await post('/cuenta/ficha/correo', { email: 'nueva@correo.example', mailPass: PLAYER_PASSWORD }),
      await post('/cuenta/ficha/contrasena', { current: PLAYER_PASSWORD, pass: 'nueva-clave-1' }),
      await t.post('/cuenta/entrar', { email: me.email, pass: PLAYER_PASSWORD }),
    ]) expect(res.status).toBe(429);
    expect(t.mail.sent).toEqual([]);
  });

  it('changes the password with the current one and signs the other devices out', async () => {
    const phone = await t.enter(me.email);
    for (const [current, pass, error] of [['otra-clave-1', 'nueva-clave-1', 'Esa no es tu contraseña actual.'], ['', 'nueva-clave-1', 'Escribe tu contraseña actual.'], [PLAYER_PASSWORD, 'corta', '8 caracteres']] as const) {
      const res = await post('/cuenta/ficha/contrasena', { current, pass });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(error);
    }
    const res = await post('/cuenta/ficha/contrasena', { current: PLAYER_PASSWORD, pass: 'nueva-clave-1' });
    expect(res.headers.get('location')).toBe('/cuenta/ficha');
    const fresh = cookiesOf(res, cookie);
    expect(await page('/cuenta/ficha', `${fresh}; ${flashCookie(res)}`)).toContain('Contraseña cambiada');
    expect((await t.get('/cuenta', phone)).status).toBe(303);
    expect((await t.get('/cuenta', cookie)).status).toBe(303);
    expect((await t.post('/cuenta/entrar', { email: me.email, pass: 'nueva-clave-1' })).status).toBe(303);
  });

  it('limits guessing the current password', async () => {
    let res = await post('/cuenta/ficha/contrasena', { current: 'mala-clave', pass: 'nueva-clave-1' });
    for (let i = 0; i < 12 && res.status !== 429; i++) res = await post('/cuenta/ficha/contrasena', { current: 'mala-clave', pass: 'nueva-clave-1' });
    expect(res.status).toBe(429);
  });
});

describe('the Yape QR', () => {
  it('is served to signed-in players while Yape is shown', async () => {
    expect((await t.get('/cuenta/qr/yape', cookie)).status).toBe(404);
    savePaymentMethod(t.repo, 'yape', t.repo.getPaymentMethod('yape'), { image: new Uint8Array([1, 2]), fileName: 'qr.png' }, 'admin');
    const res = await t.get('/cuenta/qr/yape', cookie);
    expect([res.status, res.headers.get('content-type'), res.headers.get('x-content-type-options'), res.headers.get('cache-control')]).toEqual([200, 'image/webp', 'nosniff', 'private, no-store']);
    expect((await t.get('/cuenta/qr/yape')).status).toBe(303);
    setPaymentVisible(t.repo, 'yape', false, 'admin');
    expect((await t.get('/cuenta/qr/yape', cookie)).status).toBe(404);
  });
});

describe('what the independent check found', () => {
  it('never drops a payment in silence when the tournament became free', async () => {
    const tournament = open();
    t.repo.updateTournament(tournament.id, { feePen: 0, feeEur: 0 });
    const res = await pay(PAY);
    expect(res.headers.get('location')).toBe(PAY);
    // Without the screenshot too: only the page that asked for money sends a method.
    expect((await pay(PAY, {}, null)).headers.get('location')).toBe(PAY);
    expect(registrations()).toEqual([]);
    expect(await page(PAY, `${cookie}; ${flashCookie(res)}`)).toContain('Este torneo ahora es gratis: no tienes que pagar. Si ya pagaste, escribe al organizador.');
  });

  it('asks for the Dota ID with words for who already has an account', async () => {
    const html = await (await t.post('/cuenta/ficha/dota', { dota: ' ' }, cookie)).text();
    expect(html).toContain('Escribe tu ID de Dota. Es obligatorio y solo lleva números.');
    expect(html).not.toContain('Sin él no puedes');
  });
});

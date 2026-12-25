import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import { flashText } from './helpers/app.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { endRegistration, submitRegistration } from '../src/services/registrations.js';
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

afterEach(() => vi.restoreAllMocks());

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
    expect(searched).toContain('Papuchini');
    expect(searched).not.toContain('<b>Zippo</b>');
  });

  it('warns over the places without stopping', async () => {
    const free = addToRegistry(t.repo, 'Papuchini');
    await send({ player: String(addToRegistry(t.repo, 'Hunter').id) });
    t.repo.updateTournament(tour.id, { seats: 1 });
    expect(text(await html(`/admin/pagos/manual?torneo=${tour.id}&jugador=${free.id}`))).toContain('Los cupos están completos (1 de 1). Puedes inscribir de todas formas.');
    await send({ player: String(free.id) });
    expect(t.repo.getLiveRegistration(tour.id, free.id)?.state).toBe('confirmado');
  });

  it('asks Dota for the nickname of a new player, keeping what was typed', async () => {
    t.dota.answers.set(555, { nick: 'MoonRaider', rankTier: 62 });
    const page = await html(`/admin/pagos/manual?consultar=1&torneo=${tour.id}&player=new&dota=555&mmr=3200&note=Hola`);
    expect(text(page)).toContain('Dota dice: MoonRaider');
    expect(page).toContain('value="MoonRaider"');
    expect(page).toContain('value="3200"');
    expect(page).toContain('Hola');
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
    const asked = submitRegistration(t.repo, gratis.id, nayra.id, null, new Date('2026-12-24T15:00:00.000Z'));
    if (!asked.ok) throw new Error(asked.error);
    await send({ torneo: String(gratis.id), player: String(nayra.id), amount: '0' });
    expect(t.repo.getRegistration(asked.value.id)).toMatchObject({ state: 'anulado', refund: 'no' });
  });

  it('says who had a registration that was cancelled', async () => {
    const nayra = addToRegistry(t.repo, 'Nayra');
    addToRegistry(t.repo, 'Omi');
    endRegistration(t.repo, sendPayment(t.repo, tour.id, nayra.id).id, 'rechazar', { reason: 'No llegó', refund: 'no' }, 'admin', new Date('2026-12-24T16:00:00.000Z'));
    const list = text(await html(`/admin/pagos/manual?torneo=${tour.id}`));
    expect(list).toMatch(/Nayra Perú, 4,000 MMR\. Inscripción anulada/);
    expect(list.match(/Inscripción anulada/g)).toHaveLength(1);
  });

  it('needs a reason to exempt, and charges nothing', async () => {
    const who = addToRegistry(t.repo, 'Narumi');
    const res = await send({ player: String(who.id), kind: 'exonerado', reason: ' ' });
    expect(text(await res.text())).toContain('Falta el motivo. Escribe por qué no paga.');
    expect(only()).toBeUndefined();
    await send({ player: String(who.id), kind: 'exonerado', reason: 'Ganador anterior' });
    expect(only()).toMatchObject({ method: 'exonerado', amount: 0, paidOn: null, note: 'Ganador anterior' });
    expect(t.mail.sent).toEqual([]);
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

  it('creates a new player with Dota ID, name and MMR', async () => {
    const fields = { player: 'new', dota: '555', name: 'MoonRaider', mmr: '3200' };
    await send(fields);
    const player = t.repo.findPoolPlayerByAccount(555)!;
    expect(player).toMatchObject({ name: 'MoonRaider', mmr: 3200, region: 'PE', mmrDeclared: false, account: 'sin' });
    expect(only()?.playerId).toBe(player.id);
  });

  it('asks for every field of a new player and never repeats a Dota ID', async () => {
    addToRegistry(t.repo, 'Otro', { accountId: 42 });
    const say = async (fields: Record<string, string>) => text(await (await send({ player: 'new', dota: '7', name: 'Nuevo', mmr: '0', ...fields })).text());
    expect(await say({ dota: '' })).toContain('Falta el ID de Dota. Es obligatorio para registrar a un jugador.');
    expect(await say({ dota: '42' })).toContain('Ese ID de Dota ya es de Otro. Búscalo en la lista.');
    expect(await say({ name: ' ' })).toContain('Falta el nombre en el torneo.');
    expect(await say({ mmr: '' })).toContain('Falta el MMR. Es obligatorio; si no tiene, pon 0.');
    expect(await say({ amount: '' })).toContain('Escribe el monto que recibiste, en números.');
    expect(t.repo.listPoolPlayers().map((p) => p.name)).toEqual(['Otro']);
  });

  it('leaves no player behind when the registration is refused', async () => {
    const real = t.repo.getTournamentById;
    let asked = 0;
    // Deleted by somebody else while the form was being read.
    vi.spyOn(t.repo, 'getTournamentById').mockImplementation((id) => (t.repo.listPoolPlayers().length > 0 && ++asked > 0 ? undefined : real(id)));
    const res = await send({ player: 'new', dota: '7', name: 'Nuevo', mmr: '0' });
    expect([res.status, asked > 0]).toEqual([400, true]);
    expect(text(await res.text())).toContain('Ese torneo ya no existe.');
    expect(t.repo.listPoolPlayers()).toEqual([]);
  });

  it('registers with Enter instead of asking Dota', async () => {
    const page = await html(`/admin/pagos/manual?torneo=${tour.id}`);
    const form = page.slice(page.indexOf('<form class="manual"'));
    // The browser presses the first submit button of the form.
    const first = /<button(?![^>]*form="manual-find")[^>]*type="submit"[^>]*>/.exec(form)![0];
    expect(first).not.toContain('formaction');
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

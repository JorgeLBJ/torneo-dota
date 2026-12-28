import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tournament } from '../src/db/repository.js';
import type { RegistrationRow } from '../src/db/registrations.js';
import { askCorrection, confirmRegistration, endRegistration, resubmitRegistration, submitRegistration } from '../src/services/registrations.js';
import { flashText } from './helpers/app.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

const MOVED = 'Este pago ya cambió de estado. Mira cómo quedó antes de seguir.';

let t: PlayerApp;
let sid: string;
let tour: Tournament;
let nayra: { id: number; email: string };
let reg: RegistrationRow;

beforeEach(async () => {
  t = await makePlayerApp();
  sid = await t.login();
  setUpMethods(t.repo);
  tour = openTournament(t.repo, { format: 'draft_league' });
  nayra = await t.addPlayer();
  reg = sendPayment(t.repo, tour.id, nayra.id);
});

const fresh = (id = reg.id) => t.repo.getRegistration(id)!;
const seen = (id = reg.id) => `${fresh(id).state}.${fresh(id).proofId ?? 0}`;
const act = (verb: string, form: Record<string, string | string[]> = {}, id = reg.id) =>
  t.post(`/admin/pagos/${id}/${verb}`, { seen: seen(id), ...(verb === 'corroborar' ? { asked: fresh(id).recheckAt ?? '' } : {}), ...form }, sid);
const html = async (path: string) => (await t.get(path, sid)).text();
const text = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const kinds = (id = reg.id) => t.repo.listRegistrationEvents(id).map((event) => event.kind);
const player = async (name: string, over: Parameters<typeof sendPayment>[3] = {}, when = '2026-12-24T16:00:00.000Z') => {
  const added = await t.addPlayer({ name });
  t.clock.now = new Date(when);
  const registration = sendPayment(t.repo, tour.id, added.id, over);
  t.clock.now = new Date('2026-12-25T15:00:00.000Z');
  return registration;
};

describe('the inbox', () => {
  it('counts each queue, lists the oldest first and opens one with what to compare', async () => {
    t.clock.now = new Date('2026-12-23T16:00:00.000Z');
    const older = await player('Zippo', { operation: '555' }, '2026-12-23T16:00:00.000Z');
    const page = await html(`/admin/pagos?torneo=${tour.id}`);
    expect(page).toMatch(/Por revisar <b>2<\/b>/);
    expect(page).toMatch(/Observados <b>0<\/b>/);
    expect(page.indexOf(`href="/admin/pagos/${older.id}"`)).toBeLessThan(page.indexOf(`href="/admin/pagos/${reg.id}"`));
    expect(page).toContain('data-live-nav="pagos"');
    const shown = text(page);
    expect(shown).toContain('Relámpago Enero: 0 de');
    expect(shown).toContain('El monto coincide');
    expect(shown).toContain('MMR por corroborar');
    expect(shown).toContain('Indicó 4,310 MMR.');
    expect(shown).toContain('Revisa tu Yape (Marco Salas) antes de confirmar.');
    expect(await html(`/admin/pagos?ver=${reg.id}`)).toContain(`src="/admin/pagos/${reg.id}/captura/${reg.proofId}"`);
  });

  it('filters by tournament, player or operation and method, and says when nothing matches', async () => {
    const other = openTournament(t.repo, { name: 'Liga', slug: 'liga' });
    const omi = await t.addPlayer({ name: 'Omi' });
    const euro = sendPayment(t.repo, other.id, omi.id, { method: 'bizum', amount: 800, operation: null });
    const link = (id: number) => `href="/admin/pagos/${id}"`;
    const all = await html('/admin/pagos?torneo=0');
    expect(all).toContain('Pagos de todos los torneos con inscripciones.');
    expect(all).toContain(link(reg.id));
    expect(all).toContain(link(euro.id));
    const liga = await html(`/admin/pagos?torneo=${other.id}`);
    expect(liga).toContain(link(euro.id));
    expect(liga).not.toContain(link(reg.id));
    expect(await html('/admin/pagos?torneo=0&q=01289044')).not.toContain(link(euro.id));
    expect(await html('/admin/pagos?torneo=0&q=om')).not.toContain(link(reg.id));
    expect(await html('/admin/pagos?torneo=0&medio=bizum')).not.toContain(link(reg.id));
    expect(await html('/admin/pagos?torneo=0&q=nadie')).toContain('Ningún pago coincide. Cambia la búsqueda o los filtros.');
    expect(await html(`/admin/pagos?torneo=${other.id}&estado=confirmado`)).toContain('No hay pagos confirmados en Liga.');
  });

  it('says «Estás al día» when nothing waits, and how many observed ones remain', async () => {
    askCorrection(t.repo, reg.id, 'La captura no se lee', 'admin', t.clock.now);
    const page = text(await html('/admin/pagos'));
    expect(page).toContain('Estás al día');
    expect(page).toContain('No hay pagos por revisar. El observado sigue esperando una captura nueva del jugador.');
    expect(page).toContain('Ver observados');
  });

  it('lists observed, confirmed and cancelled ones with their actions', async () => {
    askCorrection(t.repo, reg.id, 'La captura está cortada.', 'admin', t.clock.now);
    const observed = text(await html('/admin/pagos?estado=observado'));
    expect(observed).toContain('La captura está cortada.');
    expect(observed).toContain('Pediste la corrección el 25 dic, 10:00. Esperando una captura nueva.');
    expect(observed).toContain('Enviar recordatorio');
    confirmRegistration(t.repo, reg.id, 'admin', t.clock.now);
    const confirmed = await html('/admin/pagos?estado=confirmado');
    expect(confirmed).toContain(`href="/admin/pagos/${reg.id}?abrir=anular"`);
    endRegistration(t.repo, reg.id, 'anular', { reason: 'No podrá jugar.', refund: 'pendiente' }, 'admin', t.clock.now);
    const cancelled = text(await html('/admin/pagos?estado=anulado'));
    expect(cancelled).toContain('No podrá jugar.');
    expect(cancelled).toContain('Devolución pendiente');
    expect(cancelled).toContain('Marcar como devuelto');
  });

  it('ticks a pending refund by hand, once', async () => {
    endRegistration(t.repo, reg.id, 'rechazar', { reason: 'No.', refund: 'pendiente' }, 'admin', t.clock.now);
    const res = await t.post(`/admin/pagos/${reg.id}/devolucion`, { volver: 'lista' }, sid);
    expect(res.headers.get('location')).toBe(`/admin/pagos?estado=anulado&torneo=${tour.id}`);
    expect(fresh().refund).toBe('hecha');
    await t.post(`/admin/pagos/${reg.id}/devolucion`, {}, sid);
    expect(kinds().filter((kind) => kind === 'devuelto')).toHaveLength(1);
  });

  it('tells open pages when a registration changes', async () => {
    const res = await t.get('/admin/pagos/eventos', sid);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toContain('event: hello');
    t.events.registrationsChanged();
    expect(await next()).toContain('event: change');
    await reader.cancel();
  });
});

describe('the review', () => {
  it('warns of a used operation, a short amount and no places, and shows both screenshots', async () => {
    const lokito = await player('Lokito', { amount: 2000, operation: '0128 9044' });
    confirmRegistration(t.repo, reg.id, 'admin', t.clock.now);
    t.repo.updateTournament(tour.id, { seats: 1 });
    const page = await html(`/admin/pagos/${lokito.id}`);
    const shown = text(page);
    expect(shown).toContain('El monto no alcanza Pagó S/ 20.00 de S/ 30.00. Faltan S/ 10.00.');
    expect(shown).toContain('La operación ya fue usada 0128 9044 está confirmada para Nayra desde el 25 dic, 10:00.');
    expect(shown).toContain('No quedan cupos 1 de 1 ocupados.');
    expect(shown).toContain('Confirmar de todas formas');
    expect(page).toContain(`/admin/pagos/${reg.id}/captura/${reg.proofId}`);
    expect(page).toContain(`/admin/pagos/${lokito.id}/captura/${lokito.proofId}`);
    expect(text(await html('/admin/pagos'))).toContain('Operación repetida');
  });

  it('walks the queue and shows the whole history', async () => {
    const second = await player('Zippo', { operation: '555' });
    const first = await html(`/admin/pagos/${reg.id}`);
    expect(text(first)).toContain('2 de 2');
    expect(first).toContain(`href="/admin/pagos/${second.id}"`);
    askCorrection(t.repo, reg.id, 'No se ve.', 'admin', t.clock.now);
    resubmitRegistration(t.repo, reg.id, { method: 'yape', amount: 3000, operation: '01289044', proof: new Uint8Array([9]) }, t.clock.now);
    const history = text(await html(`/admin/pagos/${reg.id}`));
    for (const line of ['Enviado por el jugador', 'Corrección pedida', 'No se ve.', 'Captura nueva del jugador']) expect(history).toContain(line);
  });

  it('shows a request without cost, with no screenshot to look at', async () => {
    const free = openTournament(t.repo, { name: 'Gratis', slug: 'gratis', feePen: 0, feeEur: 0 });
    const request = submitRegistration(t.repo, free.id, nayra.id, { mmr: 4310, roles: [2], payment: null }, t.clock.now);
    if (!request.ok) throw new Error(request.error);
    const page = await html(`/admin/pagos/${request.value.id}`);
    expect(text(page)).toContain('Sin costo');
    expect(text(page)).toContain('Rechazar solicitud');
    expect(page).not.toContain('class="viewer"');
    expect(page).not.toContain('Pedir corrección');
  });

  it('answers 404 to a payment that does not exist', async () => {
    expect((await t.get('/admin/pagos/999', sid)).status).toBe(404);
    expect((await t.post('/admin/pagos/999/confirmar', { seen: 'revision.0' }, sid)).status).toBe(404);
  });

  it('serves a screenshot only to admins, never cached, and only under its own registration', async () => {
    const url = `/admin/pagos/${reg.id}/captura/${reg.proofId}`;
    const res = await t.get(url, sid);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await t.get(url)).status).toBe(303);
    const other = await player('Zippo', { operation: '555' });
    expect((await t.get(`/admin/pagos/${other.id}/captura/${reg.proofId}`, sid)).status).toBe(404);
  });
});

describe('confirming', () => {
  it('registers the player, adds them to the previa, tells them by email and offers «Deshacer»', async () => {
    let inbox = 0;
    let tournament = 0;
    t.events.onRegistrationsChanged(() => (inbox += 1));
    t.events.onTournamentChanged(tour.id, () => (tournament += 1));
    const res = await act('confirmar');
    expect(res.headers.get('location')).toBe(`/admin/pagos?torneo=${tour.id}&done=${reg.id}&aviso=sent`);
    expect(fresh().state).toBe('confirmado');
    expect(t.repo.getDraftState(tour.id)!.participants.map((p) => p.name)).toEqual(['Nayra']);
    expect([inbox, tournament]).toEqual([1, 1]);
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.to).toBe(nayra.email);
    expect(t.mail.sent[0]!.text).toContain(`http://localhost/cuenta/inscripciones/${reg.id}`);
    const after = await html(res.headers.get('location')!);
    expect(text(after)).toContain('Nayra quedó inscrito. Van 1 de');
    expect(text(after)).toContain('Le avisamos por correo.');
    expect(text(after)).toContain('Todavía falta corroborar su ID de Dota y su MMR');
    expect(after).toContain(`action="/admin/pagos/${reg.id}/deshacer"`);
  });

  it('goes on to the next payment waiting', async () => {
    const second = await player('Zippo', { operation: '555' });
    const res = await act('confirmar');
    expect(res.headers.get('location')).toBe(`/admin/pagos/${second.id}?done=${reg.id}&aviso=sent`);
  });

  it('asks first when something does not add up, and again if a new warning appeared', async () => {
    const inside = await player('Zippo', { operation: '555' });
    confirmRegistration(t.repo, inside.id, 'admin', t.clock.now);
    t.repo.updateTournament(tour.id, { seats: 1 });
    const res = await act('confirmar');
    expect(res.headers.get('location')).toBe(`/admin/pagos/${reg.id}?abrir=confirmar`);
    expect(fresh().state).toBe('revision');
    const asked = text(await html(res.headers.get('location')!));
    expect(asked).toContain('¿Confirmar a Nayra sin cupos libres?');
    expect(asked).toContain('Ya no quedan cupos: 1 de 1 ocupados.');
    expect((await act('confirmar', { ack: 'low' })).headers.get('location')).toContain('abrir=confirmar');
    await act('confirmar', { ack: 'full' });
    expect(fresh().state).toBe('confirmado');
  });

  it('never applies twice, nor over a screenshot the admin did not see', async () => {
    const old = seen();
    resubmitRegistration(t.repo, reg.id, { method: 'yape', amount: 3000, operation: '01289044', proof: new Uint8Array([9]) }, t.clock.now);
    const stale = await t.post(`/admin/pagos/${reg.id}/confirmar`, { seen: old }, sid);
    expect(await flashText(t, stale, sid)).toContain(MOVED);
    expect(fresh().state).toBe('revision');
    const now = seen();
    await act('confirmar');
    const again = await t.post(`/admin/pagos/${reg.id}/confirmar`, { seen: now }, sid);
    expect(await flashText(t, again, sid)).toContain(MOVED);
    expect(kinds().filter((kind) => kind === 'confirmado')).toHaveLength(1);
    expect(t.mail.sent).toHaveLength(1);
  });

  it('counts one place in singular', async () => {
    t.repo.updateTournament(tour.id, { seats: 1 });
    const waiting = sendPayment(t.repo, tour.id, addToRegistry(t.repo, 'Nayra').id);
    expect(text(await html(`/admin/pagos/${waiting.id}`))).toContain('Queda 1 cupo 0 de 1 ocupados.');
  });

  it('gives the page the words that mean the money never arrived', async () => {
    const waiting = sendPayment(t.repo, tour.id, addToRegistry(t.repo, 'Nayra').id);
    const words = /data-not-arrived="([^"]+)"/.exec(await html(`/admin/pagos/${waiting.id}`))?.[1];
    const says = (reason: string) => new RegExp(words!, 'i').test(reason);
    for (const reason of ['No encuentro el abono en la cuenta.', 'No encontramos tu pago', 'no recibí nada', 'El dinero no llegó', 'Tu pago no ha llegado']) expect(says(reason), reason).toBe(true);
    for (const reason of ['Ya no quedan cupos en Relámpago Enero.', 'Llegó, pero no cumples la región']) expect(says(reason), reason).toBe(false);
  });

  it('does not mark an undone payment as one that just arrived', async () => {
    const second = await player('Zippo', { operation: '555' });
    await act('confirmar');
    await t.post(`/admin/pagos/${reg.id}/deshacer`, { seen: seen() }, sid);
    const page = await html(`/admin/pagos?torneo=${tour.id}`);
    expect(page).toContain(`data-waiting="${second.id}"`);
    expect(page).not.toContain(`data-waiting="${reg.id}"`);
  });

  it('undoes it: back to the queue, out of the previa and the player is told', async () => {
    await act('confirmar');
    const res = await act('deshacer');
    expect(fresh().state).toBe('revision');
    expect(t.repo.getDraftState(tour.id)!.participants).toEqual([]);
    expect(await flashText(t, res, sid)).toContain('El pago de Nayra volvió a revisión. Le avisamos por correo.');
    expect(t.mail.sent.at(-1)!.subject).toContain('volvió a revisión');
  });
});

describe('asking for a correction, rejecting and cancelling', () => {
  it('offers the five reasons and sends the chosen one', async () => {
    const page = text(await html(`/admin/pagos/${reg.id}?abrir=observar`));
    for (const reason of ['La captura no se lee', 'El monto no coincide', 'No encuentro el abono', 'La operación ya fue usada', 'Otro motivo']) expect(page).toContain(reason);
    // Without JavaScript the box still holds the suggested text: the chosen reason wins over it.
    const suggested = 'No podemos leer tu captura. Envía una imagen completa donde se vean el monto, la fecha y el número de operación.';
    const res = await act('observar', { reason: '2', suggested: '0', message: suggested });
    expect(res.headers.get('location')).toBe(`/admin/pagos?estado=observado&torneo=${tour.id}`);
    expect(fresh().state).toBe('observado');
    expect(fresh().message).toBe('No encontramos tu pago en la cuenta. Revisa que el envío se haya completado y vuelve a enviar la captura.');
    expect(t.mail.sent.at(-1)!.text).toContain('No encontramos tu pago en la cuenta.');
  });

  it('refuses an empty message, next to its field', async () => {
    const res = await act('observar', { reason: '4', suggested: '0', message: '  ' });
    expect(res.status).toBe(400);
    expect(text(await res.text())).toContain('El mensaje está vacío. Escribe qué debe corregir Nayra.');
    expect(fresh().state).toBe('revision');
    expect(t.mail.sent).toEqual([]);
  });

  it('rejects with a reason and what happens with the money', async () => {
    const empty = await act('rechazar', { reason: '', arrived: 'si' });
    expect(text(await empty.text())).toContain('Falta el motivo. Escribe por qué lo rechazas.');
    expect(fresh().state).toBe('revision');
    const res = await act('rechazar', { reason: 'No llegó.', arrived: 'no', refunded: '1' });
    expect(res.headers.get('location')).toBe(`/admin/pagos?estado=anulado&torneo=${tour.id}`);
    expect(fresh()).toMatchObject({ state: 'anulado', outcome: 'rechazado', refund: 'no', message: 'No llegó.' });
    expect(t.mail.sent.at(-1)!.text).toContain('No llegó.');
  });

  it('keeps what the admin answered about the money when the reason is missing', async () => {
    const radio = (page: string, value: string) => new RegExp(`name="arrived" value="${value}"[^>]*>`).exec(page)![0];
    const tick = (page: string, verb: string) => new RegExp(`/${verb}"[\\s\\S]*?name="refunded"[^>]*>`).exec(page)![0];
    // Answered by hand, though the same as the page would guess: writing the reason must not change it.
    const kept = await (await act('rechazar', { reason: '', arrived: 'si', answered: '1' })).text();
    expect(kept).toMatch(/data-not-arrived="[^"]*" data-answered/);
    expect(kept).toContain('name="answered" value="1"');
    const missed = await (await act('rechazar', { reason: '', arrived: 'no' })).text();
    expect([radio(missed, 'no').includes('checked'), radio(missed, 'si').includes('checked')]).toEqual([true, false]);
    // Answered: a reason typed later does not answer it again.
    expect(missed).toMatch(/data-not-arrived="[^"]*" data-answered/);
    const returned = await (await act('rechazar', { reason: '', arrived: 'si', refunded: '1' })).text();
    expect(radio(returned, 'si')).toContain('checked');
    expect(returned).not.toContain('data-answered');
    expect(tick(returned, 'rechazar')).toContain('checked');
    confirmRegistration(t.repo, reg.id, 'admin', t.clock.now);
    expect(tick(await (await act('anular', { reason: '', refunded: '1' })).text(), 'anular')).toContain('checked');
    expect(tick(await html(`/admin/pagos/${reg.id}?abrir=anular`), 'anular')).not.toContain('checked');
  });

  it('keeps the reason chosen for a correction when its message is missing', async () => {
    const page = await (await act('observar', { reason: '2', suggested: '0', message: ' ' })).text();
    expect(/name="reason" value="2"[^>]*>/.exec(page)![0]).toContain('checked');
    expect(/name="reason" value="0"[^>]*>/.exec(page)![0]).not.toContain('checked');
  });

  it('keeps a refund pending unless it is ticked', async () => {
    await act('rechazar', { reason: 'Sin cupos.', arrived: 'si' });
    expect(fresh().refund).toBe('pendiente');
  });

  it('cancels a confirmed place, saying first what happens', async () => {
    confirmRegistration(t.repo, reg.id, 'admin', t.clock.now);
    const dialog = text(await html(`/admin/pagos/${reg.id}?abrir=anular`));
    expect(dialog).toContain('Se libera su cupo: quedarán 0 de');
    expect(dialog).toContain('La previa aún no se sorteó: sale de sus participantes.');
    await act('anular', { reason: 'No podrá jugar.', refunded: '1' });
    expect(fresh()).toMatchObject({ state: 'anulado', outcome: 'anulado', refund: 'hecha' });
    expect(t.repo.getDraftState(tour.id)!.participants).toEqual([]);
    expect(t.mail.sent.at(-1)!.text).toContain('Ya te devolvimos S/ 30.00.');
  });
});

describe('cancelling while the previa is being drawn', () => {
  it('says that the player leaves the team they already have', async () => {
    const mate = await player('Omi');
    for (const id of [reg.id, mate.id]) confirmRegistration(t.repo, id, 'admin', t.clock.now);
    t.repo.setDraftCaptain(tour.id, 1, nayra.id);
    t.repo.addDraftPick(tour.id, 1, mate.playerId);
    expect(text(await html(`/admin/pagos/${reg.id}?abrir=anular`))).toContain('Es capitán en la previa: sale de ella y su equipo queda sin capitán.');
    expect(text(await html(`/admin/pagos/${mate.id}?abrir=anular`))).toContain('Ya le tocó equipo en la previa: sale de ella y su equipo queda con un lugar vacío.');
  });
});

describe('private pages', () => {
  it('are not kept by the browser, so going back shows how things are now, or the sign-in', async () => {
    for (const path of ['/admin/pagos', `/admin/pagos/${reg.id}`, '/admin/jugadores', `/admin/jugadores/${nayra.id}`, '/admin/medios-de-pago', `/admin/t/${tour.id}/inscritos`]) {
      expect([path, (await t.get(path, sid)).headers.get('cache-control')]).toEqual([path, 'private, no-store']);
    }
    // A form answered with its mistakes is not a page the browser can ask for again: it must keep it.
    const mistakes = await act('rechazar', { reason: '', arrived: 'si' });
    expect([mistakes.status, mistakes.headers.get('cache-control')]).toEqual([400, null]);
    // The screens from before keep what was typed in them when the admin goes back.
    expect((await t.get('/admin/torneos', sid)).headers.get('cache-control')).toBeNull();
  });
});

describe('notices', () => {
  it('says when the player has no verified email, and sends nothing', async () => {
    t.repo.setPlayerEmail(nayra.id, nayra.email, false);
    expect(text(await html(`/admin/pagos/${reg.id}?abrir=observar`))).toContain('Nayra no tiene un correo verificado: avísale tú.');
    const res = await act('rechazar', { reason: 'No.' });
    expect(await flashText(t, res, sid)).toContain('Nayra no tiene un correo verificado: avísale tú.');
    expect(t.mail.sent).toEqual([]);
    expect(fresh().state).toBe('anulado');
  });

  it('keeps the decision when the email cannot leave, and says so', async () => {
    t.mail.fail = true;
    const res = await act('observar', { reason: '0', suggested: '0', message: 'Otra captura.' });
    expect(fresh().state).toBe('observado');
    expect(await flashText(t, res, sid)).toContain('No pudimos enviar el correo: avísale tú.');
  });

  it('reminds an observed player once a day, and lets a failed one be tried again', async () => {
    askCorrection(t.repo, reg.id, 'La captura está cortada.', 'admin', t.clock.now);
    t.mail.fail = true;
    const failed = await act('recordatorio');
    expect(await flashText(t, failed, sid)).toContain('No pudimos enviar el correo');
    expect(kinds()).not.toContain('recordatorio');
    t.mail.fail = false;
    await act('recordatorio');
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.text).toContain('La captura está cortada.');
    expect(await html('/admin/pagos?estado=observado')).toContain('Recordatorio enviado');
    const twice = await act('recordatorio');
    expect(await flashText(t, twice, sid)).toContain('Ya le enviaste un recordatorio en las últimas 24 horas.');
    expect(t.mail.sent).toHaveLength(1);
    t.wait(24 * 60 * 60_000);
    await act('recordatorio');
    expect(kinds().filter((kind) => kind === 'recordatorio')).toHaveLength(2);
  });

  it('reminds nobody whose payment is not observed', async () => {
    const res = await act('recordatorio');
    expect(await flashText(t, res, sid)).toContain(MOVED);
    expect(t.mail.sent).toEqual([]);
  });
});

describe('corroborating from the review', () => {
  it('asks Dota and saves the ID and MMR the admin writes', async () => {
    t.dota.answers.set(100200300, { nick: 'NayraGG', rankTier: 63 });
    const asked = text(await html(`/admin/pagos/${reg.id}?consultar=1&dota=100200300&mmr=4310`));
    expect(asked).toContain('Dota dice: NayraGG');
    await act('corroborar', { dota: '100200300', mmr: '4400', region: 'PE', roles: ['2'] });
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ accountId: 100200300, mmr: 4400, mmrDeclared: false, roles: [2], checkedBy: 'admin' });
    expect(text(await html(`/admin/pagos/${reg.id}`))).toContain('MMR corroborado 4,400 MMR.');
  });

  it('keeps the roles and region the player chose while the review was open', async () => {
    const was = /name="was" value="([^"]*)"/.exec(await html(`/admin/pagos/${reg.id}`))![1]!;
    t.repo.updatePoolPlayer(nayra.id, { ...t.repo.getPoolPlayer(nayra.id)!, region: 'EU', roles: [3] });
    await act('corroborar', { dota: '100200300', mmr: '4400', region: 'PE', was });
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ mmr: 4400, region: 'EU', roles: [3], checkedBy: 'admin' });
  });

  it('keeps what the player chooses while Dota is being asked', async () => {
    vi.spyOn(t.dota, 'fetch').mockImplementation(async (accountId) => {
      t.repo.updatePoolPlayer(nayra.id, { ...t.repo.getPoolPlayer(nayra.id)!, region: 'EU', roles: [3] });
      return { accountId, nick: 'NayraGG', rankTier: 63, leaderboardRank: null };
    });
    const was = /name="was" value="([^"]*)"/.exec(await html(`/admin/pagos/${reg.id}`))![1]!;
    const asked = await html(`/admin/pagos/${reg.id}?consultar=1&dota=100200300&mmr=4310&region=PE&was=${encodeURIComponent(was)}`);
    expect(asked).toContain('name="was" value="EU|3"');
    expect(asked).toMatch(/<option value="EU" selected/);
    expect(asked).toMatch(/name="roles" value="3" checked/);
  });

  it('refuses a missing ID, the ID of somebody else and a missing MMR', async () => {
    addToRegistry(t.repo, 'Otro', { accountId: 42 });
    const say = async (form: Record<string, string>) => text(await (await act('corroborar', { region: '', ...form })).text());
    expect(await say({ dota: '', mmr: '1' })).toContain('Falta el ID de Dota. Es obligatorio para corroborar.');
    expect(await say({ dota: '42', mmr: '1' })).toContain('Ese ID de Dota ya es de Otro.');
    expect(await say({ dota: '7', mmr: '' })).toContain('Escribe el MMR. Si no tiene, pon 0.');
    expect(t.repo.getPoolPlayer(nayra.id)!.checkedAt).toBeNull();
  });
});

describe('what the independent check found', () => {
  it('asks for the total when part of the money is missing, and keeps every screenshot at hand', async () => {
    const short = await player('Omi', { amount: 1000, operation: '111' });
    const page = await html(`/admin/pagos/${short.id}`);
    expect(page).toContain('Paga los S/ 20.00 que faltan y envía la captura. En «Monto que pagaste» escribe el total: S/ 30.00.');
    expect(page).not.toContain('Captura anterior:');
    await act('observar', { reason: '1', suggested: '1', message: 'Paga lo que falta.' }, short.id);
    const again = resubmitRegistration(t.repo, short.id, { method: 'yape', amount: 3000, operation: '222', proof: new Uint8Array([1, 2, 3]) }, t.clock.now);
    expect(again.ok).toBe(true);
    const after = await html(`/admin/pagos/${short.id}`);
    expect(after).toContain('Captura anterior:');
    expect(after).toContain(`href="/admin/pagos/${short.id}/captura/${short.proofId}"`);
    expect(after).toContain(`src="/admin/pagos/${short.id}/captura/${fresh(short.id).proofId}"`);
  });

  it('only shows what Dota says of an ID that is not the player’s', async () => {
    t.dota.answers.set(222222, { nick: 'OtraPersona', rankTier: 80 });
    t.dota.answers.set(111111, { nick: null, rankTier: 63 });
    t.repo.updatePoolPlayer(nayra.id, { ...t.repo.getPoolPlayer(nayra.id)!, accountId: 111111 });
    t.repo.syncPoolPlayer(nayra.id, { dotaNick: 'Nayra', apiRankTier: 53, apiLeaderboardRank: null, apiSyncedAt: '2026-12-01T00:00:00.000Z' });
    expect(text(await html(`/admin/pagos/${reg.id}?consultar=1&dota=222222&mmr=4310`))).toContain('Dota dice: OtraPersona');
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ accountId: 111111, dotaNick: 'Nayra', apiRankTier: 53, apiSyncedAt: '2026-12-01T00:00:00.000Z' });
    // Their own ID does refresh the medal, and keeps the nickname Dota no longer gives.
    await html(`/admin/pagos/${reg.id}?consultar=1&dota=111111&mmr=4310`);
    expect(t.repo.getPoolPlayer(nayra.id)).toMatchObject({ dotaNick: 'Nayra', apiRankTier: 63 });
  });

  it('says when an undone or rejected player stays in the team the previa drew', async () => {
    const KEPT = 'Sigue en su equipo del sorteo: cámbialo en la previa.';
    await act('confirmar');
    t.repo.setDraftCaptain(tour.id, 1, nayra.id);
    t.repo.updateDraftSettings(tour.id, { status: 'confirmed', confirmedAt: t.clock.now.toISOString() });
    expect(await flashText(t, await act('deshacer'), sid)).toContain(KEPT);
    expect(await flashText(t, await act('rechazar', { reason: 'No llegó.', arrived: 'no' }), sid)).toContain(KEPT);
  });

  it('offers registering again only as far as it is possible', async () => {
    await act('rechazar', { reason: 'Ya no quedan cupos.', arrived: 'si' });
    expect(t.mail.sent.at(-1)!.text).toContain('Puedes inscribirte otra vez mientras queden cupos y las inscripciones sigan abiertas.');
  });
});

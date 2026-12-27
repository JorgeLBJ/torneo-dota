import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer, Tournament } from '../src/db/repository.js';
import { confirmRegistration, endRegistration, registerByHand } from '../src/services/registrations.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';
import { addToRegistry, openTournament, sendPayment, setUpMethods } from './helpers/registrations.js';

const NOW = new Date('2026-12-25T15:00:00.000Z');
const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';

let t: TestApp;
let cookie: string;
let tournament: Tournament;
let url: string;

beforeEach(async () => {
  // The app lives at NOW too: with the real clock this file only passed until that moment.
  t = await makeApp({ now: () => NOW });
  cookie = await t.login();
  setUpMethods(t.repo);
  tournament = openTournament(t.repo, { format: 'draft_league' });
  url = `/admin/t/${tournament.id}/previa`;
});
afterEach(() => t.db.close());

/** Registered and confirmed, exempt: in the previa at once while it is open. */
function byHand(name: string, over: Partial<PoolPlayer> = {}, into: Tournament = tournament): PoolPlayer {
  const player = addToRegistry(t.repo, name, over);
  const done = registerByHand(t.repo, into.id, player, { method: 'exonerado', amount: 0, paidOn: null, note: null, proof: null }, 'admin', NOW);
  if (!done.ok) throw new Error(done.error);
  return player;
}

function paid(name: string, over: Partial<PoolPlayer> = {}): PoolPlayer {
  const player = addToRegistry(t.repo, name, over);
  const done = confirmRegistration(t.repo, sendPayment(t.repo, tournament.id, player.id).id, 'admin', NOW);
  if (!done.ok) throw new Error(done.error);
  return player;
}

const page = async (query = '') => (await t.get(url + query, cookie)).text();
/** The markup from a marker up to the next one. */
const between = (html: string, from: string, to: string) => {
  const start = html.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf(to, start));
};
const leftOut = (html: string) => (html.includes('id="leftOut"') ? between(html, 'id="leftOut"', '</details>') : '');
const dialogOf = (html: string, player: PoolPlayer) => between(html, `id="out-${player.id}"`, '</dialog>');
const participants = () => (t.repo.getDraftState(tournament.id)?.participants ?? []).map((p) => p.name).sort();
const drop = (player: PoolPlayer) => t.post(`${url}/participantes/${player.id}/eliminar`, { confirmar: '1' }, cookie);
const include = (playerId: number | string) => t.post(`${url}/participantes`, { playerId: String(playerId) }, cookie);

describe('previa: participants come from confirmed registrations', () => {
  it('marks who is blocked, who still plays unless they are left out', async () => {
    const vonn = byHand('Vonn');
    byHand('Elfo');
    expect(await page()).not.toContain('Bloqueado</span>');
    t.repo.setPlayerBlocked(vonn.id, true);
    const list = between(await page(), 'aria-label="Participantes ordenados por MMR"', '</ul>');
    expect(list.split('<li').filter((row) => row.includes('<span class="pill off">Bloqueado</span>')).map((row) => /<b>([^<]+)</.exec(row)![1])).toEqual(['Vonn']);
    expect(participants()).toEqual(['Elfo', 'Vonn']);
  });

  it('loads the confirmed players and offers no other way to add somebody', async () => {
    addToRegistry(t.repo, 'Suelto');
    paid('Pagado');
    byHand('Exento');
    expect(participants()).toEqual(['Exento', 'Pagado']);
    const html = await page();
    expect(html).toContain('Cada pago que confirmas entra solo.');
    expect(html).not.toContain('Suelto');
    expect(html).not.toContain('Añadir participantes');
    expect(html).not.toMatch(/bolsa/i);
    expect((await t.post(`${url}/participantes/lote`, { playerId: '1' }, cookie)).status).toBe(404);
  });

  it('leaves a player out keeping the registration, and takes them back', async () => {
    const player = paid('Hunter');
    paid('Omi');
    expect(leftOut(await page())).toContain('Dejados fuera (0)');
    await drop(player);
    expect(participants()).toEqual(['Omi']);
    expect(t.repo.getLiveRegistration(tournament.id, player.id)?.state).toBe('confirmado');
    const fold = leftOut(await page());
    expect(fold).toContain('Dejados fuera (1)');
    expect(fold).toContain('Hunter');
    expect(fold).toContain('Volver a incluir');
    expect(fold).toContain('Conservan su inscripción y su pago. Solo no entran en el sorteo.');
    const back = await include(player.id);
    expect(back.headers.get('location')).toBe(url);
    expect(await flashText(t, back, cookie)).toContain('Hunter vuelve a la previa.');
    expect(participants()).toEqual(['Hunter', 'Omi']);
    const twice = await include(player.id);
    expect(await flashText(t, twice, cookie)).toContain('Hunter ya es participante.');
    expect(participants()).toHaveLength(2);
  });

  it('does not say that exempt players paid', async () => {
    await drop(byHand('Exento'));
    expect(leftOut(await page())).toContain('Conservan su inscripción. Solo no entran en el sorteo.');
  });

  it('takes back nobody without a confirmed registration in this tournament', async () => {
    const stranger = addToRegistry(t.repo, 'Extraño');
    const waiting = addToRegistry(t.repo, 'Espera');
    sendPayment(t.repo, tournament.id, waiting.id);
    const cancelled = byHand('Anulado');
    endRegistration(t.repo, t.repo.getLiveRegistration(tournament.id, cancelled.id)!.id, 'anular', { reason: 'No va', refund: 'no' }, 'admin', NOW);
    const elsewhere = byHand('Ajeno', {}, openTournament(t.repo, { format: 'draft_league', name: 'Otro', slug: 'otro' }));
    for (const player of [stranger, waiting, cancelled, elsewhere]) {
      const res = await include(player.id);
      expect(res.status).toBe(303);
      expect(await flashText(t, res, cookie), player.name).toContain(`${player.name} no tiene una inscripción confirmada en este torneo.`);
    }
    for (const bad of ['99999', 'abc', '']) {
      expect(await flashText(t, await include(bad), cookie)).toContain('Ese jugador no existe.');
    }
    expect(participants()).toEqual([]);
  });

  it('keeps a confirmed player without MMR out, pointing at their record', async () => {
    const player = byHand('Viejo');
    await drop(player);
    t.db.prepare('UPDATE pool_players SET mmr = NULL WHERE id = ?').run(player.id);
    expect(leftOut(await page())).toContain(`href="/admin/jugadores/${player.id}"`);
    expect(await flashText(t, await include(player.id), cookie)).toContain('Ese jugador no tiene MMR: escríbelo en su ficha antes de añadirlo.');
    expect(participants()).toEqual([]);
  });

  it('offers neither leaving out nor taking back once the previa is confirmed', async () => {
    const out = byHand('Fuera');
    byHand('Dentro');
    await drop(out);
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    // Nobody enters any more.
    expect(await page()).not.toContain('Cada pago que confirmas entra solo.');
    const html = await page();
    expect(html).not.toContain('class="feed"');
    expect(leftOut(html)).toContain('Fuera');
    expect(html).not.toContain('Volver a incluir');
    expect(html).not.toContain('Dejar fuera');
    expect(await flashText(t, await include(out.id), cookie)).toContain(LOCKED);
    expect(participants()).toEqual(['Dentro']);
  });
});

describe('previa: the «Dejar fuera» dialog', () => {
  it('tells the payment, the seat and where to refund', async () => {
    const player = paid('Hunter', { mmr: 4310, mmrDeclared: true });
    const dialog = dialogOf(await page(), player);
    expect(dialog).toContain('¿Dejar fuera a Hunter de la previa?');
    expect(dialog).toContain('4,310 MMR, indicado por el jugador. Pagó S/ 30.00 con Yape.');
    expect(dialog).toContain('No entra en el sorteo de esta previa.');
    expect(dialog).toContain('Su inscripción sigue confirmada y su pago queda registrado.');
    expect(dialog).toContain('Sigue ocupando su cupo en el torneo.');
    expect(dialog).toContain('Puedes volver a incluirlo cuando quieras.');
    expect(dialog).toContain(`href="/admin/t/${tournament.id}/inscritos"`);
    expect(dialog).toContain(`action="${url}/participantes/${player.id}/eliminar"`);
    expect(dialog).toContain('name="confirmar" value="1"');
    expect(dialog).not.toContain('capitán');
  });

  it('says an exempt player did not pay and offers no refund', async () => {
    const player = byHand('Exento', { mmr: 3000 });
    const dialog = dialogOf(await page(), player);
    expect(dialog).toContain('3,000 MMR, por corroborar. Está exonerado: no pagó.');
    expect(dialog).not.toContain('devolverle');
  });

  it('warns about a captaincy or a drawn pick', async () => {
    const captain = byHand('Capi');
    const picked = byHand('Elegido');
    t.repo.setDraftCaptain(tournament.id, 1, captain.id);
    t.repo.addDraftPick(tournament.id, 1, picked.id);
    const html = await page();
    expect(dialogOf(html, captain)).toContain('Su equipo queda sin capitán y tendrás que elegir otro antes de girar.');
    expect(dialogOf(html, picked)).toContain('El equipo queda incompleto y su cupo vuelve a la lista.');
  });

  it('opens from the address, for browsers without JavaScript', async () => {
    const player = byHand('Capi');
    const other = byHand('Otro');
    const html = await page(`?quitar=${player.id}`);
    expect(html).toContain(`href="?quitar=${other.id}"`);
    expect(dialogOf(html, player)).toMatch(/\sopen[\s=>]/);
    expect(dialogOf(html, other)).not.toMatch(/\sopen[\s=>]/);
  });
});

describe('previa: payments, unchecked players and the empty state', () => {
  const review = () => `href="/admin/pagos?estado=revision&amp;torneo=${tournament.id}"`;

  it('links the payments of this tournament that wait for review', async () => {
    byHand('Dentro');
    expect(await page()).not.toContain('pagos por revisar');
    sendPayment(t.repo, tournament.id, addToRegistry(t.repo, 'Espera').id);
    const html = await page();
    expect(html).toContain(review());
    expect(html).toContain('Ver pagos por revisar (1)');
    expect(html).toContain('Hay 1 pago esperando tu revisión.');
  });

  it('marks the MMR nobody has checked and asks to corroborate it', async () => {
    const player = byHand('Nayra', { mmr: 4310, mmrDeclared: true });
    // Corroborated for this tournament: not asked for.
    const omi = byHand('Omi');
    t.repo.setPlayerChecked(omi.id, 'admin', t.repo.getPoolPlayer(omi.id)!.recheckAt);
    const html = await page();
    expect(html).toContain('Por corroborar: Nayra');
    expect(html).toContain('Entra al sorteo con 4,310. Conviene corroborarlo antes de girar.');
    expect(html).toContain('MMR por corroborar: 1 inscrito');
    expect(html).toContain(`href="/admin/jugadores/${player.id}"`);
    expect(between(html, 'data-name="Nayra"', '</li>')).toContain('MMR indicado por el jugador');
    await drop(player);
    const without = await page();
    expect(without).not.toContain('Por corroborar: Nayra');
    expect(leftOut(without)).toContain('MMR indicado por el jugador');
  });

  it('lists several unchecked players together', async () => {
    byHand('Nayra', { mmr: 4310, mmrDeclared: true });
    byHand('Omi', { mmr: 3000, mmrDeclared: true });
    const html = await page();
    expect(html).toContain('Por corroborar: Nayra y Omi');
    expect(html).toContain('MMR por corroborar: 2 inscritos');
    expect(html).toContain('href="/admin/jugadores?ver=porcorroborar"');
  });

  it('shows the registration link while nobody is confirmed', async () => {
    sendPayment(t.repo, tournament.id, addToRegistry(t.repo, 'Espera').id);
    const html = await page();
    expect(html).toContain('Todavía no hay inscritos confirmados');
    expect(html).toContain('Comparte el enlace de inscripción. Cuando confirmes un pago, el jugador aparece aquí solo.');
    expect(html).toContain(`value="http://localhost/t/${tournament.slug}"`);
    expect(html).toContain('Copiar enlace');
    expect(html).toContain('Ver pagos por revisar (1)');
    expect(html).not.toContain('Cada pago que confirmas entra solo.');
    expect(between(html, 'data-draft-live="ptotals"', '</section>')).toContain('<b>—</b>');
  });

  it('is not the empty state when every confirmed player was left out', async () => {
    await drop(byHand('Solo'));
    const html = await page();
    expect(html).not.toContain('Todavía no hay inscritos confirmados');
    expect(html).toContain('Todos los inscritos están en «Dejados fuera».');
  });
});

describe('previa: what happened while it was confirmed', () => {
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const reopen = () => t.post(`${url}/reabrir`, {}, cookie);
  const cancel = (player: PoolPlayer) => {
    const done = endRegistration(t.repo, t.repo.getLiveRegistration(tournament.id, player.id)!.id, 'anular', { reason: 'No podrá jugar', refund: 'pendiente' }, 'admin', at(20));
    if (!done.ok) throw new Error(done.error);
  };

  it('takes out who was cancelled, drawn or not, when it is reopened', async () => {
    const [captain, drawn, waiting, stays] = [paid('Capi'), paid('Sorteado'), paid('Suplente'), paid('Queda')];
    t.repo.setDraftCaptain(tournament.id, 1, captain.id);
    t.repo.addDraftPick(tournament.id, 1, drawn.id);
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: at(10).toISOString() });
    for (const player of [captain, drawn, waiting]) cancel(player);
    expect(participants()).toEqual(['Capi', 'Queda', 'Sorteado', 'Suplente']);

    const flash = await flashText(t, await reopen(), cookie);
    expect(flash).toContain('Salieron por tener la inscripción anulada: Capi, Sorteado y Suplente.');
    const state = t.repo.getDraftState(tournament.id)!;
    expect(state.participants.map((p) => p.id)).toEqual([stays.id]);
    expect(state.captains).toEqual([]);
    expect(state.picks).toEqual([]);
  });

  it('lets in who was confirmed meanwhile, and never who was left out by hand', async () => {
    const out = byHand('Fuera');
    byHand('Dentro');
    await drop(out);
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: at(10).toISOString() });
    const late = addToRegistry(t.repo, 'Tarde');
    expect(confirmRegistration(t.repo, sendPayment(t.repo, tournament.id, late.id).id, 'admin', at(20)).ok).toBe(true);
    expect(participants()).toEqual(['Dentro']);

    const flash = await flashText(t, await reopen(), cookie);
    expect(flash).toContain('Entró con el pago confirmado: Tarde.');
    expect(participants()).toEqual(['Dentro', 'Tarde']);
    expect(leftOut(await page())).toContain('Fuera');
  });

  it('says nothing about players when nobody changed', async () => {
    byHand('Dentro');
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: at(10).toISOString() });
    const flash = await flashText(t, await reopen(), cookie);
    expect(flash).toContain('Previa reabierta');
    expect(flash).not.toMatch(/Salió|Salieron|Entró|Entraron/);
  });
});

describe('a captain with a long name', () => {
  it('keeps following the player after the previa is confirmed', async () => {
    t.repo.updateDraftSettings(tournament.id, { teams: 2 });
    const players = Array.from({ length: 10 }, (_, i) => byHand(i === 0 ? `Capi ${'x'.repeat(50)}` : `Jugador ${i}`));
    for (const slot of [1, 2]) t.repo.setDraftCaptain(tournament.id, slot, players[slot - 1]!.id);
    players.slice(2).forEach((player, i) => t.repo.addDraftPick(tournament.id, (i % 2) + 1, player.id));
    const done = await t.post(`${url}/confirmar`, { revisado: '1' }, cookie);
    expect(await flashText(t, done, cookie)).not.toContain('Falta');
    const captains = () => t.repo.listTeams(tournament.id).map((team) => team.captain);
    expect(captains()[0]).toBe(players[0]!.name.slice(0, 40));
    t.repo.updatePoolPlayer(players[0]!.id, { ...players[0]!, name: 'Corto' });
    expect(captains()).toContain('Corto');
  });
});

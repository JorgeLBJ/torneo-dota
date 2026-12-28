import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { openDatabase } from '../src/db/open.js';
import { createRepository, type PoolPlayer, type Repository, type Tournament, type TournamentPatch } from '../src/db/repository.js';
import type { TournamentFormat } from '../src/domain/formats.js';
import { availability, formatMoney, parseOperation, parsePaidAmount, parsePrice, type PayMethod } from '../src/domain/registrations.js';
import {
  askCorrection,
  checkCanRegister,
  checkCanRemind,
  confirmRegistration,
  endRegistration,
  registerByHand,
  resubmitRegistration,
  setRefund,
  submitRegistration,
  undoConfirmation,
  type ManualEntry,
  type Payment,
} from '../src/services/registrations.js';
import { makeApp, flashText } from './helpers/app.js';
import { newPlayer } from './helpers/players.js';
import { migrationsUpTo } from './helpers/schema.js';

const MOVED = 'Este pago ya cambió de estado. Mira cómo quedó antes de seguir.';
let db: Database.Database;
let repo: Repository;
let clock: Date;
const now = () => clock;

const player = (name = 'Nayra', mmr: number | null = 4310): PoolPlayer =>
  newPlayer(repo, { name, region: 'PE', mmr, accountId: null, notes: null, roles: [2] });
const open = (patch: TournamentPatch = {}, format: TournamentFormat = 'draft_league'): Tournament =>
  repo.updateTournament(repo.createTournament({ name: 'Relámpago', slug: 'relampago', format }).id, {
    registration: 'abierta',
    feePen: 3000,
    feeEur: 800,
    ...patch,
  });
const payment = (over: Partial<Payment> = {}): Payment => ({ method: 'yape', amount: 3000, operation: '01289391', proof: Buffer.from('shot-1'), ...over });
const cash = (over: Partial<ManualEntry> = {}): ManualEntry => ({ method: 'efectivo', amount: 3000, paidOn: '2026-12-24', note: null, proof: null, ...over });
const value = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const send = (tournament: Tournament, who: PoolPlayer, over: Partial<Payment> = {}) => value(submitRegistration(repo, tournament.id, who.id, { mmr: 4310, roles: [2], payment: payment(over) }, clock));
const kinds = (id: number) => repo.listRegistrationEvents(id).map((event) => event.kind);
const participants = (tournament: Tournament) => repo.getDraftState(tournament.id)!.participants.map((p) => p.name);

beforeEach(() => {
  clock = new Date('2026-12-25T15:00:00.000Z');
  db = openDatabase(':memory:');
  repo = createRepository(db, now);
});

describe('money and operation numbers', () => {
  it('reads and writes amounts in cents of each currency', () => {
    expect([formatMoney(3000, 'PEN'), formatMoney(800, 'EUR'), formatMoney(123450, 'PEN')]).toEqual(['S/ 30.00', '8.00 €', 'S/ 1,234.50']);
    expect(['30', '30.5', '30,50', '0'].map((raw) => value(parsePrice(raw)))).toEqual([3000, 3050, 3050, 0]);
    for (const bad of ['', '-3', 'treinta', '3.005', '99999']) expect(parsePrice(bad).ok).toBe(false);
    expect(parsePaidAmount('0')).toEqual({ ok: false, error: 'Escribe el monto que pagaste, en números.' });
  });

  it('asks for a number in Peru and lets Europe leave it out', () => {
    expect(value(parseOperation('yape', ' 0128 '))).toBe('0128');
    // As long as the field lets it be.
    expect(value(parseOperation('yape', '1'.repeat(40)))).toBe('1'.repeat(40));
    expect(parseOperation('yape', '1'.repeat(41)).ok).toBe(false);
    expect(parseOperation('yape', '').ok).toBe(false);
    expect(parseOperation('bcp', '12A').ok).toBe(false);
    expect(value(parseOperation('bizum', ''))).toBeNull();
    expect(value(parseOperation('iban', 'TRF 2026-88/A1'))).toBe('TRF 2026-88/A1');
    expect(parseOperation('iban', 'sin número').ok).toBe(false);
  });
});

describe('when a tournament takes registrations', () => {
  it('goes from open to full, and to closed by hand or by date', () => {
    const terms = { registration: 'abierta', registrationClosesAt: '2026-12-26T05:00:00.000Z', feePen: 3000, feeEur: 800, seats: 2 } as const;
    expect(availability(terms, 1, clock)).toBe('abierta');
    expect(availability(terms, 2, clock)).toBe('completa');
    expect(availability(terms, 1, new Date('2026-12-26T05:00:00.000Z'))).toBe('cerrada');
    expect(availability({ ...terms, registration: 'cerrada' }, 0, clock)).toBe('cerrada');
    expect(availability({ ...terms, registration: 'sin' }, 0, clock)).toBe('sin');
  });

  it('starts every tournament without them and keeps its settings', () => {
    const fresh = repo.createTournament({ name: 'Copa', slug: 'copa' });
    expect(fresh).toMatchObject({ registration: 'sin', feePen: 0, feeEur: 0, seats: 30, registrationClosesAt: null, payMessage: '', payMethods: ['yape', 'bcp', 'bizum', 'iban'] });
    const saved = repo.updateTournament(fresh.id, { registration: 'abierta', feePen: 2500, seats: 40, payMethods: ['yape', 'iban'], payMessage: 'Paga hasta el 12.' });
    expect(repo.getTournamentById(fresh.id)).toEqual(saved);
    expect(saved).toMatchObject({ registration: 'abierta', feePen: 2500, seats: 40, payMethods: ['yape', 'iban'], payMessage: 'Paga hasta el 12.' });
  });

  it('refuses who arrives closed, full or twice', () => {
    const tournament = open({ seats: 1 });
    const [first, second] = [player(), player('Rexo')];
    const sent = send(tournament, first);
    expect(submitRegistration(repo, tournament.id, first.id, { mmr: 4310, roles: [2], payment: payment() }, clock)).toEqual({ ok: false, error: 'Ya tienes una inscripción en este torneo.' });
    // A payment under review takes no place; a confirmed one does.
    expect(checkCanRegister(repo, tournament, second.id, clock).ok).toBe(true);
    value(confirmRegistration(repo, sent.id, 'admin', clock));
    expect(submitRegistration(repo, tournament.id, second.id, { mmr: 4310, roles: [2], payment: payment() }, clock)).toEqual({ ok: false, error: 'Los cupos están completos: no puedes inscribirte ahora.' });
    repo.updateTournament(tournament.id, { registration: 'cerrada' });
    expect(submitRegistration(repo, tournament.id, second.id, { mmr: 4310, roles: [2], payment: payment() }, clock)).toEqual({ ok: false, error: 'Las inscripciones están cerradas.' });
    expect(repo.listRegistrations()).toHaveLength(1);
  });
});

describe('what the player sends', () => {
  it('keeps the payment, its screenshot and the price of that day', () => {
    const tournament = open();
    const sent = send(tournament, player(), { method: 'bizum', amount: 700, operation: null });
    expect(sent).toMatchObject({ state: 'revision', source: 'web', method: 'bizum', currency: 'EUR', amount: 700, fee: 800, sentAt: clock.toISOString(), playerName: 'Nayra', tournamentName: 'Relámpago' });
    expect(repo.getRegistrationProof(sent.id, sent.proofId!)!.toString()).toBe('shot-1');
    // A screenshot is only served with its own registration.
    expect(repo.getRegistrationProof(sent.id + 1, sent.proofId!)).toBeUndefined();
    repo.updateTournament(tournament.id, { feePen: 5000, feeEur: 1300 });
    expect(repo.getRegistration(sent.id)!.fee).toBe(800);
  });

  it('takes only the methods of the tournament', () => {
    const tournament = open({ payMethods: ['yape'] });
    expect(submitRegistration(repo, tournament.id, player().id, { mmr: 4310, roles: [2], payment: payment({ method: 'iban' as PayMethod }) }, clock)).toEqual({ ok: false, error: 'Este torneo ya no acepta ese medio de pago. Elige otro.' });
  });

  it('takes no payment in a currency without a price', () => {
    const tournament = open({ payMethods: ['yape', 'bizum'], feePen: 3000, feeEur: 0 });
    expect(submitRegistration(repo, tournament.id, player().id, { mmr: 4310, roles: [2], payment: payment({ method: 'bizum', amount: 800 }) }, clock)).toEqual({ ok: false, error: 'Este torneo ya no acepta ese medio de pago. Elige otro.' });
  });

  it('asks nothing in a free tournament and never skips the payment of a paid one', () => {
    const paid = open();
    const who = player();
    expect(submitRegistration(repo, paid.id, who.id, { mmr: 4310, roles: [2], payment: null }, clock).ok).toBe(false);
    const free = repo.updateTournament(paid.id, { feePen: 0, feeEur: 0 });
    expect(submitRegistration(repo, free.id, who.id, { mmr: 4310, roles: [2], payment: payment() }, clock).ok).toBe(false);
    const sent = value(submitRegistration(repo, free.id, who.id, { mmr: 4310, roles: [2], payment: null }, clock));
    expect(sent).toMatchObject({ state: 'revision', method: 'gratis', amount: 0, proofId: null });
    expect(askCorrection(repo, sent.id, 'Otra captura', 'admin', clock).ok).toBe(false);
  });

  it('goes back to the queue with the new screenshot and keeps the old one', () => {
    const tournament = open();
    const sent = send(tournament, player());
    value(askCorrection(repo, sent.id, 'La captura está cortada.', 'admin', clock));
    expect(repo.getRegistration(sent.id)).toMatchObject({ state: 'observado', message: 'La captura está cortada.', decidedBy: 'admin' });
    clock = new Date('2026-12-25T18:00:00.000Z');
    repo.updateTournament(tournament.id, { feePen: 5000 });
    const again = value(resubmitRegistration(repo, sent.id, payment({ operation: '999', proof: Buffer.from('shot-2') }), clock));
    expect(again).toMatchObject({ state: 'revision', operation: '999', fee: 3000, message: null, decidedBy: null, sentAt: clock.toISOString() });
    expect(repo.getRegistrationProof(sent.id, again.proofId!)!.toString()).toBe('shot-2');
    expect(repo.getRegistrationProof(sent.id, sent.proofId!)!.toString()).toBe('shot-1');
    expect(repo.listRegistrationEvents(sent.id)).toEqual([
      { kind: 'enviado', message: 'Indicó 4,310 MMR.', author: null, createdAt: '2026-12-25T15:00:00.000Z' },
      { kind: 'observado', message: 'La captura está cortada.', author: 'admin', createdAt: '2026-12-25T15:00:00.000Z' },
      { kind: 'reenviado', message: null, author: null, createdAt: '2026-12-25T18:00:00.000Z' },
    ]);
  });
});

describe('what the admin decides', () => {
  it('confirms once, and the player joins the open previa at once', () => {
    const tournament = open();
    const sent = send(tournament, player());
    const done = value(confirmRegistration(repo, sent.id, 'admin', clock));
    expect(done).toMatchObject({ moved: true, registration: { state: 'confirmado', decidedBy: 'admin', decidedAt: clock.toISOString() } });
    expect(participants(tournament)).toEqual(['Nayra']);
    expect(confirmRegistration(repo, sent.id, 'otra', clock)).toEqual({ ok: false, error: MOVED });
    expect(askCorrection(repo, sent.id, 'Tarde', 'otra', clock)).toEqual({ ok: false, error: MOVED });
    expect(resubmitRegistration(repo, sent.id, payment(), clock)).toEqual({ ok: false, error: MOVED });
  });

  it('undoes a confirmation: back to the queue and out of the previa', () => {
    const tournament = open();
    const sent = send(tournament, player());
    value(confirmRegistration(repo, sent.id, 'admin', clock));
    expect(value(undoConfirmation(repo, sent.id, 'admin'))).toMatchObject({ moved: true, registration: { state: 'revision', decidedAt: null, decidedBy: null } });
    expect(participants(tournament)).toEqual([]);
    expect(kinds(sent.id)).toEqual(['enviado', 'confirmado', 'reabierto']);
  });

  it('rejects with a reason, says what happens with the money, and lets them register again', () => {
    const tournament = open();
    const who = player();
    const sent = send(tournament, who);
    expect(endRegistration(repo, sent.id, 'rechazar', { reason: '  ', refund: 'no' }, 'admin', clock)).toEqual({ ok: false, error: 'Falta el motivo. Escribe por qué lo rechazas.' });
    expect(endRegistration(repo, sent.id, 'anular', { reason: 'x', refund: 'no' }, 'admin', clock)).toEqual({ ok: false, error: MOVED });
    const ended = value(endRegistration(repo, sent.id, 'rechazar', { reason: 'No encuentro el abono.', refund: 'pendiente' }, 'admin', clock));
    expect(ended.registration).toMatchObject({ state: 'anulado', outcome: 'rechazado', message: 'No encuentro el abono.', refund: 'pendiente' });
    expect(send(tournament, who).id).not.toBe(sent.id);
    expect(repo.listRegistrations({ playerId: who.id })).toHaveLength(2);
  });

  it('cancels a confirmed place: frees it, leaves the previa and follows the refund', () => {
    const tournament = open({ seats: 1 });
    const who = player();
    const sent = send(tournament, who);
    value(confirmRegistration(repo, sent.id, 'admin', clock));
    repo.setDraftCaptain(tournament.id, 1, who.id);
    const ended = value(endRegistration(repo, sent.id, 'anular', { reason: 'No podrá jugar.', refund: 'pendiente' }, 'admin', clock));
    expect(ended).toMatchObject({ moved: true, keptInTeam: false, registration: { outcome: 'anulado', refund: 'pendiente' } });
    expect(repo.getDraftState(tournament.id)).toMatchObject({ participants: [], captains: [] });
    expect(checkCanRegister(repo, tournament, who.id, clock).ok).toBe(true);
    expect(value(setRefund(repo, sent.id, true, 'admin')).refund).toBe('hecha');
    value(setRefund(repo, sent.id, true, 'admin'));
    expect(value(setRefund(repo, sent.id, false, 'admin')).refund).toBe('pendiente');
    expect(kinds(sent.id)).toEqual(['enviado', 'confirmado', 'anulado', 'devuelto', 'por_devolver']);
  });

  it('never changes a previa already confirmed: it says the team keeps the player', () => {
    const tournament = open();
    const who = player();
    const sent = send(tournament, who);
    value(confirmRegistration(repo, sent.id, 'admin', clock));
    repo.setDraftCaptain(tournament.id, 1, who.id);
    repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    expect(value(endRegistration(repo, sent.id, 'anular', { reason: 'Se fue.', refund: 'no' }, 'admin', clock))).toMatchObject({ moved: false, keptInTeam: true });
    expect(participants(tournament)).toEqual(['Nayra']);
  });

  it('takes a cancelled captain out of a team made by hand', () => {
    const tournament = open({}, 'league_playoffs');
    const [who, mate] = [player(), player('Rexo')];
    const sent = send(tournament, who);
    expect(value(confirmRegistration(repo, sent.id, 'admin', clock)).moved).toBe(false);
    const team = repo.createTeam(tournament.id, { code: 'A', name: 'Team A', captain: 'Nayra' });
    repo.setTeamPlayers(team.id, tournament.id, [who.id, mate.id], who.id);
    expect(value(endRegistration(repo, sent.id, 'anular', { reason: 'Se fue.', refund: 'no' }, 'admin', clock)).moved).toBe(true);
    expect(repo.listTeamPlayers(tournament.id).map((member) => member.name)).toEqual(['Rexo']);
    expect(repo.getTeam(team.id)!.captain).toBeNull();
  });

  it('finds a payment number already confirmed, whatever its spaces', () => {
    const tournament = open();
    const first = send(tournament, player(), { method: 'iban', operation: 'TRF 88 A' });
    const second = send(tournament, player('Rexo'), { method: 'iban', operation: 'trf88a' });
    expect(repo.findConfirmedOperation('trf88a', second.id)).toBeUndefined();
    value(confirmRegistration(repo, first.id, 'admin', clock));
    expect(repo.findConfirmedOperation('trf88a', second.id)?.playerName).toBe('Nayra');
    expect(repo.findConfirmedOperation('TRF 88 A', first.id)).toBeUndefined();
  });

  it('counts each state and adds up what was collected, per currency', () => {
    const tournament = open();
    const ids = ['A', 'B', 'C'].map((name, i) => send(tournament, player(name), i === 1 ? { method: 'bizum', amount: 800 } : { operation: String(i) }).id);
    value(confirmRegistration(repo, ids[0]!, 'admin', clock));
    value(confirmRegistration(repo, ids[1]!, 'admin', clock));
    value(registerByHand(repo, tournament.id, player('D'), cash({ method: 'exonerado', note: 'Organiza' }), 'admin', clock));
    expect(repo.countRegistrations(tournament.id)).toEqual({ revision: 1, observado: 0, confirmado: 3, anulado: 0, exonerados: 1, collectedPen: 3000, collectedEur: 800 });
    expect(repo.countRegistrations()).toEqual(repo.countRegistrations(tournament.id));
    expect(repo.countRegistrations(tournament.id + 1).confirmado).toBe(0);
  });

  it('lists the oldest waiting payment first', () => {
    const tournament = open();
    const first = send(tournament, player('A'), { operation: '1' });
    clock = new Date('2026-12-25T16:00:00.000Z');
    const second = send(tournament, player('B'), { operation: '2' });
    expect(repo.listRegistrations({ state: 'revision' }).map((r) => r.id)).toEqual([first.id, second.id]);
  });
});

describe('registering by hand', () => {
  it('is born confirmed, replaces a waiting payment and has no undo', () => {
    const tournament = open();
    const who = player();
    const sent = send(tournament, who);
    const done = value(registerByHand(repo, tournament.id, who, cash({ note: 'Pagó en el local', proof: Buffer.from('p') }), 'admin', clock));
    expect(done).toMatchObject({ moved: true, registration: { state: 'confirmado', source: 'manual', method: 'efectivo', amount: 3000, fee: 3000, paidOn: '2026-12-24', note: 'Pagó en el local', decidedBy: 'admin', sentAt: null } });
    expect(done.registration.proofId).not.toBeNull();
    expect(repo.getRegistration(sent.id)).toMatchObject({ state: 'anulado', outcome: 'anulado' });
    expect(registerByHand(repo, tournament.id, who, cash(), 'admin', clock)).toEqual({ ok: false, error: 'Nayra ya está inscrito en Relámpago.' });
    expect(undoConfirmation(repo, done.registration.id, 'admin').ok).toBe(false);
  });

  it('works closed and full, charges nothing to an exempt player, and needs the MMR', () => {
    const tournament = open({ registration: 'cerrada', seats: 1 });
    value(registerByHand(repo, tournament.id, player(), cash(), 'admin', clock));
    expect(value(registerByHand(repo, tournament.id, player('Rexo'), cash({ method: 'exonerado', amount: 3000 }), 'admin', clock)).registration.amount).toBe(0);
    expect(registerByHand(repo, tournament.id, player('Vieja', null), cash(), 'admin', clock)).toEqual({ ok: false, error: 'Falta el MMR de Vieja. Escríbelo en su ficha; si no tiene, pon 0.' });
  });
});

describe('what stays when things are deleted', () => {
  it('refuses to delete a player with payments or with a team, and lets the others go', async () => {
    const t = await makeApp();
    const cookie = await t.login();
    repo = t.repo;
    const tournament = open({}, 'league_playoffs');
    const [paid, mate, loose] = [player(), player('Rexo'), player('Suelto')];
    send(tournament, paid);
    const team = repo.createTeam(tournament.id, { code: 'A', name: 'Team A' });
    repo.setTeamPlayers(team.id, tournament.id, [mate.id], null);
    const remove = async (id: number) => flashText(t, await t.post(`/admin/jugadores/${id}/eliminar`, {}, cookie), cookie);
    expect(await remove(paid.id)).toContain('No se puede borrar: «Nayra» tiene inscripciones o pagos registrados.');
    expect(await remove(mate.id)).toContain('No se puede borrar: tiene equipo en «Relámpago». Quítalo del equipo primero.');
    expect(await remove(loose.id)).toContain('se quitó');
    expect(repo.listPoolPlayers().map((p) => p.name).sort()).toEqual(['Nayra', 'Rexo']);
    // The tournament takes its registrations with it: the player is free again.
    repo.deleteTournament(tournament.id);
    expect(repo.listRegistrations()).toEqual([]);
    expect(await remove(paid.id)).toContain('se quitó');
    t.db.close();
  });

  it('registers whoever already played a previa when an old database is upgraded', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'registrations-')), 'old.db');
    const old = openDatabase(path, migrationsUpTo(27));
    old.exec(`INSERT INTO tournaments (name, slug, format, created_at) VALUES ('Vieja', 'vieja', 'draft_league', '2026-01-01T00:00:00.000Z');
      INSERT INTO pool_players (name, region, mmr, status, created_at, updated_at) VALUES ('Nayra', 'PE', 4310, 'confirmado', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO draft_participants (tournament_id, player_id) VALUES (1, 1);`);
    old.close();
    const upgraded = openDatabase(path, migrationsUpTo(28));
    expect(upgraded.prepare('SELECT registration FROM tournaments').pluck().get()).toBe('sin');
    expect(upgraded.prepare('SELECT tournament_id, player_id, state, source, method, amount, refund FROM registrations').all()).toEqual([
      { tournament_id: 1, player_id: 1, state: 'confirmado', source: 'manual', method: 'exonerado', amount: 0, refund: 'no' },
    ]);
    expect(upgraded.pragma('foreign_key_check')).toEqual([]);
    upgraded.close();
  });
});

describe('reminding an observed player', () => {
  it('is allowed once every 24 hours, and only while observed', () => {
    const tournament = open();
    const registration = send(tournament, player());
    expect(checkCanRemind(repo, registration.id, clock)).toEqual({ ok: false, error: MOVED });
    askCorrection(repo, registration.id, 'No se lee.', 'admin', clock);
    expect(checkCanRemind(repo, registration.id, clock).ok).toBe(true);
    repo.logRegistrationEvent(registration.id, 'recordatorio', { author: 'admin' });
    clock = new Date(clock.getTime() + 23 * 3_600_000);
    expect(checkCanRemind(repo, registration.id, clock)).toEqual({ ok: false, error: 'Ya le enviaste un recordatorio en las últimas 24 horas.' });
    clock = new Date(clock.getTime() + 3_600_000);
    expect(checkCanRemind(repo, registration.id, clock).ok).toBe(true);
  });
});

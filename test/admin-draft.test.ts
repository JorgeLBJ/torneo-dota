import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolPlayer, Tournament } from '../src/db/repository.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';

let t: TestApp;
let cookie: string;
let tournament: Tournament;
let url: string;
let players: PoolPlayer[] = [];

beforeEach(async () => {
  // The wheel is pure chance (S5): pin Math.random so a spin with every team open lands on Team A.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  t = await makeApp();
  cookie = await t.login();
  tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
  url = `/admin/t/${tournament.id}/previa`;
  players = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) =>
    t.repo.createPoolPlayer({
      name: `P${n}`,
      region: 'PE',
      mmr: 3000 + n * 100,
      accountId: null,
      status: 'confirmado',
      notes: null,
      roles: [2],
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  t.db.close();
});

const addParticipants = (ids: number[]) => {
  for (const id of ids) t.repo.addDraftParticipant(tournament.id, id);
};

const configure = (form: Record<string, string>) => t.post(url, form, cookie);

describe('previa: setup', () => {
  it('starts with settings and no teams', () => {
    expect(t.repo.getDraftSettings(tournament.id)).toEqual({
      teams: 6,
      mmrCap: 24000,
      status: 'open',
      pendingSlot: null,
      confirmedAt: null,
    });
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
  });

  it('adds only players with MMR', async () => {
    const noMmr = t.repo.createPoolPlayer({ name: 'Sin MMR', region: 'PE', mmr: null, accountId: null, status: 'por_contactar', notes: null, roles: [] });
    const okRes = await t.post(`${url}/participantes`, { playerId: String(players[0]!.id) }, cookie);
    expect(okRes.headers.get('location')).toBe(url);
    expect(await flashText(t, okRes, cookie)).toContain('se añadió a la previa');
    const bad = await t.post(`${url}/participantes`, { playerId: String(noMmr.id) }, cookie);
    expect(await flashText(t, bad, cookie)).toContain('no tiene MMR');
    expect(t.repo.getDraftState(tournament.id)?.participants).toHaveLength(1);
  });

  it('saves teams, cap and captains and ignores a legacy wheel mode field', async () => {
    addParticipants(players.map((p) => p.id));
    const res = await configure({
      teams: '2',
      mmrCap: '25000',
      wheelMode: 'nada',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
    expect(await flashText(t, res, cookie)).toContain('Previa guardada');
    expect(t.repo.getDraftSettings(tournament.id)).toEqual({ teams: 2, mmrCap: 25000, status: 'open', pendingSlot: null, confirmedAt: null });
    const page = await (await t.get(url, cookie)).text();
    expect(page).toContain('data-combobox');
    expect(t.repo.getDraftState(tournament.id)?.captains).toEqual([
      { slot: 1, playerId: players[0]!.id },
      { slot: 2, playerId: players[1]!.id },
    ]);
  });

  it('validates settings and captains with Spanish messages', async () => {
    addParticipants(players.map((p) => p.id));
    const badTeams = await configure({ teams: '1', mmrCap: '24000' });
    expect(await flashText(t, badTeams, cookie)).toContain('entre 2 y 16 equipos');
    const badCaptain = await configure({ teams: '2', mmrCap: '24000', 'captain:1': '999' });
    expect(await flashText(t, badCaptain, cookie)).toContain('capitán');
  });

  it('asks before removing a captain and clears the team when confirmed', async () => {
    addParticipants(players.map((p) => p.id));
    t.repo.setDraftCaptain(tournament.id, 1, players[0]!.id);
    const ask = await t.post(`${url}/participantes/${players[0]!.id}/eliminar`, {}, cookie);
    const asked = await flashText(t, ask, cookie);
    expect(asked).toContain('capitán de Team A');
    expect(t.repo.getDraftState(tournament.id)?.participants).toHaveLength(10);
    const confirmed = await t.post(`${url}/participantes/${players[0]!.id}/eliminar`, { confirmar: '1' }, cookie);
    expect(await flashText(t, confirmed, cookie)).toContain('se quitó de la previa');
    expect(t.repo.getDraftState(tournament.id)?.participants).toHaveLength(9);
    expect(t.repo.getDraftState(tournament.id)?.captains).toHaveLength(0);
  });
});

describe('previa: the wheel', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '2',
      mmrCap: '24000',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
  };

  it('spins at random among the teams with room and saves the pending team', async () => {
    await setup();
    const res = await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('?turno=1&giro=1');
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1);
    const dialog = await (await t.get(`${url}/ruleta?turno=1`, cookie)).text();
    expect(dialog).toContain('Turno pendiente');
    expect(dialog).toContain('Team A');
    // Reopening a pending turn shows the winner without spinning again.
    expect(dialog).toContain('data-animate="0"');
    // The picker is a searchable radio list of the free players (artboard 04), not a dropdown.
    expect(dialog).toContain('data-draft-options');
    expect(dialog).toContain('type="radio" name="playerId"');
    expect(dialog).toContain('id="draftInvalidate"');
    const animated = await (await t.get(`${url}/ruleta?turno=1&giro=1`, cookie)).text();
    expect(animated).toContain('data-animate="1"');
  });

  it('opens the full screen with the spin button and the history before spinning', async () => {
    await setup();
    const screenshot = await (await t.get(`${url}/ruleta?pantalla=1`, cookie)).text();
    expect(screenshot).toContain('Girar la ruleta');
    expect(screenshot).toContain('Gira para empezar');
    expect(screenshot).toContain('Sin elecciones todavía');
    expect(screenshot).not.toContain('Turno pendiente · salió');
  });

  it('assigns a free player and hands the turn to the last team of the round', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const res = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(await flashText(t, res, cookie)).toContain('se asignó a Team A');
    const state = t.repo.getDraftState(tournament.id)!;
    expect(state.picks).toEqual([{ slot: 1, playerId: players[2]!.id, pickNumber: 1 }]);
    // Team A already picked in round 1: Team B is the only one left in it, so it picks without spinning.
    expect(state.settings.pendingSlot).toBe(2);
  });

  it('refuses a pick for a team that did not win or a player already taken', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const wrong = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[0]!.id) }, cookie);
    expect(await flashText(t, wrong, cookie)).toContain('ya está en un equipo');
    const captain = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[1]!.id) }, cookie);
    expect(await flashText(t, captain, cookie)).toContain('ya está en un equipo');
  });

  it('warns when a pick passes the cap and accepts it with confirmation', async () => {
    await setup();
    t.repo.updateDraftSettings(tournament.id, { mmrCap: 1000 });
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const warn = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(await flashText(t, warn, cookie)).toContain('pasaría el tope');
    expect(t.repo.getDraftState(tournament.id)?.picks).toHaveLength(0);
    const forced = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id), confirmarSobreTope: '1' }, cookie);
    expect(await flashText(t, forced, cookie)).toContain('se asignó');
    expect(t.repo.getDraftState(tournament.id)?.picks).toHaveLength(1);
  });

  it('invalidates only after typing INVALIDAR', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const wrong = await t.post(`${url}/ruleta/invalidar`, { confirmar: 'NO' }, cookie);
    expect(await flashText(t, wrong, cookie)).toContain('Escribe INVALIDAR');
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1);
    const okRes = await t.post(`${url}/ruleta/invalidar`, { confirmar: 'invalidar' }, cookie);
    expect(await flashText(t, okRes, cookie)).toContain('Giro invalidado');
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
  });

  it('undoes the last pick and returns the player to the free list', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(t.repo.getDraftState(tournament.id)?.picks).toHaveLength(1);
    const res = await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('vuelve a la lista de libres');
    const state = t.repo.getDraftState(tournament.id)!;
    expect(state.picks).toHaveLength(0);
    expect(state.settings.pendingSlot).toBeNull();
  });

  it('keeps hidden sections out even by direct URL while the previa is open', async () => {
    await setup();
    const res = await t.post(`/admin/t/${tournament.id}/equipos`, { code: 'Z', name: 'Zeta' }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${url}`);
    expect(await flashText(t, res, cookie)).toContain('La previa está abierta');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
  });

  it('reopens a confirmed previa when nothing has been played', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
    await t.post(`${url}/confirmar`, {}, cookie);
    expect(t.repo.listTeams(tournament.id)).toHaveLength(2);
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Previa reabierta');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('open');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
    expect(t.repo.listMatches(tournament.id, 'group')).toHaveLength(0);
  });

  it('refuses to reopen once a result exists', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
    await t.post(`${url}/confirmar`, {}, cookie);
    const match = t.repo.listMatches(tournament.id, 'group')[0]!;
    t.repo.recordResult(match.id, { winnerId: match.team1Id!, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Ya hay resultados');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
  });

  it('confirms into teams and the round-robin fixture', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
    const res = await t.post(`${url}/confirmar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(await flashText(t, res, cookie)).toContain('Previa confirmada');
    const teams = t.repo.listTeams(tournament.id);
    expect(teams.map((team) => team.code)).toEqual(['A', 'B']);
    expect(teams[0]!.captain).toBe(players[0]!.name);
    expect(t.repo.listMatches(tournament.id, 'group')).toHaveLength(1);
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
  });
});

describe('previa: hardening', () => {
  const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '2',
      mmrCap: '24000',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
  };
  const snapshot = () => JSON.stringify(t.repo.getDraftState(tournament.id));
  const spinAndPick = async (playerId: number) => {
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(playerId), confirmarSobreTope: '1' }, cookie);
  };

  it('refuses every mutation once the previa is confirmed', async () => {
    await setup();
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id);
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 2 });
    const extra = t.repo.createPoolPlayer({ name: 'Extra', region: 'PE', mmr: 4000, accountId: null, status: 'confirmado', notes: null, roles: [2] });
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const before = snapshot();
    const attempts: [string, Record<string, string>][] = [
      [url, { teams: '3', mmrCap: '20000', 'captain:1': String(players[3]!.id) }],
      [`${url}/participantes`, { playerId: String(extra.id) }],
      [`${url}/participantes/${players[2]!.id}/eliminar`, { confirmar: '1' }],
      [`${url}/ruleta/girar`, {}],
      [`${url}/ruleta/asignar`, { playerId: String(players[4]!.id), confirmarSobreTope: '1' }],
      [`${url}/ruleta/invalidar`, { confirmar: 'INVALIDAR' }],
    ];
    for (const [path, form] of attempts) {
      const res = await t.post(path, form, cookie);
      expect(res.status, path).toBe(303);
      expect(await flashText(t, res, cookie), path).toContain(LOCKED);
      expect(snapshot(), path).toBe(before);
    }
    const addJson = await t.post(`${url}/participantes?json=1`, { playerId: String(extra.id) }, cookie);
    expect(addJson.status).toBe(400);
    expect(await addJson.json()).toEqual({ ok: false, error: LOCKED });
    const spinJson = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(spinJson.status).toBe(400);
    expect(await spinJson.json()).toEqual({ ok: false, error: LOCKED });
    expect(snapshot()).toBe(before);
  });

  it('refuses to spin while a team has no captain', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '3', mmrCap: '24000', 'captain:2': String(players[1]!.id) });
    const missing = 'Falta capitán en Team A, Team C: elígelos en la configuración.';
    const res = await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain(missing);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
    const json = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(json.status).toBe(400);
    expect(await json.json()).toEqual({ ok: false, error: missing });
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
  });

  it('answers the spin in JSON with the winning team', async () => {
    await setup();
    const res = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      slot: 1,
      team: { slot: 1, name: 'Team A', captain: players[0]!.name, mmr: players[0]!.mmr },
      direct: false,
      kind: 'wheel',
    });
  });

  it('keeps pick numbers unique after removing a picked participant, so undo removes one pick', async () => {
    await setup();
    await spinAndPick(players[2]!.id);
    await spinAndPick(players[3]!.id);
    await spinAndPick(players[4]!.id);
    await t.post(`${url}/participantes/${players[3]!.id}/eliminar`, { confirmar: '1' }, cookie);
    await spinAndPick(players[5]!.id);
    const numbers = t.repo.getDraftState(tournament.id)!.picks.map((pick) => pick.pickNumber);
    expect(numbers).toHaveLength(3);
    expect(new Set(numbers).size).toBe(numbers.length);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(t.repo.getDraftState(tournament.id)!.picks.map((pick) => pick.playerId)).toEqual([players[2]!.id, players[4]!.id]);
  });

  it('refuses a picked player as captain and the same captain for two teams', async () => {
    await setup();
    t.repo.addDraftPick(tournament.id, 2, players[2]!.id);
    const picked = await configure({
      teams: '2', mmrCap: '24000',
      'captain:1': String(players[2]!.id), 'captain:2': String(players[1]!.id),
    });
    expect(await flashText(t, picked, cookie)).toContain(`${players[2]!.name} ya fue elegido por Team B: no puede ser capitán.`);
    const twice = await configure({
      teams: '2', mmrCap: '24000',
      'captain:1': String(players[5]!.id), 'captain:2': String(players[5]!.id),
    });
    expect(await flashText(t, twice, cookie)).toContain(`Elegiste a ${players[5]!.name} como capitán de dos equipos.`);
    expect(t.repo.getDraftState(tournament.id)?.captains).toEqual([
      { slot: 1, playerId: players[0]!.id },
      { slot: 2, playerId: players[1]!.id },
    ]);
  });

  it('swaps two captains in one save', async () => {
    await setup();
    const res = await configure({
      teams: '2', mmrCap: '24000',
      'captain:1': String(players[1]!.id), 'captain:2': String(players[0]!.id),
    });
    expect(await flashText(t, res, cookie)).toContain('Previa guardada');
    expect(t.repo.getDraftState(tournament.id)?.captains).toEqual([
      { slot: 1, playerId: players[1]!.id },
      { slot: 2, playerId: players[0]!.id },
    ]);
  });

  it('clears the pending turn when the pending team loses or changes its captain', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1);
    await configure({
      teams: '2', mmrCap: '24000',
      'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id),
    });
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1); // nothing changed for Team A
    await configure({
      teams: '2', mmrCap: '24000',
      'captain:1': String(players[5]!.id), 'captain:2': String(players[1]!.id),
    });
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1);
    await t.post(`${url}/participantes/${players[5]!.id}/eliminar`, { confirmar: '1' }, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
  });

  it('clears the pending turn when the teams shrink below it', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '3', mmrCap: '24000' });
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 3 });
    await configure({ teams: '2', mmrCap: '24000' });
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ teams: 2, pendingSlot: null });
  });

  it('refuses to invalidate when there is no pending turn', async () => {
    await setup();
    const res = await t.post(`${url}/ruleta/invalidar`, { confirmar: 'INVALIDAR' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('No hay un giro pendiente.');
  });
});

describe('previa: pure chance and direct assignment (S5)', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
  };
  const pick = (slot: number, index: number) => t.repo.addDraftPick(tournament.id, slot, players[index]!.id);

  it('skips the wheel when only one team has room: no randomness, direct JSON and the full screen', async () => {
    await setup();
    for (const index of [2, 3, 4, 5]) pick(1, index); // Team A complete, only Team B has room
    const random = vi.mocked(Math.random);
    random.mockClear();
    const json = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(json.status).toBe(200);
    expect(await json.json()).toEqual({
      slot: 2,
      team: { slot: 2, name: 'Team B', captain: players[1]!.name, mmr: players[1]!.mmr },
      direct: true,
      kind: 'wheel',
    });
    expect(random).not.toHaveBeenCalled();
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: null });
    const html = await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(html.status).toBe(303);
    expect(html.headers.get('location')).toBe(`${url}/ruleta?pantalla=1`);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
  });

  it('keeps the last team with room as the pending turn after each pick until it is full', async () => {
    await setup();
    for (const index of [2, 3, 4]) pick(1, index);
    for (const index of [5, 6, 7]) pick(2, index); // both teams 4/5: round 4 is reverse, A picked last in round 3
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
    const filled = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[8]!.id) }, cookie);
    expect(filled.headers.get('location')).toBe(`${url}/ruleta?pantalla=1`);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1); // Team B full: Team A goes on directly
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[9]!.id) }, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull(); // everyone complete
  });

  it('undoes picks in direct mode and recomputes the direct turn', async () => {
    await setup();
    for (const index of [2, 3, 4, 5]) pick(1, index);
    for (const index of [6, 7, 8]) pick(2, index);
    await t.post(`${url}/ruleta/girar`, {}, cookie); // direct: Team B
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[9]!.id) }, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
    const first = await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(await flashText(t, first, cookie)).toContain('vuelve a la lista de libres');
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2); // only Team B has room again
    // The direct turn is not a spin to invalidate: undo works while it is pending.
    await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(t.repo.getDraftState(tournament.id)!.picks.map((entry) => entry.pickNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
    // Two more undos empty Team B's picks, the third takes Team A's last pick: Team B is still to pick in
    // round 1 and alone in it, so it keeps a direct turn.
    for (let step = 0; step < 3; step += 1) await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(t.repo.getDraftState(tournament.id)!.picks).toHaveLength(3);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
  });

  it('still refuses undo while a real spin is pending', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '3', mmrCap: '24000',
      'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id), 'captain:3': String(players[9]!.id),
    });
    pick(1, 2); // round 1 still has B and C: the wheel really spins
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const res = await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Hay un giro pendiente');
    expect(t.repo.getDraftState(tournament.id)!.picks).toHaveLength(1);
  });
});

describe('previa: Judgment Day round 1 fixes', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
  };
  const pick = (slot: number, index: number) => t.repo.addDraftPick(tournament.id, slot, players[index]!.id);

  it('JD-C-001: two overlapping assigns for one turn land only once, the loser gets a flash, never a 500', async () => {
    await setup();
    const extra = t.repo.createPoolPlayer({ name: 'P11', region: 'PE', mmr: 3000, accountId: null, status: 'confirmado', notes: null, roles: [2] });
    t.repo.addDraftParticipant(tournament.id, extra.id);
    for (const index of [2, 3, 4, 5]) pick(1, index); // Team A complete
    for (const index of [6, 7, 8]) pick(2, index); // Team B 4/5: direct turn
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
    const [first, second] = await Promise.all([
      t.post(`${url}/ruleta/asignar`, { playerId: String(players[9]!.id), confirmarSobreTope: '1' }, cookie),
      t.post(`${url}/ruleta/asignar`, { playerId: String(extra.id), confirmarSobreTope: '1' }, cookie),
    ]);
    expect([first.status, second.status]).toEqual([303, 303]);
    const flashes = [await flashText(t, first, cookie), await flashText(t, second, cookie)];
    expect(flashes.filter((text) => text.includes('se asignó a Team B'))).toHaveLength(1);
    expect(flashes.filter((text) => text.includes('Primero gira la ruleta'))).toHaveLength(1);
    const after = t.repo.getDraftState(tournament.id)!;
    expect(after.picks.filter((entry) => entry.slot === 2)).toHaveLength(4); // captain + 4 = 5 players
    expect(after.settings.pendingSlot).toBeNull();
  });

  it('a double-submitted confirmation creates the teams once and answers the second with a flash, not a 500', async () => {
    await setup();
    for (const index of [2, 3, 4, 5]) pick(1, index);
    for (const index of [6, 7, 8, 9]) pick(2, index);
    const [first, second] = await Promise.all([t.post(`${url}/confirmar`, {}, cookie), t.post(`${url}/confirmar`, {}, cookie)]);
    expect([first.status, second.status]).toEqual([303, 303]);
    expect(t.repo.listTeams(tournament.id)).toHaveLength(2);
    expect(await flashText(t, second, cookie)).toContain('La previa ya está confirmada');
  });

  it('JD-C-003: refuses to reopen while a best-of series has a game saved but no winner yet', async () => {
    await setup();
    t.repo.updateTournament(tournament.id, { groupGames: 3 });
    for (const index of [2, 3, 4, 5]) pick(1, index);
    for (const index of [6, 7, 8, 9]) pick(2, index);
    await t.post(`${url}/confirmar`, {}, cookie);
    const match = t.repo.listMatches(tournament.id, 'group')[0]!;
    t.repo.saveGame(match.id, { gameNumber: 1, winnerId: match.team1Id!, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
    expect(t.repo.listMatches(tournament.id, 'group')[0]!.winnerId).toBeNull();
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Ya hay resultados');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
    expect(t.repo.listTournamentGames(tournament.id)).toHaveLength(1);
  });

  it('JD-S-001: no direct turn for a team without captain after an undo', async () => {
    await setup();
    for (const index of [2, 3, 4, 5]) pick(1, index); // Team A complete
    for (const index of [6, 7]) pick(2, index);
    const removed = await t.post(`${url}/participantes/${players[1]!.id}/eliminar`, { confirmar: '1' }, cookie);
    expect(await flashText(t, removed, cookie)).toContain('se quitó de la previa');
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // Team B alone has room, but has no captain
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBeNull();
    const refused = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[7]!.id) }, cookie);
    expect(refused.status).toBe(303);
    expect(t.repo.getDraftState(tournament.id)!.picks.filter((entry) => entry.slot === 2)).toHaveLength(1);
  });
});

describe('previa: autosave (S11)', () => {
  const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';
  const save = (form: Record<string, string>) => t.post(`${url}?json=1`, form, cookie);

  it('answers JSON with the save time and stores the settings', async () => {
    addParticipants(players.map((p) => p.id));
    const before = Date.now();
    const res = await save({ teams: '2', mmrCap: '23000', 'captain:1': String(players[0]!.id) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; savedAt: string };
    expect(Object.keys(body).sort()).toEqual(['ok', 'savedAt']);
    expect(body.ok).toBe(true);
    expect(new Date(body.savedAt).toISOString()).toBe(body.savedAt);
    expect(new Date(body.savedAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('flash');
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ teams: 2, mmrCap: 23000 });
    expect(t.repo.getDraftState(tournament.id)?.captains).toEqual([{ slot: 1, playerId: players[0]!.id }]);
  });

  it('refuses with 400 and the same messages as the form, leaving the data untouched', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '3', mmrCap: '24000', 'captain:1': String(players[0]!.id) });
    t.repo.addDraftPick(tournament.id, 3, players[4]!.id);
    const snapshot = () => JSON.stringify(t.repo.getDraftState(tournament.id));
    const before = snapshot();
    const cases: [Record<string, string>, string][] = [
      [{ teams: '1', mmrCap: '24000' }, 'Elige entre 2 y 16 equipos.'],
      [{ teams: '3', mmrCap: '24000', 'captain:1': '999' }, 'Elige un capitán de la lista de participantes.'],
      [
        { teams: '3', mmrCap: '24000', 'captain:1': String(players[5]!.id), 'captain:2': String(players[5]!.id) },
        `Elegiste a ${players[5]!.name} como capitán de dos equipos.`,
      ],
      [{ teams: '2', mmrCap: '24000' }, 'No puedes reducir los equipos por debajo de uno que ya tiene jugadores.'],
    ];
    for (const [form, error] of cases) {
      const res = await save(form);
      expect(res.status, error).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error });
      expect(snapshot()).toBe(before);
    }
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const locked = await save({ teams: '4', mmrCap: '24000' });
    expect(locked.status).toBe(400);
    expect(await locked.json()).toEqual({ ok: false, error: LOCKED });
  });

  it('clears a stale pending turn on autosave', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '3', mmrCap: '24000' });
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 3 });
    const res = await save({ teams: '2', mmrCap: '24000' });
    expect(res.status).toBe(200);
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ teams: 2, pendingSlot: null });
  });
});

describe('previa: review before confirming (S7, S11)', () => {
  const REVIEW = 'Marca «Revisé los equipos sobre el tope» para confirmar.';
  const setupComplete = async (mmrCap: string) => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap, 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
  };

  it('links the board to the review screen', async () => {
    await setupComplete('24000');
    const board = await (await t.get(`${url}/ruleta`, cookie)).text();
    expect(board).toContain(`href="${url}/confirmar"`);
  });

  it('shows every team with players and total against the cap, without the checkbox when nobody is over', async () => {
    await setupComplete('24000');
    const res = await t.get(`${url}/confirmar`, cookie);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Team A');
    expect(html).toContain('Team B');
    for (const p of players) expect(html).toContain(`${p.name}<`);
    // Team A: P1, P3..P6 = 3100 + 3300 + 3400 + 3500 + 3600 = 16 900.
    expect(html).toContain((16900).toLocaleString('es-PE'));
    expect(html).toContain((24000).toLocaleString('es-PE'));
    expect(html).toContain(`action="${url}/confirmar"`);
    expect(html).not.toContain('name="revisado"');
    expect(html).not.toContain('Sobre tope');
  });

  it('requires ticking the review when a team is over the cap', async () => {
    await setupComplete('17000'); // Team B (P2, P7..P10 = 18 600) passes it, Team A (16 900) does not
    const html = await (await t.get(`${url}/confirmar`, cookie)).text();
    expect(html).toContain('name="revisado"');
    expect(html).toContain('Sobre tope');
    const refused = await t.post(`${url}/confirmar`, {}, cookie);
    expect(refused.status).toBe(303);
    expect(refused.headers.get('location')).toBe(`${url}/confirmar`);
    expect(await flashText(t, refused, cookie)).toContain(REVIEW);
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('open');
    const accepted = await t.post(`${url}/confirmar`, { revisado: '1' }, cookie);
    expect(await flashText(t, accepted, cookie)).toContain('Previa confirmada');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(2);
    expect(t.repo.listMatches(tournament.id, 'group')).toHaveLength(1);
  });

  it('keeps refusing an incomplete roster with the missing slots', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
    const res = await t.post(`${url}/confirmar`, { revisado: '1' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Faltan jugadores para confirmar: Team A: faltan 4 · Team B: faltan 4.');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
  });
});

describe('previa: the public page', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    t.repo.setDraftCaptain(tournament.id, 1, players[0]!.id);
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id);
  };

  it('lists the free players with their medals and the teams tab', async () => {
    await setup();
    const html = await (await t.get('/t/relampago/libres')).text();
    expect(html).toContain('Jugadores libres');
    expect(html).toContain('Medalla');
    expect(html).toContain('Leyenda'); // 3 400 MMR falls in Leyenda III with the league table
    expect(html).not.toContain(`<b>${players[0]!.name}</b>`); // the captain is not free
    expect(html).toContain('?ver=equipos');
    expect(html).toContain('orden=nombre');
    // The public list is ordered by MMR unless the visitor asks for names.
    const ranked = await (await t.get('/t/relampago/libres?orden=mmr')).text();
    expect(ranked.indexOf('<b>P10</b>')).toBeGreaterThan(-1);
    expect(ranked.indexOf('<b>P10</b>')).toBeLessThan(ranked.indexOf('<b>P9</b>'));
    const teams = await (await t.get('/t/relampago/libres?ver=equipos')).text();
    expect(teams).toContain('Equipo');
    expect(teams).toContain(players[0]!.name);
    expect(teams).toContain(players[2]!.name);
  });

  it('disappears once the playoffs start', async () => {
    await setup();
    t.repo.updateTournament(tournament.id, { semifinalGames: 1 });
    expect((await t.get('/t/relampago/libres')).status).toBe(200);
    const a = t.repo.createTeam(tournament.id, { code: 'A', name: 'Team A' });
    const b = t.repo.createTeam(tournament.id, { code: 'B', name: 'Team B' });
    t.repo.insertMatches([
      { tournamentId: tournament.id, phase: 'semifinal', round: 1, matchNumber: 1, team1Id: a.id, team2Id: b.id },
    ]);
    const match = t.repo.listMatches(tournament.id, 'semifinal')[0]!;
    t.repo.recordResult(match.id, { winnerId: a.id, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
    expect((await t.get('/t/relampago/libres')).status).toBe(404);
  });

  it('is 404 for a tournament that is not a draft', async () => {
    const other = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    expect(other.format).toBe('league_playoffs');
    expect((await t.get('/t/liga/libres')).status).toBe(404);
  });
});

describe('previa: the admin 404 (L28)', () => {
  it('keeps the panel style under /admin and offers the open previa, while the public 404 stays as it was', async () => {
    const inside = await t.get(`/admin/t/${tournament.id}/no-existe`, cookie);
    expect(inside.status).toBe(404);
    const html = await inside.text();
    expect(html).toContain('Torneos Admin');
    expect(html).toContain('<a class="btn pri" href="/admin">Volver al panel</a>');
    expect(html).toContain(`<a class="btn" href="/admin/t/${tournament.id}/previa">Ir a la previa</a>`);
    expect(html).not.toContain('Ir a la portada');

    const other = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    const elsewhere = await (await t.get(`/admin/t/${other.id}/no-existe`, cookie)).text();
    expect(elsewhere).toContain('<a class="btn" href="/admin/torneos">Ver torneos</a>');
    expect(elsewhere).not.toContain('Ir a la previa');

    const outside = await t.get('/no-existe');
    expect(outside.status).toBe(404);
    const site = await outside.text();
    expect(site).toContain('Ir a la portada');
    expect(site).not.toContain('Volver al panel');
  });
});

describe('previa: bulk add and the pool status (S12)', () => {
  const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';
  const pool = (name: string, mmr: number | null, status: 'por_contactar' | 'confirmado' | 'en_duda' | 'descartado') =>
    t.repo.createPoolPlayer({ name, region: 'PE', mmr, accountId: null, status, notes: null, roles: [1] });
  const ids = () => (t.repo.getDraftState(tournament.id)?.participants ?? []).map((p) => p.id).sort((a, b) => a - b);
  /** The opening tag of the add-dialog row of a player (the rows carry data-name). */
  const rowTag = (html: string, name: string) => html.match(new RegExp(`<div class="draft-mrow"[^>]*data-name="${name}"[^>]*>`))?.[0] ?? '';

  it('adds the valid players in one request and reports the invalid ones without aborting', async () => {
    addParticipants([players[0]!.id]);
    const noMmr = pool('Sin MMR', null, 'confirmado');
    const res = await t.post(
      `${url}/participantes/lote?json=1`,
      { playerId: [String(players[1]!.id), String(noMmr.id), String(players[0]!.id), '99999', String(players[2]!.id)] },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      added: [
        { id: players[1]!.id, name: 'P2' },
        { id: players[2]!.id, name: 'P3' },
      ],
      failed: [
        { id: noMmr.id, name: 'Sin MMR', error: 'Ese jugador no tiene MMR: regístralo en la bolsa antes de añadirlo.' },
        { id: players[0]!.id, name: 'P1', error: 'P1 ya es participante.' },
        { id: 99999, error: 'Ese jugador no existe en la bolsa.' },
      ],
    });
    expect(ids()).toEqual([players[0]!.id, players[1]!.id, players[2]!.id].sort((a, b) => a - b));
  });

  it('answers the form version with a flash summary and a redirect', async () => {
    const noMmr = pool('Sin MMR', null, 'confirmado');
    const res = await t.post(`${url}/participantes/lote`, { playerId: [String(players[3]!.id), String(noMmr.id)] }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(url);
    const flash = await flashText(t, res, cookie);
    expect(flash).toContain('Se añadió 1 jugador a la previa.');
    expect(flash).toContain('No se pudo añadir 1: Sin MMR (Ese jugador no tiene MMR: regístralo en la bolsa antes de añadirlo.)');
    expect(ids()).toEqual([players[3]!.id]);
  });

  it('refuses an empty list with a Spanish error and changes nothing', async () => {
    const json = await t.post(`${url}/participantes/lote?json=1`, {}, cookie);
    expect(json.status).toBe(400);
    expect(await json.json()).toEqual({ ok: false, error: 'Elige al menos un jugador para añadir.' });
    const form = await t.post(`${url}/participantes/lote`, {}, cookie);
    expect(form.status).toBe(303);
    expect(await flashText(t, form, cookie)).toContain('Elige al menos un jugador para añadir.');
    expect(ids()).toEqual([]);
  });

  it('refuses the bulk add once the previa is confirmed', async () => {
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const json = await t.post(`${url}/participantes/lote?json=1`, { playerId: [String(players[0]!.id), String(players[1]!.id)] }, cookie);
    expect(json.status).toBe(400);
    expect(await json.json()).toEqual({ ok: false, error: LOCKED });
    const form = await t.post(`${url}/participantes/lote`, { playerId: String(players[0]!.id) }, cookie);
    expect(form.status).toBe(303);
    expect(await flashText(t, form, cookie)).toContain(LOCKED);
    expect(ids()).toEqual([]);
  });

  it('shows the pool status in the add dialog and hides Descartado until its chip is enabled', async () => {
    pool('Dudoso', 3500, 'en_duda');
    pool('Fuera', 3600, 'descartado');
    const html = await (await t.get(url, cookie)).text();
    const dudoso = rowTag(html, 'Dudoso');
    const fuera = rowTag(html, 'Fuera');
    expect(dudoso).toContain('data-status="en_duda"');
    expect(dudoso).not.toMatch(/\shidden[\s=>]/);
    expect(fuera).toContain('data-status="descartado"');
    expect(fuera).toMatch(/\shidden[\s=>]/);
    expect(html).toContain('<span class="pill next draft-status">En duda</span>');
    expect(html).toContain('<span class="pill off draft-status">Descartado</span>');
    // Every status chip starts pressed except Descartado.
    expect(html).toMatch(/aria-pressed="true" data-filter-status="confirmado"/);
    expect(html).toMatch(/aria-pressed="true" data-filter-status="en_duda"/);
    expect(html).toMatch(/aria-pressed="false" data-filter-status="descartado"/);
    // The bulk button counts only what is visible: 10 + Dudoso, not Fuera.
    expect(html).toContain('data-draft-bulk-open');
    expect(html).toMatch(/Añadir los <span data-draft-bulk-count="true">11<\/span> filtrados/);
  });

  it('shows each participant pool status in the config list with every status chip pressed', async () => {
    const dudoso = pool('Dudoso', 3500, 'en_duda');
    addParticipants([players[0]!.id, dudoso.id]);
    const html = await (await t.get(url, cookie)).text();
    const list = html.slice(html.indexOf('data-draft-live="plist"'), html.indexOf('data-draft-live="ptotals"'));
    expect(list).toMatch(/<li class="draft-prow"[^>]*data-name="Dudoso"[^>]*data-status="en_duda"|<li class="draft-prow"[^>]*data-status="en_duda"[^>]*data-name="Dudoso"/);
    expect(list).toContain('<span class="pill next draft-status">En duda</span>');
    expect(list).toContain('<span class="pill ok draft-status">Confirmado</span>');
    // Every chip starts pressed, and the narrow card only lists the statuses somebody has.
    const parts = html.slice(html.indexOf('id="participantes"'), html.indexOf('data-draft-live="plist"'));
    expect(parts).toMatch(/aria-pressed="true" data-filter-status="en_duda"/);
    expect(parts).toMatch(/aria-pressed="true" data-filter-status="confirmado"/);
    expect(parts).not.toContain('data-filter-status="descartado"');
  });
});

describe('previa: rounds, reverse queue and SALTAR (S5)', () => {
  const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';
  // Three teams led by P1, P2, P3; P4-P10 plus five extras are free to pick.
  const setup = async () => {
    const extras = [11, 12, 13, 14, 15].map((n) =>
      t.repo.createPoolPlayer({ name: `P${n}`, region: 'PE', mmr: 3000 + n * 100, accountId: null, status: 'confirmado', notes: null, roles: [2] }),
    );
    players = [...players, ...extras];
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '3', mmrCap: '24000',
      'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id), 'captain:3': String(players[2]!.id),
    });
  };
  let next = 3;
  const free = () => String(players[next++]!.id);
  const pick = (slot: number) => t.repo.addDraftPick(tournament.id, slot, players[next++]!.id);
  const assign = () => t.post(`${url}/ruleta/asignar`, { playerId: free(), confirmarSobreTope: '1' }, cookie);
  const pending = () => t.repo.getDraftSettings(tournament.id)?.pendingSlot;
  const saltar = (confirmar: string, json = false) => t.post(`${url}/ruleta/saltar${json ? '?json=1' : ''}`, { confirmar }, cookie);
  // The team card counts the captain plus the picks so far.
  const team = (slot: number) => {
    const state = t.repo.getDraftState(tournament.id)!;
    const ids = [players[slot - 1]!.id, ...state.picks.filter((entry) => entry.slot === slot).map((entry) => entry.playerId)];
    const mmr = ids.reduce((sum, id) => sum + players.find((p) => p.id === id)!.mmr!, 0);
    return { slot, name: `Team ${String.fromCharCode(64 + slot)}`, captain: players[slot - 1]!.name, mmr };
  };
  beforeEach(() => {
    next = 3;
  });

  it('spins only among the teams that have not picked in the wheel round', async () => {
    await setup();
    pick(1); // Team A picked in round 1
    const res = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(await res.json()).toEqual({ slot: 2, team: team(2), direct: false, kind: 'wheel' });
    expect(pending()).toBe(2);
  });

  it('gives the last team of a wheel round its turn without randomness', async () => {
    await setup();
    pick(1);
    pick(2);
    const random = vi.mocked(Math.random);
    random.mockClear();
    const res = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(await res.json()).toEqual({ slot: 3, team: team(3), direct: true, kind: 'wheel' });
    expect(random).not.toHaveBeenCalled();
  });

  it('runs a reverse round as a queue: no randomness, the head is always the pending turn', async () => {
    await setup();
    pick(1);
    pick(2);
    await t.post(`${url}/ruleta/girar`, {}, cookie); // direct: Team C, last of round 1
    await assign();
    // Round 1 went A, B, C: round 2 starts with C.
    expect(pending()).toBe(3);
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: null });
    const random = vi.mocked(Math.random);
    random.mockClear();
    const res = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(await res.json()).toEqual({ slot: 3, team: team(3), direct: true, kind: 'reverse' });
    await assign();
    expect(pending()).toBe(2);
    await assign();
    expect(pending()).toBe(1);
    await assign();
    expect(pending()).toBeNull(); // round 3 is a wheel round with three teams: spin again
    expect(random).not.toHaveBeenCalled();
  });

  it('moves the current team to the end of the queue after typing SALTAR', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot); // round 2 queue: C, B, A
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(pending()).toBe(3);
    const before = JSON.stringify(t.repo.getDraftState(tournament.id));
    const wrong = await saltar('nada');
    expect(await flashText(t, wrong, cookie)).toContain('Escribe SALTAR para pasar el turno al final.');
    expect(JSON.stringify(t.repo.getDraftState(tournament.id))).toBe(before);
    const res = await saltar('saltar', true);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, slot: 2, team: team(2), direct: true, kind: 'reverse', moved: 3 });
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([{ round: 2, slot: 3 }]);
    expect(pending()).toBe(2);
    await assign();
    expect(pending()).toBe(1);
    await assign();
    expect(pending()).toBe(3); // the moved team keeps its pick, at the end
    const last = await saltar('SALTAR');
    expect(await flashText(t, last, cookie)).toContain('Es el último de la ronda: no hay a quién pasarle el turno.');
    const json = await saltar('SALTAR', true);
    expect(json.status).toBe(400);
    expect(await json.json()).toEqual({ ok: false, error: 'Es el último de la ronda: no hay a quién pasarle el turno.' });
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([{ round: 2, slot: 3 }]);
    const form = await t.post(`${url}/ruleta/saltar`, { confirmar: 'SALTAR' }, cookie);
    expect(form.status).toBe(303);
  });

  it('refuses SALTAR in a wheel round, without a pending turn and once confirmed', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie); // round 1: a spun turn
    const wheel = await saltar('SALTAR');
    expect(await flashText(t, wheel, cookie)).toContain('Solo se puede saltar en una ronda inversa.');
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: null });
    for (const slot of [1, 2, 3]) pick(slot);
    const none = await saltar('SALTAR', true);
    expect(await none.json()).toEqual({ ok: false, error: 'No hay un turno pendiente.' });
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 3, status: 'confirmed' });
    const before = JSON.stringify(t.repo.getDraftState(tournament.id));
    const locked = await saltar('SALTAR');
    expect(await flashText(t, locked, cookie)).toContain(LOCKED);
    expect(JSON.stringify(t.repo.getDraftState(tournament.id))).toBe(before);
  });

  it('undoes across rounds: the moves of a round that is undone are forgotten', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot);
    await t.post(`${url}/ruleta/girar`, {}, cookie); // round 2: C
    await saltar('SALTAR'); // queue B, A, C
    await assign(); // B
    expect(pending()).toBe(1);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // B's round 2 pick: still round 2, the move stays
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([{ round: 2, slot: 3 }]);
    expect(pending()).toBe(2);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // C's round 1 pick: back to round 1, C alone in it
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([]);
    expect(pending()).toBe(3);
    await assign();
    expect(pending()).toBe(3); // round 2 starts again with C, no longer moved
  });
});

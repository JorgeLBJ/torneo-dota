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
      mmrCap: 24200,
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
    expect(asked).toContain('P1 es capitán de su equipo.');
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
    expect(dialog).toContain('Team ?');
    expect(dialog).toContain('<span data-turn-name="true">P1</span>');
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
    // design/ruleta-rondas: the placeholder before a spin reads «Gira la ruleta» and names who can come out.
    expect(screenshot).toContain('Gira la ruleta');
    expect(screenshot).toContain('Sortea entre P1 y P2.');
    expect(screenshot).toContain('Sin elecciones todavía');
    expect(screenshot).not.toContain('Turno pendiente · salió');
  });

  it('assigns a free player and hands the turn to the last team of the round', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const res = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(await flashText(t, res, cookie)).toContain('P1 eligió a P3.');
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
    expect(await flashText(t, warn, cookie)).toContain('P1 pasaría el tope');
    expect(t.repo.getDraftState(tournament.id)?.picks).toHaveLength(0);
    const forced = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id), confirmarSobreTope: '1' }, cookie);
    expect(await flashText(t, forced, cookie)).toContain('P1 eligió a P3.');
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

  // A draft tournament confirmed before S13 plays a league: its fixture is inserted here as that one had it.
  const legacyLeagueMatch = () => {
    const [a, b] = t.repo.listTeams(tournament.id);
    t.repo.insertMatches([{ tournamentId: tournament.id, phase: 'group', round: 1, matchNumber: 1, team1Id: a!.id, team2Id: b!.id }]);
    return t.repo.listMatches(tournament.id, 'group')[0]!;
  };

  it('refuses to reopen once a result exists', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
    await t.post(`${url}/confirmar`, {}, cookie);
    const match = legacyLeagueMatch();
    t.repo.recordResult(match.id, { winnerId: match.team1Id!, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Ya hay resultados');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
  });

  // S13: no round robin any more; the teams wait for their letter in the seeding of the playoff.
  it('confirms into teams without letters and opens the seeding', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id);
    const res = await t.post(`${url}/confirmar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${url}/siembra`);
    expect(await flashText(t, res, cookie)).toContain('Previa confirmada');
    const teams = t.repo.listTeams(tournament.id);
    expect(teams.map((team) => [team.code, team.name])).toEqual([
      ['1', 'Team ?'],
      ['2', 'Team ?'],
    ]);
    expect(teams[0]!.captain).toBe(players[0]!.name);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(0);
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
    const missing = 'Faltan 2 capitanes: elígelos en la configuración.';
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
      team: { slot: 1, name: players[0]!.name, captain: players[0]!.name, mmr: players[0]!.mmr, average: players[0]!.mmr },
      direct: false,
      kind: 'wheel',
    });
  });

  it('keeps pick numbers unique after removing a picked participant, so undo removes one pick', async () => {
    await setup();
    await spinAndPick(players[2]!.id);
    await spinAndPick(players[3]!.id);
    await t.post(`${url}/ruleta/modo`, { modo: 'ruleta' }, cookie); // round 2 needs its kind (L42)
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
    expect(await flashText(t, picked, cookie)).toContain(`${players[2]!.name} ya fue elegido por el equipo de ${players[1]!.name}: no puede ser capitán.`);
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
      team: { slot: 2, name: players[1]!.name, captain: players[1]!.name, mmr: players[1]!.mmr, average: players[1]!.mmr },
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
    for (const index of [5, 6, 7]) pick(2, index); // both teams 4/5: round 4, A picked last in round 3
    t.repo.setDraftRoundKind(tournament.id, 4, 'reverse'); // round 4 chosen as inversa (L42)
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(2);
    const filled = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[8]!.id) }, cookie);
    expect(filled.headers.get('location')).toBe(`${url}/ruleta?pantalla=1&nuevo=7`);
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
    expect(flashes.filter((text) => text.includes('P2 eligió a'))).toHaveLength(1);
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
    // A draft tournament confirmed before S13 plays a league: its fixture is inserted as that one had it.
    const [a, b] = t.repo.listTeams(tournament.id);
    t.repo.insertMatches([{ tournamentId: tournament.id, phase: 'group', round: 1, matchNumber: 1, team1Id: a!.id, team2Id: b!.id }]);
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
    expect(html).toContain('<h3>P1</h3>');
    expect(html).toContain('<h3>P2</h3>');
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
    expect(t.repo.listMatches(tournament.id)).toHaveLength(0);
  });

  it('keeps refusing an incomplete roster with the missing slots', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
    const res = await t.post(`${url}/confirmar`, { revisado: '1' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Faltan jugadores para confirmar: P1: faltan 4 · P2: faltan 4.');
    expect(t.repo.listTeams(tournament.id)).toHaveLength(0);
  });
});

describe('previa: the public page', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    t.repo.setDraftCaptain(tournament.id, 1, players[0]!.id);
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id);
  };

  // L42: the previa is a tab of the live tournament's public site; /t/:slug/libres only redirects to it.
  it('shows the free players with their medals and the teams in the Previa tab of the live tournament', async () => {
    await setup();
    t.repo.setActiveTournament(tournament.id);
    const old = await t.get('/t/relampago/libres');
    expect(old.status).toBe(302);
    expect(old.headers.get('location')).toMatch(/^\/t\/relampago#previa-/);
    const html = await (await t.get('/t/relampago')).text();
    expect(html).toContain('Jugadores libres');
    expect(html).toContain('Leyenda'); // 3 400 MMR falls in Leyenda III with the league table
    expect(html).toContain(players[2]!.name); // picked by Team ?, shown in its card
    expect(html).toContain('Team ?');
  });

  it('disappears once the playoffs start', async () => {
    await setup();
    t.repo.setActiveTournament(tournament.id);
    t.repo.updateTournament(tournament.id, { semifinalGames: 1 });
    expect((await t.get('/t/relampago/libres')).status).toBe(302);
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
    return { slot, name: players[slot - 1]!.name, captain: players[slot - 1]!.name, mmr, average: Math.round(mmr / ids.length) };
  };
  // Round 2 is played as inversa in these tests: the organizer chooses it before the round (L42).
  const reverseRound2 = () => t.repo.setDraftRoundKind(tournament.id, 2, 'reverse');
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
    expect(pending()).toBeNull(); // round 2 waits for its kind
    await t.post(`${url}/ruleta/modo`, { modo: 'inversa' }, cookie);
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
    expect(pending()).toBeNull(); // round 3 waits for its kind
    expect(random).not.toHaveBeenCalled();
  });

  it('moves the current team to the end of the queue after typing SALTAR', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot); // round 2 queue: C, B, A
    reverseRound2();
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
    reverseRound2();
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
    reverseRound2();
    await t.post(`${url}/ruleta/girar`, {}, cookie); // round 2: C
    await saltar('SALTAR'); // queue B, A, C
    await assign(); // B
    await assign(); // A
    expect(pending()).toBe(3);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // A's round 2 pick: round 2 keeps B's pick, the move stays
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([{ round: 2, slot: 3 }]);
    expect(t.repo.getDraftState(tournament.id)?.roundKinds).toEqual([{ round: 2, kind: 'reverse' }]);
    expect(pending()).toBe(1);
    // B's round 2 pick: round 2 is left without picks, so it forgets its kind and its move (L42).
    await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(t.repo.getDraftState(tournament.id)?.skips).toEqual([]);
    expect(t.repo.getDraftState(tournament.id)?.roundKinds).toEqual([]);
    expect(pending()).toBeNull(); // round 2 asks again
    await t.post(`${url}/ruleta/modo`, { modo: 'inversa' }, cookie);
    expect(pending()).toBe(3); // round 2 starts again with C, no longer moved
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // C's round 1 pick: back to round 1, C alone in it
    expect(t.repo.getDraftState(tournament.id)?.roundKinds).toEqual([]);
    expect(pending()).toBe(3);
  });

  // T19 · Screens per design/ruleta-rondas 01, 04 and 05.
  const screen = async () => (await t.get(`${url}/ruleta?pantalla=1`, cookie)).text();
  const turnDialog = (html: string) => html.slice(html.indexOf('<dialog class="draft-turn'));

  it('shows a wheel round with the round strip, the grid and the teams that already picked hatched', async () => {
    await setup();
    pick(1); // Team A picked first in round 1
    const html = turnDialog(await screen());
    expect(html).toContain('<b>Ronda 1 de 4 · ruleta</b>');
    expect(html).toMatch(/<li class="c" aria-current="step">.*?<b>R1<\/b>Ruleta<\/li>/);
    expect(html).toContain('<b>1 de 12 elecciones</b> · quedan 2 en la ronda');
    // Grid rows labelled by kind, the current one with its progress.
    expect(html).toContain('R1 <span class="ty">·</span> Ruleta<small>en curso · 1/3</small>');
    expect(html).toContain('R2 <span class="ty">·</span> <span class="kq">Por elegir modo</span><small>pendiente</small>');
    expect(html).toContain('R3 <span class="ty">·</span> <span class="kq">Por elegir modo</span><small>pendiente</small>');
    expect(html).toContain(`<span>${players[3]!.name}</span>`);
    expect(html).toContain('<span class="o">1.º</span>');
    // If round 2 is chosen as inversa it follows round 1 from the end: Team A picked 1.º of 3, so it would be 3.º.
    expect(html).toContain('Turno 3.º<span>si es inversa</span>');
    // Team A is hatched on the wheel with its turn and never drawn; B and C can still come out.
    expect(html).toMatch(/data-slice="1" data-off="1"/);
    expect(html).not.toMatch(/data-slice="2" data-off/);
    expect(html).toContain('✓ 1.º · R1');
    expect(html).toContain('Ya eligió en esta ronda (con su turno)');
    expect(html).toContain('Sortea entre P2 y P3. Los que ya eligieron en esta ronda no pueden salir.');
    expect(html).toContain('Girar · 2 en la ruleta');
    expect(html).toContain('<h3 id="nxTitle">Ronda 2 si es inversa</h3>');
    expect(html).toContain('quien elige 3.º ahora, elige 1.º en la ronda 2.');
    // Bottom strip: where each team stands in the round.
    expect(html).toContain('<span class="tag " data-strip-tag="true">✓ R1 · 1.º</span>');
    expect(html).toContain('<span class="tag ok-text" data-strip-tag="true">en la ruleta</span>');
  });

  it('marks the drawn team in the grid and keeps INVALIDAR for a spun turn', async () => {
    await setup();
    pick(1);
    await t.post(`${url}/ruleta/girar`, {}, cookie); // Math.random pinned: Team B
    const html = turnDialog(await screen());
    expect(html).toContain('Turno pendiente · giro 2 de 2 · ronda 1');
    expect(html).toContain('Eligiendo<span>2.º · salió</span>');
    expect(html).toContain('id="draftInvalidate"');
    expect(html).toContain('<span class="tag gold-text" data-strip-tag="true">eligiendo · 2.º</span>');
  });

  it('gives the last team of a wheel round the «elige sin girar» screen: no spin, no invalidate', async () => {
    await setup();
    pick(1);
    pick(2);
    await t.post(`${url}/ruleta/girar`, {}, cookie); // direct: Team C
    const html = turnDialog(await screen());
    expect(html).toContain('Último de la ronda 1 · se asigna sin girar');
    expect(html).toContain('Sin giro: P3 es el último');
    expect(html).toContain('Último<span>3.º · sin girar</span>');
    expect(html).toContain('3.º · sin girar');
    expect(html).not.toContain('data-draft-spin="true"');
    expect(html).not.toContain('id="draftInvalidate"');
    // The full preview of round 2: C, B, A.
    expect(html).toContain('Si es inversa: <b>P2, P1</b> … según el orden de esta ronda');
  });

  it('shows a reverse round as a queue with the contingency dialog instead of the wheel', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot); // round 1: A, B, C → round 2 queue: C, B, A
    reverseRound2();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const html = turnDialog(await screen());
    expect(html).toContain('<b>Ronda 2 de 4 · inversa</b>');
    expect(html).toMatch(/<li class="d">.*?<b>R1<\/b>Ruleta ✓<\/li>/);
    expect(html).not.toContain('data-wheel');
    expect(html).not.toContain('id="draftInvalidate"');
    expect(html).toContain('<h2 id="queueTitle">Orden de elección</h2>');
    expect(html).toContain('Orden inverso de la ronda 1 (<b>P1, P2, P3</b>): quien eligió último, elige primero.');
    expect(html).toContain('Ahora elige: P3 · 1.º de 3');
    expect(html).toContain('Siguiente');
    expect(html).toContain('En espera');
    expect(html).toContain('Ahora elige · 1.º de 3 · orden inverso');
    expect(html).toMatch(/Asignar P\d+ a P3 y seguir/);
    expect(html).toContain('Eligiendo<span>1.º de 3</span>');
    expect(html).toContain('Turno 2.º<span>en la cola</span>');
    expect(html).toContain('<span class="tag fg" data-strip-tag="true">turno 3.º</span>');
    // Contingency: a discreet link, a dialog with the resulting order and SALTAR typed to enable the button.
    expect(html).toContain('data-draft-skip-open');
    expect(html).toContain('Contingencia…');
    expect(html).toContain(`action="${url}/ruleta/saltar"`);
    expect(html).toContain('Pasar a P3 al final de la cola');
    expect(html).toContain('aria-label="Nuevo orden: P2, P1, P3"');
    expect(html).toContain('<button class="btn danger" type="submit" disabled="" data-draft-skip-button="true">Pasar a P3 al final</button>');
    // The kind can still change: the round has no picks yet.
    expect(html).toContain('Cambiar a ruleta');
    // After SALTAR the moved team is tagged and Team B picks now.
    await saltar('SALTAR');
    const moved = turnDialog(await screen());
    expect(moved).toContain('Ahora elige: P2 · 1.º de 3');
    expect(moved).toContain('<span class="draft-moved">movido</span>');
    expect(moved).toContain('Pasar a P2 al final de la cola');
  });

  it('hides the contingency for the last team of a reverse round', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot);
    reverseRound2();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await assign();
    await assign();
    const html = turnDialog(await screen());
    expect(html).toContain('Ahora elige: P1 · 3.º de 3');
    expect(html).not.toContain('data-draft-skip-open');
    expect(html).not.toContain('id="draftSkip"');
  });

  it('renders the scalable picker: search, role chips, cap toggle, sort and the free counter', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const html = turnDialog(await screen());
    expect(html).toContain('placeholder="Buscar por nombre o alias de Dota (sin tildes)"');
    expect(html).toContain('data-pk-role="5" title="Support 5">S5</button>');
    expect(html).toContain('role="switch" aria-checked="false" data-pk-fit="true"><i aria-hidden="true"></i>Solo los que entran en el tope</button>');
    expect(html).toContain('data-pk-sort="name">Nombre</button>');
    expect(html).toContain('<b>12</b> libres · <b>12</b> entran');
    expect(html).toContain('<span class="ft fin" data-fit="true">entra · sobran');
    expect(html).not.toContain('al azar entre');
  });

  it('labels the board by round: «Girar la ruleta» in a wheel round, «Continuar la ronda inversa» in a reverse one', async () => {
    await setup();
    const wheel = await (await t.get(`${url}/ruleta`, cookie)).text();
    expect(wheel).toContain('Ronda 1 de 4 · ruleta');
    expect(wheel).toContain('>Girar la ruleta</a>');
    expect(wheel).toContain('class="draft-rgrid"');
    for (const slot of [1, 2, 3]) pick(slot);
    reverseRound2();
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 3 });
    const reverse = await (await t.get(`${url}/ruleta`, cookie)).text();
    expect(reverse).toContain('Ronda 2 de 4 · inversa');
    expect(reverse).toContain('>Continuar la ronda inversa</a>');
    expect(reverse).toContain('Sin ruleta: eligen en el orden inverso de la ronda 1, quien eligió último elige primero.');
    for (const text of [wheel, reverse]) {
      expect(text).not.toContain('al azar entre los equipos con cupo');
      expect(text).not.toMatch(/[Ss]olo Team [A-C] tiene cupo/);
    }
    const config = await (await t.get(url, cookie)).text();
    expect(config).toContain('Ronda 1 con ruleta; desde la 2 eliges ruleta o inversa en cada ronda.');
    expect(config).not.toContain('sortea al azar entre los equipos con cupo');
  });
});

// ---------------------------------------------------------------------------------------------------------
// T22 / T23 (L42): «Team ?» with the captain as the title, averages, the chosen kind per round and invalidating
// the latest round.

describe('previa: the kind of each round is chosen (T23)', () => {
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
  const kinds = () => t.repo.getDraftState(tournament.id)?.roundKinds;
  const modo = (value: string, json = false) => t.post(`${url}/ruleta/modo${json ? '?json=1' : ''}`, { modo: value }, cookie);
  const snapshot = () => JSON.stringify(t.repo.getDraftState(tournament.id));
  const screen = async () => {
    const html = await (await t.get(`${url}/ruleta?pantalla=1`, cookie)).text();
    return html.slice(html.indexOf('<dialog class="draft-turn'));
  };
  const team = (slot: number) => {
    const state = t.repo.getDraftState(tournament.id)!;
    const ids = [players[slot - 1]!.id, ...state.picks.filter((entry) => entry.slot === slot).map((entry) => entry.playerId)];
    const mmr = ids.reduce((sum, id) => sum + players.find((p) => p.id === id)!.mmr!, 0);
    return { slot, name: players[slot - 1]!.name, captain: players[slot - 1]!.name, mmr, average: Math.round(mmr / ids.length) };
  };
  beforeEach(() => {
    next = 3;
  });

  it('gives no turn in round 2 until ruleta or inversa is chosen, and the turn screen asks for it', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot); // round 1: A, B, C
    const spin = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(spin.status).toBe(400);
    expect(await spin.json()).toEqual({ ok: false, error: 'Elige el modo de la ronda 2: ruleta o inversa.' });
    expect(pending()).toBeNull();
    const html = await screen();
    expect(html).toContain('¿Cómo se elige la ronda 2?');
    expect(html).toContain(`action="${url}/ruleta/modo"`);
    expect(html).toContain('name="modo" value="ruleta"');
    expect(html).toContain('name="modo" value="inversa"');
    expect(html).toContain('Sorteo entre los que faltan.');
    // The reverse option shows the order it would give: round 1 went P1, P2, P3 → P3, P2, P1.
    expect(html).toContain('Orden inverso de la ronda 1 (P3, P2, P1).');
    expect(html).toContain('<b>R2</b>· ?');
    expect(html).toContain('Por elegir modo');
    expect(html).not.toContain('data-draft-options');
    const board = await (await t.get(`${url}/ruleta`, cookie)).text();
    expect(board).toContain('>Elegir modo de la ronda 2</a>');
  });

  it('chooses inversa: the queue head picks at once; it can change before the first pick and is locked after', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot);
    const reverse = await modo('inversa', true);
    expect(reverse.status).toBe(200);
    expect(await reverse.json()).toEqual({ ok: true, round: 2, kind: 'reverse', pending: 3, team: team(3) });
    expect(kinds()).toEqual([{ round: 2, kind: 'reverse' }]);
    expect(pending()).toBe(3);
    expect(await screen()).toContain('Cambiar a ruleta');
    // «Retroceder» before any pick: back to the wheel, no turn until the spin.
    const wheel = await modo('ruleta');
    expect(wheel.status).toBe(303);
    expect(wheel.headers.get('location')).toBe(`${url}/ruleta?pantalla=1`);
    expect(await flashText(t, wheel, cookie)).toContain('Ronda 2 con ruleta.');
    expect(kinds()).toEqual([{ round: 2, kind: 'wheel' }]);
    expect(pending()).toBeNull();
    expect(await screen()).toContain('Cambiar a inversa');
    await modo('inversa');
    expect(pending()).toBe(3);
    await assign(); // P3's team picks first
    expect(pending()).toBe(2);
    const before = snapshot();
    const locked = await modo('ruleta', true);
    expect(locked.status).toBe(400);
    expect(await locked.json()).toEqual({ ok: false, error: 'La ronda 2 ya empezó: su modo queda fijo. Invalida la ronda para cambiarlo.' });
    expect(snapshot()).toBe(before);
    expect(await screen()).not.toContain('Cambiar a ruleta');
  });

  it('chooses ruleta: the next spin draws among the teams still to pick and the last one picks directly', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot);
    await modo('ruleta');
    const first = await t.post(`${url}/ruleta/girar?json=1`, {}, cookie);
    expect(await first.json()).toEqual({ slot: 1, team: team(1), direct: false, kind: 'wheel' });
    await assign();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(pending()).toBe(2); // Math.random pinned to 0: the first of B and C
    await assign();
    expect(pending()).toBe(3); // the last of the round, without spinning
    await assign();
    expect(pending()).toBeNull(); // round 3 has no kind yet
    expect(draftRoundNumber()).toBe(3);
  });

  it('refuses the choice in round 1, with an invalid value and once confirmed, changing nothing', async () => {
    await setup();
    const cases: [string, string][] = [
      ['inversa', 'La ronda 1 siempre es con ruleta.'],
      ['serpiente', 'Elige «ruleta» o «inversa».'],
    ];
    for (const [value, error] of cases) {
      const before = snapshot();
      const res = await modo(value, true);
      expect(res.status, value).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error });
      expect(snapshot()).toBe(before);
    }
    for (const slot of [1, 2, 3]) pick(slot);
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const before = snapshot();
    const res = await modo('inversa');
    expect(await flashText(t, res, cookie)).toContain(LOCKED);
    expect(snapshot()).toBe(before);
  });

  it('undo forgets the kind of a round left with no picks, but never round 1', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot);
    await modo('inversa');
    expect(pending()).toBe(3);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie); // C's round 1 pick: round 2 has no picks and no kind
    expect(kinds()).toEqual([]);
    expect(pending()).toBe(3); // C alone in round 1
    await assign();
    expect(pending()).toBeNull(); // round 2 asks again
  });

  function draftRoundNumber() {
    const picks = t.repo.getDraftState(tournament.id)!.picks;
    const counts = [1, 2, 3].map((slot) => picks.filter((entry) => entry.slot === slot).length);
    return Math.min(...counts) + 1;
  }
});

describe('previa: invalidating the latest round (T23)', () => {
  const LOCKED = 'La previa está confirmada: reábrela para hacer cambios.';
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
  const pick = (slot: number) => t.repo.addDraftPick(tournament.id, slot, players[next++]!.id);
  const assign = () => t.post(`${url}/ruleta/asignar`, { playerId: String(players[next++]!.id), confirmarSobreTope: '1' }, cookie);
  const invalidate = (confirmar: string, json = false) => t.post(`${url}/ruleta/invalidar-ronda${json ? '?json=1' : ''}`, { confirmar }, cookie);
  const state = () => t.repo.getDraftState(tournament.id)!;
  const snapshot = () => JSON.stringify(state());
  beforeEach(() => {
    next = 3;
  });

  it('removes every pick, SALTAR move and the kind of the latest round in one go; the players go back to free', async () => {
    await setup();
    for (const slot of [1, 2, 3]) pick(slot); // P4, P5, P6 in round 1
    await t.post(`${url}/ruleta/modo`, { modo: 'inversa' }, cookie); // queue C, B, A
    await assign(); // C picks P7
    await t.post(`${url}/ruleta/saltar`, { confirmar: 'SALTAR' }, cookie); // B to the end: A, B
    await assign(); // A picks P8
    expect(state().picks).toHaveLength(5);
    // The turn screen and the board offer the round that can be invalidated, and the dialog lists who goes back.
    const html = await (await t.get(`${url}/ruleta?pantalla=1`, cookie)).text();
    expect(html).toContain('Invalidar ronda 2…');
    expect(html).toContain('id="draftInvalidateRound"');
    expect(html).toContain(`action="${url}/ruleta/invalidar-ronda"`);
    expect(html).toContain('placeholder="INVALIDAR RONDA 2"');
    expect(html).toMatch(/Vuelven a la lista de libres:[\s\S]*P7[\s\S]*P8/);
    const board = await (await t.get(`${url}/ruleta`, cookie)).text();
    expect(board).toContain('Invalidar ronda 2…');
    // Only the latest round: typing an earlier one is refused and changes nothing.
    const before = snapshot();
    const earlier = await invalidate('INVALIDAR RONDA 1');
    expect(await flashText(t, earlier, cookie)).toContain('Escribe INVALIDAR RONDA 2 para confirmar.');
    expect(snapshot()).toBe(before);
    const res = await invalidate('invalidar ronda 2', true);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, round: 2, freed: ['P7', 'P8'] });
    const after = state();
    expect(after.picks.map((entry) => entry.playerId)).toEqual([players[3]!.id, players[4]!.id, players[5]!.id]);
    expect(after.skips).toEqual([]);
    expect(after.roundKinds).toEqual([]);
    expect(after.settings.pendingSlot).toBeNull();
    // Round 1 is now the latest with picks; it keeps the wheel and its players return too.
    const form = await invalidate('INVALIDAR RONDA 1');
    expect(form.status).toBe(303);
    expect(await flashText(t, form, cookie)).toContain('Ronda 1 invalidada: P4, P5 y P6 vuelven a la lista de libres.');
    expect(state().picks).toEqual([]);
  });

  it('refuses with nothing to invalidate, with the wrong text and once confirmed', async () => {
    await setup();
    const none = await invalidate('INVALIDAR RONDA 1', true);
    expect(none.status).toBe(400);
    expect(await none.json()).toEqual({ ok: false, error: 'No hay elecciones que invalidar.' });
    pick(1);
    const wrong = await invalidate('INVALIDAR', true);
    expect(await wrong.json()).toEqual({ ok: false, error: 'Escribe INVALIDAR RONDA 1 para confirmar.' });
    expect(state().picks).toHaveLength(1);
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const before = snapshot();
    const locked = await invalidate('INVALIDAR RONDA 1');
    expect(await flashText(t, locked, cookie)).toContain(LOCKED);
    expect(snapshot()).toBe(before);
  });
});

describe('previa: «Team ?» with the captain as the title and the average MMR (T22)', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id) });
  };
  const fmt = (value: number) => value.toLocaleString('es-PE');
  // No letter of a team anywhere in the previa: the stakeholder reserves them for the playoff (L42).
  const noLetters = (html: string) => expect(html).not.toMatch(/Team [A-P]\b/);

  it('defaults the cap of a new tournament to 24 200 and says so', async () => {
    expect(t.repo.getDraftSettings(tournament.id)?.mmrCap).toBe(24200);
    const page = await (await t.get(url, cookie)).text();
    expect(page).toContain(`por defecto ${fmt(24200)}`);
  });

  it('titles the config cards with the captain, «Sin capitán» without one, «Team ?» below and the average', async () => {
    await setup();
    const page = await (await t.get(url, cookie)).text();
    noLetters(page);
    expect(page).toContain('<h3>P1</h3>');
    expect(page).toContain('<h3>Sin capitán</h3>');
    expect(page).toContain('<small class="tq">Team ?</small>');
    expect(page).toContain(`Prom. ${fmt(3100)}`);
    expect(page).toContain('Prom. —');
    expect(page).toContain('Ronda 1 con ruleta; desde la 2 eliges ruleta o inversa en cada ronda.');
    // The participant chips keep the team colour; the captain's says «Capitán», a pick's says whose team.
    expect(page).toContain('>Capitán</span>');
  });

  it('names the team by its captain on the board, the turn screen, the flashes and the review', async () => {
    await setup();
    await configure({ teams: '2', mmrCap: '24000', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
    await t.post(`${url}/ruleta/girar`, {}, cookie); // Team of P1
    const turn = await (await t.get(`${url}/ruleta?pantalla=1`, cookie)).text();
    noLetters(turn);
    expect(turn).toContain('Team ?');
    expect(turn).toContain(`Prom. ${fmt(3100)}`);
    t.repo.updateDraftSettings(tournament.id, { mmrCap: 4000 });
    const warn = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[9]!.id) }, cookie);
    expect(await flashText(t, warn, cookie)).toContain('P1 pasaría el tope por');
    const forced = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[9]!.id), confirmarSobreTope: '1' }, cookie);
    expect(await flashText(t, forced, cookie)).toContain('P1 eligió a P10.');
    const board = await (await t.get(`${url}/ruleta`, cookie)).text();
    noLetters(board);
    expect(board).toContain(`Prom. ${fmt(Math.round((3100 + 4000) / 2))}`);
    for (const index of [2, 3, 4]) t.repo.addDraftPick(tournament.id, 1, players[index]!.id);
    for (const index of [5, 6, 7, 8]) t.repo.addDraftPick(tournament.id, 2, players[index]!.id);
    const review = await (await t.get(`${url}/confirmar`, cookie)).text();
    noLetters(review);
    expect(review).toContain('Prom.');
    // The letters come from the seeding of the playoff (S13): on confirm the teams only get their slot number.
    await t.post(`${url}/confirmar`, { revisado: '1' }, cookie);
    expect(t.repo.listTeams(tournament.id).map((entry) => entry.code)).toEqual(['1', '2']);
  });
});

describe('previa: the public tab follows the draft live', () => {
  it('tells the public site the tournament changed after every previa change', async () => {
    let fired = 0;
    t.events.onTournamentChanged(tournament.id, () => fired++);
    addParticipants(players.map((p) => p.id));
    await t.post(url, { teams: '2', mmrCap: '24200', 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) }, cookie);
    expect(fired).toBeGreaterThan(0);
    const before = fired;
    await t.post(`${url}/participantes/${players[9]!.id}/eliminar`, {}, cookie);
    expect(fired).toBeGreaterThan(before);
  });
});

describe('previa: the pick moment (T28, S9)', () => {
  // Two teams led by P1 (3,100) and P2 (3,200); everybody else is free.
  const setup = async (mmrCap = '24000') => {
    addParticipants(players.map((p) => p.id));
    await configure({ teams: '2', mmrCap, 'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id) });
  };
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  const screen = async (query: string) => (await t.get(`${url}/ruleta?pantalla=1${query}`, cookie)).text();
  const noMarks = (html: string) => {
    expect(html).not.toContain('data-fresh-cell');
    expect(html).not.toContain('data-fresh-strip');
    expect(html).not.toContain('data-pick-notice');
  };

  it('redirects to the full screen with the number of the pick just made', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const res = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${url}/ruleta?pantalla=1&nuevo=1`);
    // Team B is the last of round 1 and picks without spinning: its pick is number 2.
    const second = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[3]!.id) }, cookie);
    expect(second.headers.get('location')).toBe(`${url}/ruleta?pantalla=1&nuevo=2`);
  });

  it('marks the grid cell, the strip card and the notice of the latest pick', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    const html = await screen('&nuevo=1');
    expect(count(html, 'data-fresh-cell')).toBe(1);
    expect(html).toMatch(/<td class="filled"[^>]*data-fresh-cell[^>]*>\s*<div class="p"><span>P3<\/span>/);
    expect(count(html, 'data-fresh-strip')).toBe(1);
    // The strip card counts up from the team before the pick (P1 alone) to the team after it (P1 + P3).
    expect(html).toMatch(/data-strip-slot="1"[^>]*data-fresh-strip[^>]*data-from-mmr="3100"[^>]*data-from-avg="3100"/);
    expect(count(html, 'data-pick-notice')).toBe(1);
    expect(html).toContain('P3 → equipo de P1');
    expect(html).toContain('3,300 MMR');
    expect(html).not.toContain('sobre el tope por');
  });

  it('notes «sobre el tope» when the marked pick passed the cap', async () => {
    await setup('5000');
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const forced = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id), confirmarSobreTope: '1' }, cookie);
    expect(forced.headers.get('location')).toBe(`${url}/ruleta?pantalla=1&nuevo=1`);
    const html = await screen('&nuevo=1');
    expect(count(html, 'data-fresh-cell')).toBe(1);
    expect(html).toContain('P3 → equipo de P1');
    expect(html).toContain('sobre el tope por 1,400');
  });

  it('marks nothing for a stale, unknown or malformed pick number', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[3]!.id) }, cookie);
    noMarks(await screen('&nuevo=1')); // stale: pick 2 came after it
    noMarks(await screen('&nuevo=99'));
    noMarks(await screen('&nuevo=abc'));
    noMarks(await screen(''));
    // The board without the full screen never plays it either.
    noMarks(await (await t.get(`${url}/ruleta?nuevo=2`, cookie)).text());
    expect(count(await screen('&nuevo=2'), 'data-fresh-cell')).toBe(1);
  });

  it('marks nothing after the latest pick was undone', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    noMarks(await screen('&nuevo=1'));
  });

  it('marks the roster slot in the direct assignment of the only team with room', async () => {
    await setup();
    for (const index of [2, 3, 4, 5]) t.repo.addDraftPick(tournament.id, 1, players[index]!.id); // Team A complete
    await t.post(`${url}/ruleta/girar`, {}, cookie); // direct: Team B
    const res = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[6]!.id) }, cookie);
    expect(res.headers.get('location')).toBe(`${url}/ruleta?pantalla=1&nuevo=5`);
    const html = await screen('&nuevo=5');
    expect(count(html, 'data-fresh-cell')).toBe(1);
    expect(html).toMatch(/<li[^>]*data-fresh-cell[^>]*>\s*<b>P7<\/b>/);
    expect(html).toContain('P7 → equipo de P2');
  });
});

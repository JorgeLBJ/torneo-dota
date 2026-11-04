import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer, Tournament } from '../src/db/repository.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';

let t: TestApp;
let cookie: string;
let tournament: Tournament;
let url: string;
let players: PoolPlayer[] = [];

beforeEach(async () => {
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
afterEach(() => t.db.close());

const addParticipants = (ids: number[]) => {
  for (const id of ids) t.repo.addDraftParticipant(tournament.id, id);
};

const configure = (form: Record<string, string>) => t.post(url, form, cookie);

describe('previa: setup', () => {
  it('starts with settings and no teams', () => {
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({
      teams: 6,
      mmrCap: 24000,
      wheelMode: 'repeat',
      status: 'open',
      pendingSlot: null,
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

  it('saves teams, cap, wheel mode and captains', async () => {
    addParticipants(players.map((p) => p.id));
    const res = await configure({
      teams: '2',
      mmrCap: '25000',
      wheelMode: 'serpentine',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
    expect(await flashText(t, res, cookie)).toContain('Previa guardada');
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ teams: 2, mmrCap: 25000, wheelMode: 'serpentine' });
    const page = await (await t.get(url, cookie)).text();
    expect(page).toContain('data-combobox');
    expect(t.repo.getDraftState(tournament.id)?.captains).toEqual([
      { slot: 1, playerId: players[0]!.id },
      { slot: 2, playerId: players[1]!.id },
    ]);
  });

  it('validates settings and captains with Spanish messages', async () => {
    addParticipants(players.map((p) => p.id));
    const badTeams = await configure({ teams: '1', mmrCap: '24000', wheelMode: 'repeat' });
    expect(await flashText(t, badTeams, cookie)).toContain('entre 2 y 16 equipos');
    const badCaptain = await configure({ teams: '2', mmrCap: '24000', wheelMode: 'repeat', 'captain:1': '999' });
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
      wheelMode: 'serpentine',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
  };

  it('spins deterministically in serpentine and saves the pending team', async () => {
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
    expect(dialog).toContain("data-combobox");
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

  it('assigns a free player and clears the turn', async () => {
    await setup();
    await t.post(`${url}/ruleta/girar`, {}, cookie);
    const res = await t.post(`${url}/ruleta/asignar`, { playerId: String(players[2]!.id) }, cookie);
    expect(await flashText(t, res, cookie)).toContain('se asignó a Team A');
    const state = t.repo.getDraftState(tournament.id)!;
    expect(state.picks).toEqual([{ slot: 1, playerId: players[2]!.id, round: 1, pickNumber: 1 }]);
    expect(state.settings.pendingSlot).toBeNull();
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
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id, 1);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id, 1);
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
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id, 1);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id, 1);
    await t.post(`${url}/confirmar`, {}, cookie);
    const match = t.repo.listMatches(tournament.id, 'group')[0]!;
    t.repo.recordResult(match.id, { winnerId: match.team1Id!, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
    const res = await t.post(`${url}/reabrir`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Ya hay resultados');
    expect(t.repo.getDraftSettings(tournament.id)?.status).toBe('confirmed');
  });

  it('starts a new round instead of claiming the teams are complete', async () => {
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '2',
      mmrCap: '24000',
      wheelMode: 'round',
      'captain:1': String(players[0]!.id),
      'captain:2': String(players[1]!.id),
    });
    // Picks seeded outside the route (a repaired database): both teams already picked in round 1.
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id, 1);
    t.repo.addDraftPick(tournament.id, 2, players[3]!.id, 1);
    const res = await t.post(`${url}/ruleta/girar`, {}, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('?turno=1');
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ round: 2, pendingSlot: expect.any(Number) });
  });

  it('confirms into teams and the round-robin fixture', async () => {
    await setup();
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 1, players[index + 2]!.id, 1);
    for (let index = 0; index < 4; index += 1) t.repo.addDraftPick(tournament.id, 2, players[index + 6]!.id, 1);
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
  const setup = async (wheelMode = 'serpentine') => {
    addParticipants(players.map((p) => p.id));
    await configure({
      teams: '2',
      mmrCap: '24000',
      wheelMode,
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
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id, 1);
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 2 });
    const extra = t.repo.createPoolPlayer({ name: 'Extra', region: 'PE', mmr: 4000, accountId: null, status: 'confirmado', notes: null, roles: [2] });
    t.repo.updateDraftSettings(tournament.id, { status: 'confirmed' });
    const before = snapshot();
    const attempts: [string, Record<string, string>][] = [
      [url, { teams: '3', mmrCap: '20000', wheelMode: 'repeat', 'captain:1': String(players[3]!.id) }],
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
    await configure({ teams: '3', mmrCap: '24000', wheelMode: 'repeat', 'captain:2': String(players[1]!.id) });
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
      round: 1,
      team: { slot: 1, name: 'Team A', captain: players[0]!.name, mmr: players[0]!.mmr },
    });
  });

  it('keeps pick numbers unique after removing a picked participant, so undo removes one pick', async () => {
    await setup();
    await spinAndPick(players[2]!.id); // A
    await spinAndPick(players[3]!.id); // B
    await spinAndPick(players[4]!.id); // B
    await t.post(`${url}/participantes/${players[3]!.id}/eliminar`, { confirmar: '1' }, cookie);
    await spinAndPick(players[5]!.id);
    const numbers = t.repo.getDraftState(tournament.id)!.picks.map((pick) => pick.pickNumber);
    expect(numbers).toHaveLength(3);
    expect(new Set(numbers).size).toBe(numbers.length);
    await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(t.repo.getDraftState(tournament.id)!.picks.map((pick) => pick.playerId)).toEqual([players[2]!.id, players[4]!.id]);
  });

  it('undo in round mode goes back to the round of the removed pick', async () => {
    await setup('round');
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id, 1);
    t.repo.addDraftPick(tournament.id, 2, players[3]!.id, 1);
    t.repo.updateDraftSettings(tournament.id, { round: 3 });
    const res = await t.post(`${url}/ruleta/deshacer`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('vuelve a la lista de libres');
    expect(t.repo.getDraftSettings(tournament.id)?.round).toBe(1);
  });

  it('refuses a picked player as captain and the same captain for two teams', async () => {
    await setup();
    t.repo.addDraftPick(tournament.id, 2, players[2]!.id, 1);
    const picked = await configure({
      teams: '2', mmrCap: '24000', wheelMode: 'serpentine',
      'captain:1': String(players[2]!.id), 'captain:2': String(players[1]!.id),
    });
    expect(await flashText(t, picked, cookie)).toContain(`${players[2]!.name} ya fue elegido por Team B: no puede ser capitán.`);
    const twice = await configure({
      teams: '2', mmrCap: '24000', wheelMode: 'serpentine',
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
      teams: '2', mmrCap: '24000', wheelMode: 'serpentine',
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
      teams: '2', mmrCap: '24000', wheelMode: 'serpentine',
      'captain:1': String(players[0]!.id), 'captain:2': String(players[1]!.id),
    });
    expect(t.repo.getDraftSettings(tournament.id)?.pendingSlot).toBe(1); // nothing changed for Team A
    await configure({
      teams: '2', mmrCap: '24000', wheelMode: 'serpentine',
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
    await configure({ teams: '3', mmrCap: '24000', wheelMode: 'repeat' });
    t.repo.updateDraftSettings(tournament.id, { pendingSlot: 3 });
    await configure({ teams: '2', mmrCap: '24000', wheelMode: 'repeat' });
    expect(t.repo.getDraftSettings(tournament.id)).toMatchObject({ teams: 2, pendingSlot: null });
  });

  it('refuses to invalidate when there is no pending turn', async () => {
    await setup();
    const res = await t.post(`${url}/ruleta/invalidar`, { confirmar: 'INVALIDAR' }, cookie);
    expect(await flashText(t, res, cookie)).toContain('No hay un giro pendiente.');
  });
});

describe('previa: the public page', () => {
  const setup = async () => {
    addParticipants(players.map((p) => p.id));
    t.repo.setDraftCaptain(tournament.id, 1, players[0]!.id);
    t.repo.addDraftPick(tournament.id, 1, players[2]!.id, 1);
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

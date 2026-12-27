// The dynamic double elimination end to end (odd/tasks/previa-draft.md S13, S14, T27): migration 026, the bracket
// service for any size, the seeding of previas of 2–16 teams, the admin Llaves, the public bracket and the share,
// detail and capture labels of a bracket that is not the six-team one.
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GsiCaptureLink, PoolPlayer, Tournament } from '../src/db/repository.js';
import { MIGRATIONS_DIR, openDatabase } from '../src/db/open.js';
import { buildDeSlots, type DeSlotKey } from '../src/domain/double-elimination.js';
import { linkLabel } from '../src/admin/views/captures.js';
import { buildPublicModel } from '../src/public/model.js';
import { buildShare } from '../src/public/share.js';
import { assignPositions, ensureBracketMatches, recordBracketResult } from '../src/services/double-elimination.js';
import { loadState } from '../src/services/state.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';
import { LATEST_SCHEMA } from './helpers/schema.js';
import { newPlayer } from './helpers/players.js';

const NOW = new Date('2026-11-07T16:00:00Z');
const raw = (winner: number) => ({ winner: String(winner), t1Kills: '20', t1Deaths: '10', t2Kills: '10', t2Deaths: '20' });

// ---------------------------------------------------------------- migration 026
describe('migration 026: bracket size and letters A–P', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps every existing tournament at six teams and every seed, and accepts letters up to P', () => {
    const migrations = mkdtempSync(join(tmpdir(), 'mig025-'));
    const data = mkdtempSync(join(tmpdir(), 'db025-'));
    dirs.push(migrations, data);
    for (const f of readdirSync(MIGRATIONS_DIR)) if (/^0(0\d|1\d|2[0-5])_/.test(f)) copyFileSync(join(MIGRATIONS_DIR, f), join(migrations, f));
    const file = join(data, 'x.db');
    let db = openDatabase(file, migrations);
    expect(db.pragma('user_version', { simple: true })).toBe(25);
    db.exec(`
      INSERT INTO tournaments (name, slug, format) VALUES ('Relámpago', 'relampago', 'double_elimination'), ('Previa', 'previa', 'draft_league');
      INSERT INTO draft_seeds (tournament_id, letter, slot, created_at) VALUES (2, 'A', 3, '2026-11-01T00:00:00Z'), (2, 'F', 1, '2026-11-01T00:01:00Z');
    `);
    db.close();
    db = openDatabase(file);
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA);
    expect(db.prepare('SELECT id, bracket_teams FROM tournaments ORDER BY id').all()).toEqual([
      { id: 1, bracket_teams: 6 },
      { id: 2, bracket_teams: 6 },
    ]);
    expect(db.prepare('SELECT tournament_id, letter, slot, created_at FROM draft_seeds ORDER BY letter').all()).toEqual([
      { tournament_id: 2, letter: 'A', slot: 3, created_at: '2026-11-01T00:00:00Z' },
      { tournament_id: 2, letter: 'F', slot: 1, created_at: '2026-11-01T00:01:00Z' },
    ]);
    db.prepare("INSERT INTO draft_seeds (tournament_id, letter, slot, created_at) VALUES (2, 'P', 16, 'x')").run();
    expect(() => db.prepare("INSERT INTO draft_seeds (tournament_id, letter, slot, created_at) VALUES (2, 'Q', 17, 'x')").run()).toThrow(/CHECK/);
    expect(() => db.prepare("INSERT INTO draft_seeds (tournament_id, letter, slot, created_at) VALUES (2, 'B', 3, 'x')").run()).toThrow(/UNIQUE/);
    expect(() => db.prepare('UPDATE tournaments SET bracket_teams = 1 WHERE id = 1').run()).toThrow(/CHECK/);
    expect(() => db.prepare('UPDATE tournaments SET bracket_teams = 17 WHERE id = 1').run()).toThrow(/CHECK/);
    db.prepare('DELETE FROM tournaments WHERE id = 2').run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM draft_seeds').get()).toEqual({ n: 0 });
    db.close();
  });
});

// ---------------------------------------------------------------- service
describe('the bracket service for any size', () => {
  let t: TestApp;
  let tournament: Tournament;
  let ids: number[];
  const make = async (teams: number) => {
    t = await makeApp();
    tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'double_elimination' });
    expect(tournament.bracketTeams).toBe(6);
    tournament = t.repo.setBracketTeams(tournament.id, teams);
    ids = Array.from({ length: teams }, (_, i) => t.repo.createTeam(tournament.id, { code: String.fromCharCode(65 + i), name: `Team ${String.fromCharCode(65 + i)}` }).id);
  };
  afterEach(() => t.db.close());
  const bracket = () => loadState(t.repo, tournament).doubleElimination!;
  const series = (key: DeSlotKey) => bracket().series.find((s) => s.key === key)!;

  it('stores the bracket size and creates its 2N−2 series', async () => {
    await make(5);
    expect(tournament.bracketTeams).toBe(5);
    expect(t.repo.getTournamentById(tournament.id)!.bracketTeams).toBe(5);
    expect(() => t.repo.setBracketTeams(tournament.id, 17)).toThrow();
    const matches = ensureBracketMatches(t.repo, tournament);
    expect(matches.map((m) => `${m.phase}:${m.matchNumber}`).sort()).toEqual(
      ['final:1', ...Array.from({ length: 7 }, (_, i) => `semifinal:${i + 1}`)].sort(),
    );
    expect(bracket().teams).toBe(5);
  });

  it('places the N teams on A…(N-th) and refuses another count with the letters of the bracket', async () => {
    await make(5);
    expect(assignPositions(t.repo, tournament, ids.slice(0, 4))).toEqual({ ok: false, error: 'Elige los cinco equipos de las posiciones A a E.' });
    expect(assignPositions(t.repo, tournament, [ids[0]!, ids[0]!, ids[1]!, ids[2]!, ids[3]!])).toEqual({
      ok: false,
      error: 'Los cinco equipos de las posiciones deben ser distintos.',
    });
    expect(assignPositions(t.repo, tournament, ids)).toEqual({ ok: true, value: true });
    expect(bracket().positions).toEqual({ A: ids[0], B: ids[1], C: ids[2], D: ids[3], E: ids[4] });
    expect(series('U2')).toMatchObject({ team1Id: null, team2Id: ids[2] });
    expect(series('U3')).toMatchObject({ team1Id: ids[3], team2Id: ids[4] });
  });

  it('N = 5: results move winners up and losers down until the grand final crowns a champion', async () => {
    await make(5);
    assignPositions(t.repo, tournament, ids);
    const [A, B, C, D, E] = ids as [number, number, number, number, number];
    const win = (key: DeSlotKey, winner: number, gameNumber = 1) =>
      expect(recordBracketResult(t.repo, tournament, key, raw(winner), { gameNumber }).ok).toBe(true);
    win('U1', A); // A beats B; B drops to I1
    win('U2', C); // C beats A; A drops to I2
    win('U3', D); // D beats E; E drops to I1
    expect(series('L1')).toMatchObject({ team1Id: B, team2Id: E });
    win('U4', C); // upper final: D drops to I3
    win('L1', B);
    expect(series('L2')).toMatchObject({ team1Id: B, team2Id: A });
    win('L2', A);
    expect(series('L3')).toMatchObject({ team1Id: A, team2Id: D });
    win('L3', A);
    expect(series('GF')).toMatchObject({ team1Id: C, team2Id: A });
    // The grand final is best of 3 by default.
    win('GF', A);
    win('GF', A, 2);
    expect(bracket()).toMatchObject({ championId: A, complete: true });
    // A changed result clears everything that depended on it.
    win('U1', B);
    expect(series('U2')).toMatchObject({ team1Id: B, team2Id: C, winnerId: null });
    expect(bracket().championId).toBeNull();
  });

  it('N = 2: the two teams play the final directly', async () => {
    await make(2);
    expect(assignPositions(t.repo, tournament, ids)).toEqual({ ok: true, value: true });
    expect(series('GF')).toMatchObject({ team1Id: ids[0], team2Id: ids[1] });
    expect(bracket().series).toHaveLength(1);
    expect(recordBracketResult(t.repo, tournament, 'GF', raw(ids[1]!)).ok).toBe(true);
    expect(recordBracketResult(t.repo, tournament, 'GF', raw(ids[1]!), { gameNumber: 2 }).ok).toBe(true);
    expect(bracket().championId).toBe(ids[1]);
  });
});

// ---------------------------------------------------------------- seeding (S13 with S14)
describe('seeding a previa of any size into its bracket', () => {
  let t: TestApp;
  let cookie: string;
  let tournament: Tournament;
  let url: string;
  let seedUrl: string;
  let players: PoolPlayer[] = [];

  beforeEach(async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    t = await makeApp();
    cookie = await t.login();
    tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
    url = `/admin/t/${tournament.id}/previa`;
    seedUrl = `${url}/siembra`;
    players = Array.from({ length: 80 }, (_, index) =>
      newPlayer(t.repo, { name: `P${index + 1}`, region: 'PE', mmr: 3000 + index * 10, accountId: null, status: 'confirmado', notes: null, roles: [2] }),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    t.db.close();
  });

  const confirmPrevia = async (teams: number) => {
    t.repo.updateDraftSettings(tournament.id, { teams });
    for (const player of players.slice(0, teams * 5)) t.repo.addDraftParticipant(tournament.id, player.id);
    for (let slot = 1; slot <= teams; slot += 1) t.repo.setDraftCaptain(tournament.id, slot, players[slot - 1]!.id);
    let next = teams;
    for (let slot = 1; slot <= teams; slot += 1) for (let pick = 0; pick < 4; pick += 1) t.repo.addDraftPick(tournament.id, slot, players[next++]!.id);
    return t.post(`${url}/confirmar`, {}, cookie);
  };
  const page = async () => (await t.get(seedUrl, cookie)).text();
  const seedAll = async (teams: number) => {
    for (let i = 0; i < teams - 1; i += 1) await t.post(`${seedUrl}/girar`, {}, cookie);
  };

  it('N = 5: the screen draws the five-team bracket with three byes and no refusal', async () => {
    await confirmPrevia(5);
    const html = await page();
    expect(html).toContain('Doble eliminación · 5 equipos');
    expect(html).toContain('0 de 5');
    expect(html).toContain('8 series');
    expect(html).not.toContain('esta previa tiene');
    expect(html.match(/Pasa directo a la ronda 2/g)!.length).toBeGreaterThanOrEqual(3);
    for (const letter of ['A', 'B', 'C', 'D', 'E']) expect(html).toContain(`data-seed-letter="${letter}"`);
    expect(html).not.toContain('data-seed-letter="F"');
    expect(html).toContain('Elegir equipo para D · S3 · bye: pasa directo a la ronda 2 contra E');
    expect(html).toContain('Girar la siguiente letra (A)');
  });

  it('N = 5: confirming stores the size, names Team A…E and creates the eight series', async () => {
    await confirmPrevia(5);
    await seedAll(5);
    expect(t.repo.listDraftSeeds(tournament.id)).toHaveLength(5);
    const html = await page();
    expect(html).toContain('Llave sembrada');
    expect(html).toContain('Se generan <b>8 series</b> (4 superiores, 3 inferiores y la gran final)');
    const res = await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(res.headers.get('location')).toBe(`/admin/t/${tournament.id}/playoffs`);
    expect(await flashText(t, res, cookie)).toContain('Team A … Team E');
    const after = t.repo.getTournamentById(tournament.id)!;
    expect(after).toMatchObject({ format: 'double_elimination', bracketTeams: 5 });
    expect(t.repo.listTeams(tournament.id).map((team) => team.name).sort()).toEqual(['Team A', 'Team B', 'Team C', 'Team D', 'Team E']);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(8);
    const bracket = loadState(t.repo, after).doubleElimination!;
    expect(Object.values(bracket.positions).every((id) => id !== null)).toBe(true);
  });

  it('N = 7: seeds A–G into the twelve-series bracket', async () => {
    await confirmPrevia(7);
    const html = await page();
    expect(html).toContain('Doble eliminación · 7 equipos');
    expect(html).toContain('data-seed-letter="G"');
    await seedAll(7);
    const res = await t.post(`${seedUrl}/confirmar`, {}, cookie);
    expect(await flashText(t, res, cookie)).toContain('Team A … Team G');
    expect(t.repo.getTournamentById(tournament.id)!.bracketTeams).toBe(7);
    expect(t.repo.listMatches(tournament.id)).toHaveLength(12);
  });

  it.each([2, 3, 5, 7, 9, 12, 16])('N = %i: no two series boxes of the seeding drawing overlap', async (teams) => {
    await confirmPrevia(teams);
    const html = await page();
    const boxes = [...html.matchAll(/class="bm[^"]*" role="group" aria-label="([^"]+)" style="left:([\d.]+)px;top:([\d.]+)px;width:(\d+)px;height:(\d+)px"/g)].map(
      (m) => ({ name: m[1]!, x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) }),
    );
    expect(boxes).toHaveLength(teams === 2 ? 1 : 2 * teams - 2);
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart, `${a.name} overlaps ${b.name}`).toBe(true);
      }
    }
  });

  it('N = 2: two teams seed straight into the final', async () => {
    await confirmPrevia(2);
    expect(await page()).toContain('Doble eliminación · 2 equipos');
    await seedAll(2);
    await t.post(`${seedUrl}/confirmar`, {}, cookie);
    const after = t.repo.getTournamentById(tournament.id)!;
    expect(after.bracketTeams).toBe(2);
    const matches = t.repo.listMatches(tournament.id);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ phase: 'final', matchNumber: 1 });
    expect(matches[0]!.team1Id).not.toBeNull();
    expect(matches[0]!.team2Id).not.toBeNull();
  });
});

// ---------------------------------------------------------------- admin Llaves and the public bracket
describe('Llaves and the public bracket of a bracket that is not six teams', () => {
  let t: TestApp;
  let cookie: string;
  let tournament: Tournament;
  let ids: number[];
  const make = async (teams: number) => {
    t = await makeApp();
    cookie = await t.login();
    tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'double_elimination' });
    t.repo.setActiveTournament(tournament.id);
    tournament = t.repo.setBracketTeams(tournament.id, teams);
    ids = Array.from({ length: teams }, (_, i) => t.repo.createTeam(tournament.id, { code: String.fromCharCode(65 + i), name: `Team ${String.fromCharCode(65 + i)}` }).id);
  };
  afterEach(() => t.db.close());
  const model = () => buildPublicModel(loadState(t.repo, tournament), t.repo.listScheduleDays(tournament.id), { now: NOW });
  const win = (key: DeSlotKey, winner: number) => expect(recordBracketResult(t.repo, tournament, key, raw(winner)).ok).toBe(true);
  const storedOf = (key: DeSlotKey) => {
    const slot = buildDeSlots(tournament.bracketTeams).find((s) => s.key === key)!;
    return t.repo.listMatches(tournament.id).find((m) => m.phase === slot.phase && m.matchNumber === slot.matchNumber)!;
  };

  it('N = 5: the positions form has A–E, saves them and the series of the bracket take results', async () => {
    await make(5);
    const base = `/admin/t/${tournament.id}/playoffs`;
    let html = await (await t.get(base, cookie)).text();
    expect(html).toContain('Posición E');
    expect(html).not.toContain('Posición F');
    expect(html).toContain('S4 · Final superior');
    expect(html).toContain('I3 · Final inferior');
    expect(html).toContain('Asigna las cinco posiciones');
    const form = Object.fromEntries(ids.map((id, i) => [`pos_${String.fromCharCode(97 + i)}`, String(id)]));
    const saved = await t.post(`${base}/posiciones`, { ...form, action: 'save' }, cookie);
    expect(await flashText(t, saved, cookie)).toContain('Posiciones guardadas.');
    win('U1', ids[0]!);
    win('U2', ids[2]!);
    win('U3', ids[3]!);
    win('U4', ids[2]!);
    win('L1', ids[1]!);
    win('L2', ids[1]!);
    // I3 exists in a five-team bracket; I4 does not.
    const ok = await t.post(`${base}/llave/L3`, { winner: String(ids[1]), t1_kills: '20', t1_deaths: '10', t2_kills: '10', t2_deaths: '20' }, cookie);
    expect(await flashText(t, ok, cookie)).toContain('Resultado guardado.');
    expect((await t.post(`${base}/llave/L4`, { winner: String(ids[1]) }, cookie)).status).toBe(404);
    html = await (await t.get(base, cookie)).text();
    expect(html).toContain('GF · Gran final');
  });

  it('N = 8: the public bracket has one column per round and names every series', async () => {
    await make(8);
    assignPositions(t.repo, tournament, ids);
    const de = model().doubleElimination!;
    expect(de.upper.map((col) => col.map((m) => m.key))).toEqual([['U1', 'U2', 'U3', 'U4'], ['U5', 'U6'], ['U7']]);
    expect(de.lower.map((col) => col.map((m) => m.key))).toEqual([['L1', 'L2'], ['L3', 'L4'], ['L5'], ['L6']]);
    expect(de.upperTitles).toEqual(['Ronda 1', 'Ronda 2', 'Final superior']);
    expect(de.lowerTitles).toEqual(['Ronda 1', 'Ronda 2', 'Ronda 3', 'Final inferior']);
    expect(de.total).toBe(14);
    expect(de.note).not.toContain('A–F');
    const html = await (await t.get('/')).text();
    expect(html).toContain('data-series="L6"');
    expect(html).toContain('--cols:4');
    expect(html).toContain('Ronda 3');
  });

  it('N = 6 keeps the public titles of today', async () => {
    await make(6);
    assignPositions(t.repo, tournament, ids);
    const de = model().doubleElimination!;
    expect(de.upperTitles).toEqual(['Ronda 1', 'Ronda 2', 'Final superior']);
    expect(de.lowerTitles).toEqual(['Ronda 1', 'Ronda 2', 'Final inferior']);
    expect(de.note).toBe('0 de 10 series jugadas');
  });

  it('N = 2: the public page shows only the final', async () => {
    await make(2);
    assignPositions(t.repo, tournament, ids);
    const de = model().doubleElimination!;
    expect(de.upper).toEqual([]);
    expect(de.lower).toEqual([]);
    expect(de.grandFinal.slots.map((s) => s.team?.name)).toEqual(['Team A', 'Team B']);
    const html = await (await t.get('/')).text();
    expect(html).toContain('data-series="GF"');
    expect(html).not.toContain('Llave superior');
  });

  it('N = 8: the share text, the match detail and the capture label name the series of this bracket', async () => {
    await make(8);
    assignPositions(t.repo, tournament, ids);
    win('U1', ids[0]!);
    win('U2', ids[2]!);
    win('U3', ids[4]!);
    win('U4', ids[6]!);
    // In a six-team bracket semifinal 5 would be «Final superior»; here it is upper round 2.
    expect(buildShare(model()).description).toContain('Siguiente: Superior · Ronda 2 · S5: Team A vs Team C');
    win('U5', ids[0]!);
    expect(buildShare(model()).description).toContain('Siguiente: Superior · Ronda 2 · S6: Team E vs Team G');
    win('U6', ids[4]!);
    // U7 does not exist in the six-team bracket: the share text must not throw.
    expect(buildShare(model()).description).toContain('Siguiente: Final superior · S7: Team A vs Team E');
    t.repo.updateMatchTeams(storedOf('U7').id, ids[0]!, ids[4]!);
    t.repo.saveGame(storedOf('U7').id, {
      gameNumber: 1,
      winnerId: ids[0]!,
      team1Kills: 20,
      team1Deaths: 10,
      team2Kills: 10,
      team2Deaths: 20,
      radiantTeamId: ids[0]!,
      dotaMatchId: 8000000001,
      dotaSnapshot: null,
    });
    const res = await t.get(`/partido/${storedOf('U7').id}/detalle`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { title: string }).title).toBe('Final superior · S7');
    const link: GsiCaptureLink = {
      tournamentId: tournament.id,
      tournamentName: tournament.name,
      matchId: storedOf('U7').id,
      phase: 'semifinal',
      round: 3,
      matchNumber: 7,
      team1Name: 'Team A',
      team2Name: 'Team E',
      gameNumber: 1,
      bracketTeams: 8,
    };
    expect(linkLabel(link, 'double_elimination')).toBe('Final superior · Team A vs Team E · Juego 1');
    expect(linkLabel({ ...link, matchNumber: 5, bracketTeams: 6 }, 'double_elimination')).toBe('Final superior · Team A vs Team E · Juego 1');
    expect(linkLabel({ ...link, matchNumber: 40 }, 'double_elimination')).toBe('Semifinal 40 · Team A vs Team E · Juego 1');
  });
});

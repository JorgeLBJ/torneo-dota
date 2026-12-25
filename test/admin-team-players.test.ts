import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer, Team, Tournament } from '../src/db/repository.js';
import { flashText, makeApp, type TestApp } from './helpers/app.js';
import { addToRegistry, openTournament } from './helpers/registrations.js';

let t: TestApp;
let cookie: string;
let tournament: Tournament;
let url: string;
let a: Team;
let b: Team;
beforeEach(async () => {
  t = await makeApp();
  cookie = await t.login();
  tournament = openTournament(t.repo);
  url = `/admin/t/${tournament.id}/equipos`;
  a = t.repo.createTeam(tournament.id, { code: 'A', name: 'Alpha' });
  b = t.repo.createTeam(tournament.id, { code: 'B', name: 'Bravo' });
});
afterEach(() => t.db.close());

function register(player: PoolPlayer, state: 'revision' | 'confirmado' = 'confirmado', tournamentId = tournament.id) {
  t.repo.createRegistration({ tournamentId, playerId: player.id, source: 'manual', method: 'exonerado', currency: 'PEN', amount: 0, fee: 0, state });
}
function confirmed(name: string, over: Partial<PoolPlayer> = {}): PoolPlayer {
  const player = addToRegistry(t.repo, name, over);
  register(player);
  return player;
}

const page = async (path = url) => (await t.get(path, cookie)).text();
const versionOf = (html: string) => /name="version" value="([^"]*)"/.exec(html)![1]!;
/** The slice of the page between a marker and the next one. */
const between = (html: string, from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
const bench = (html: string) => between(html, 'id="bench"', 'class="team-grid"');
const card = (html: string, team: Team) => between(html, `id="card-${team.id}"`, '</article>');

/** The board as the form sends it: who goes where (null: the bench) and each team's captain. */
async function save(moves: [PoolPlayer, Team | null][], captains: [Team, PoolPlayer][] = [], version?: string) {
  const form: Record<string, string> = { version: version ?? versionOf(await page()) };
  for (const [player, team] of moves) form[`team:${player.id}`] = team ? String(team.id) : '';
  for (const [team, player] of captains) form[`captain:${team.id}`] = String(player.id);
  return t.post(`${url}/jugadores`, form, cookie);
}
const members = () => t.repo.listTeamPlayers(tournament.id).map((m) => [m.name, m.teamId, m.captain]);

describe('bench and team cards', () => {
  it('puts the confirmed players without a team on the bench, and only those', async () => {
    const ana = confirmed('Ana', { mmr: 5000 });
    const beto = confirmed('Beto');
    register(addToRegistry(t.repo, 'Pendiente'), 'revision');
    addToRegistry(t.repo, 'Suelto');
    t.repo.setTeamPlayers(a.id, tournament.id, [beto.id], null);
    const html = await page();
    expect(html).toContain('Los 2 inscritos confirmados de Relámpago Enero se cargan solos.');
    expect(html).toContain(`href="/admin/t/${tournament.id}/inscritos"`);
    expect(bench(html)).toContain('Ana');
    expect(bench(html)).toContain('5,000');
    expect(bench(html)).toContain(`name="team:${ana.id}"`);
    for (const name of ['Beto', 'Pendiente', 'Suelto']) expect(bench(html)).not.toContain(name);
    expect(card(html, a)).toContain('Beto');
  });

  it('shows the average MMR, what is missing, the captain and the declared mark', async () => {
    const ana = confirmed('Ana', { mmr: 5000 });
    const beto = confirmed('Beto', { mmr: 3000, mmrDeclared: true });
    const rest = ['C1', 'C2', 'C3', 'C4', 'C5'].map((name) => confirmed(name));
    t.repo.setTeamPlayers(a.id, tournament.id, [ana.id, beto.id], null);
    t.repo.setTeamPlayers(b.id, tournament.id, rest.map((p) => p.id), rest[0]!.id);
    const html = await page();
    expect(card(html, a)).toContain('MMR promedio <b>4,000</b>');
    expect(card(html, a)).toContain('Faltan 3');
    expect(card(html, a)).toContain('Falta marcar capitán');
    expect(card(html, a)).toContain('Indicado al crear la cuenta');
    expect(card(html, b)).toContain('Completo');
    expect(card(html, b)).toContain('Capitán: <b>C1</b>');
  });

  it('asks to corroborate a bench player who declared the MMR', async () => {
    const ana = confirmed('Ana', { mmrDeclared: true });
    const html = await page();
    expect(bench(html)).toContain('Indicado al crear la cuenta');
    expect(bench(html)).toContain(`href="/admin/jugadores/${ana.id}"`);
  });

  it('says when nobody is confirmed yet, and when everybody has a team', async () => {
    let html = await page();
    expect(html).toContain('Todavía no hay inscritos confirmados.');
    expect(card(html, a)).toContain('Sin jugadores todavía');
    const ana = confirmed('Ana');
    t.repo.setTeamPlayers(a.id, tournament.id, [ana.id], null);
    html = await page();
    expect(html).toContain('Todos los inscritos tienen equipo. Para llenar los 10 puestos faltan 9 inscritos.');
  });
});

describe('saving the teams', () => {
  it('saves every player and captain at once, the captain text following the captain', async () => {
    const [ana, beto, caro] = [confirmed('Ana'), confirmed('Beto'), confirmed('Caro')];
    let fired = 0;
    t.events.onTournamentChanged(tournament.id, () => fired++);
    const res = await save([[ana, a], [beto, a], [caro, b]]);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(url);
    expect(await flashText(t, res, cookie)).toContain('Cambios guardados.');
    expect(members()).toEqual([['Ana', a.id, false], ['Beto', a.id, false], ['Caro', b.id, false]]);
    expect(fired).toBe(1);

    await save([], [[a, beto], [b, caro]]);
    expect(members()).toEqual([['Beto', a.id, true], ['Ana', a.id, false], ['Caro', b.id, true]]);
    expect(t.repo.getTeam(a.id)!.captain).toBe('Beto');
    expect(t.repo.getTeam(b.id)!.captain).toBe('Caro');
    expect(fired).toBe(2);
  });

  it('moves a player to another team or to the bench, dropping the captaincy left behind', async () => {
    const [ana, beto] = [confirmed('Ana'), confirmed('Beto')];
    await save([[ana, a], [beto, b]]);
    await save([], [[a, ana], [b, beto]]);
    // The captain radio of the old team is still in the form: it just no longer applies.
    await save([[ana, b], [beto, null]], [[a, ana], [b, beto]]);
    expect(members()).toEqual([['Ana', b.id, false]]);
    expect(t.repo.getTeam(a.id)!.captain).toBeNull();
    expect(t.repo.getTeam(b.id)!.captain).toBeNull();
  });

  it('keeps a captain written by hand while no player is marked', async () => {
    t.repo.updateTeam(a.id, { captain: 'Kelvin' });
    await save([[confirmed('Ana'), a]]);
    expect(t.repo.getTeam(a.id)!.captain).toBe('Kelvin');
  });

  it('still moves players once the fixture exists', async () => {
    const ana = confirmed('Ana');
    t.repo.insertMatches([{ tournamentId: tournament.id, phase: 'group', round: 1, matchNumber: 1, team1Id: a.id, team2Id: b.id }]);
    await save([[ana, a]]);
    await save([[ana, b]]);
    expect(members()).toEqual([['Ana', b.id, false]]);
  });

  it('refuses what breaks a rule and stores nothing', async () => {
    const six = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map((name) => confirmed(name));
    const pending = addToRegistry(t.repo, 'Pendiente');
    register(pending, 'revision');
    const other = openTournament(t.repo, { name: 'Otro', slug: 'otro' });
    const foreignTeam = t.repo.createTeam(other.id, { code: 'Z', name: 'Zeta' });
    const elsewhere = addToRegistry(t.repo, 'Ajeno');
    register(elsewhere, 'confirmado', other.id);
    const [one, two] = [six[0]!, six[1]!];
    const cases: [Parameters<typeof save>, string][] = [
      [[six.map((p) => [p, a])], 'Alpha admite hasta 5 jugadores.'],
      [[[[one, a], [pending, a]]], 'Solo entran los inscritos confirmados de este torneo.'],
      [[[[one, a], [elsewhere, a]]], 'Solo entran los inscritos confirmados de este torneo.'],
      [[[[one, foreignTeam]]], 'Ese equipo ya no existe.'],
      [[[[one, a]], [[a, two]]], 'El capitán tiene que ser un jugador del equipo.'],
      [[[[one, a]], [[foreignTeam, one]]], 'Ese equipo ya no existe.'],
    ];
    for (const [args, message] of cases) {
      const res = await save(...args);
      expect(res.status).toBe(303);
      expect(await flashText(t, res, cookie)).toContain(message);
    }
    const forged: Record<string, string>[] = [{ 'team:x': String(a.id) }, { [`team:${one.id}`]: 'x' }, { [`captain:${a.id}`]: '-1' }];
    for (const form of forged) {
      const res = await t.post(`${url}/jugadores`, { version: versionOf(await page()), ...form }, cookie);
      expect(await flashText(t, res, cookie)).toContain('Solicitud no válida.');
    }
    expect(members()).toEqual([]);
  });

  it('never lets a second admin overwrite what was saved after their page was opened', async () => {
    const ana = confirmed('Ana');
    const stale = versionOf(await page());
    await save([[ana, a]]);
    for (const version of [stale, '']) {
      const res = await save([[ana, b]], [], version);
      expect(await flashText(t, res, cookie)).toContain('Los equipos cambiaron mientras los editabas.');
    }
    expect(members()).toEqual([['Ana', a.id, false]]);
  });

  it('gives the players back to the bench when their team is deleted', async () => {
    const ana = confirmed('Ana');
    await save([[ana, a]]);
    await t.post(`${url}/${a.id}/eliminar`, {}, cookie);
    expect(members()).toEqual([]);
    expect(bench(await page())).toContain('Ana');
  });
});

describe('the captain text of a team with a marked captain', () => {
  it('is not overwritten by the team editors', async () => {
    const ana = confirmed('Ana');
    await save([[ana, a]]);
    await save([], [[a, ana]]);
    const rows = new FormData();
    rows.append('rows', JSON.stringify([{ id: a.id, code: 'A', name: 'Alfa', captain: 'Otro', hero: null, emblem: 'keep' }]));
    const res = await t.app.request(`${url}/lote`, { method: 'POST', body: rows, headers: { origin: 'http://localhost', cookie, accept: 'application/json' } });
    expect(res.status).toBe(200);
    expect(t.repo.getTeam(a.id)).toMatchObject({ name: 'Alfa', captain: 'Ana' });
    await t.post(`${url}/${a.id}/editar`, { code: 'A', name: 'Alpha', captain: 'Otro', hero: '' }, cookie);
    expect(t.repo.getTeam(a.id)).toMatchObject({ name: 'Alpha', captain: 'Ana' });
    expect(await page()).toMatch(/<input name="captain"[^>]*value="Ana"[^>]*readonly/);
  });
});

describe('a tournament with a previa', () => {
  let draft: Tournament;
  let base: string;
  beforeEach(() => {
    draft = openTournament(t.repo, { name: 'Draft', slug: 'draft', format: 'draft_league' });
    t.repo.updateDraftSettings(draft.id, { status: 'confirmed', confirmedAt: '2026-12-01T00:00:00.000Z' });
    base = `/admin/t/${draft.id}/equipos`;
  });

  it('shows its teams and their players without a bench, and takes no player changes', async () => {
    const x = t.repo.createTeam(draft.id, { code: 'X', name: 'Team ?', captain: 'Ana' });
    const y = t.repo.createTeam(draft.id, { code: 'Y', name: 'Team Y', captain: 'Beto' });
    t.repo.insertMatches([{ tournamentId: draft.id, phase: 'group', round: 1, matchNumber: 1, team1Id: x.id, team2Id: y.id }]);
    const ana = addToRegistry(t.repo, 'Ana');
    register(ana, 'confirmado', draft.id);
    t.repo.setTeamPlayers(x.id, draft.id, [ana.id], ana.id);
    const html = await page(base);
    expect(card(html, x)).toContain('Ana');
    expect(card(html, y)).toContain('Capitán: <b>Beto</b>');
    expect(html).not.toContain('id="bench"');
    expect(html).not.toContain('data-add=');
    expect(html).not.toContain(`name="team:${ana.id}"`);
    const res = await t.post(`${base}/jugadores`, { version: '', [`team:${ana.id}`]: String(y.id) }, cookie);
    expect(await flashText(t, res, cookie)).toContain('Los equipos de este torneo se arman en la previa.');
    expect(t.repo.listTeamPlayers(draft.id)[0]!.teamId).toBe(x.id);
  });
});

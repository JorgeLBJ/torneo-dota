import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PoolPlayer, Tournament } from '../src/db/repository.js';
import { makeApp, type TestApp } from './helpers/app.js';
import { newPlayer } from './helpers/players.js';

// The previa lives as a tab of the live tournament's public page (L42), no longer as its own link.

let t: TestApp;
let tournament: Tournament;
let players: PoolPlayer[] = [];

/** More free players than any list size a page could cut at: all of them must be on the page. */
const FREE = 30;
const NNBSP = '\u202f';

beforeEach(async () => {
  t = await makeApp();
  tournament = t.repo.createTournament({ name: 'Relámpago', slug: 'relampago', format: 'draft_league' });
  t.repo.setActiveTournament(tournament.id);
  players = Array.from({ length: FREE + 4 }, (_, i) =>
    newPlayer(t.repo, {
      name: i === 0 ? 'Capi Uno' : i === 1 ? 'Capi Dos' : `Jugador ${String(i + 1).padStart(2, '0')}`,
      region: 'PE',
      mmr: 3000 + (i + 1) * 100,
      accountId: null,
      status: 'confirmado',
      notes: null,
      roles: [(i % 5) + 1],
    }),
  );
  for (const player of players) t.repo.addDraftParticipant(tournament.id, player.id);
  t.repo.setDraftCaptain(tournament.id, 1, players[0]!.id); // 3 100
  t.repo.setDraftCaptain(tournament.id, 2, players[1]!.id); // 3 200
  t.repo.addDraftPick(tournament.id, 1, players[2]!.id); // 3 300
  t.repo.addDraftPick(tournament.id, 1, players[3]!.id); // 3 400
});
afterEach(() => t.db.close());

/** The markup of the previa panel alone, so the rest of the page cannot satisfy an assertion about it. */
function previaPanel(html: string): string {
  const start = html.indexOf('id="p-previa"');
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf('id="p-partidos"', start);
  return html.slice(start, end > start ? end : undefined);
}

const startPlayoffs = () => {
  t.repo.updateTournament(tournament.id, { semifinalGames: 1 });
  const a = t.repo.createTeam(tournament.id, { code: 'A', name: 'Team A' });
  const b = t.repo.createTeam(tournament.id, { code: 'B', name: 'Team B' });
  t.repo.insertMatches([{ tournamentId: tournament.id, phase: 'semifinal', round: 1, matchNumber: 1, team1Id: a.id, team2Id: b.id }]);
  const match = t.repo.listMatches(tournament.id, 'semifinal')[0]!;
  t.repo.recordResult(match.id, { winnerId: a.id, team1Kills: 10, team1Deaths: 5, team2Kills: 5, team2Deaths: 10 });
};

describe('public previa tab', () => {
  it('shows «Previa» before «Partidos» on the live draft tournament, open by default while the draft runs', async () => {
    for (const path of ['/', '/t/relampago', '/partial', '/t/relampago/partial']) {
      const html = await (await t.get(path)).text();
      const previa = html.indexOf('data-tab="previa"');
      expect(previa, path).toBeGreaterThan(-1);
      expect(previa, path).toBeLessThan(html.indexOf('data-tab="partidos"'));
      expect(html).toMatch(/aria-selected="true" data-tab="previa">\s*Previa/);
      expect(html).toContain('class="panel pv on" id="p-previa"');
    }
  });

  it('lists every free player with no pagination, and filters by role, sorts and searches inside the tab', async () => {
    const panel = previaPanel(await (await t.get('/')).text());
    expect(panel.match(/data-free-row/g)).toHaveLength(FREE);
    expect(panel).not.toMatch(/pagina|page=|rol=|ver=libres/i);
    // Captains and picked players are not free.
    for (const taken of ['Capi Uno', 'Capi Dos', 'Jugador 03', 'Jugador 04']) expect(panel).not.toContain(`data-name="${taken.toLowerCase()}`);
    // Server order is MMR, highest first; the client re-sorts and filters these same rows.
    expect(panel.indexOf('Jugador 34')).toBeLessThan(panel.indexOf('Jugador 05'));
    // Role chips say which role they are (not bare numbers that read like page links).
    expect(panel).toContain('data-pv-role="1"');
    expect(panel).toMatch(/data-pv-role="1"[^>]*>HC</);
    expect(panel).toContain('data-pv-sort="nombre"');
    expect(panel).toContain('data-pv-sort="mmr"');
    expect(panel).toContain('data-pv-search');
    expect(panel).toContain('data-pv-view="equipos"');
    expect(panel).toContain('data-pv-view="libres"');
  });

  it('titles every team card with its captain, shows «Team ?» and the average MMR', async () => {
    const panel = previaPanel(await (await t.get('/')).text());
    expect(panel).toMatch(/<h3[^>]*>Capi Uno<\/h3>/);
    expect(panel).toMatch(/<h3[^>]*>Capi Dos<\/h3>/);
    expect(panel).toContain('Team ?');
    expect(panel).not.toMatch(/Team [A-F]\b/);
    // (3 100 + 3 300 + 3 400) / 3 = 3 266.7 → 3 267; a captain alone averages its own MMR.
    expect(panel).toContain(`Promedio ${'3' + NNBSP + '267'}`);
    expect(panel).toContain(`Promedio ${'3' + NNBSP + '200'}`);
    expect(panel).toContain(`<b>9${NNBSP}800</b>`);
    // A team without captain or players yet: no average to show.
    expect(panel).toContain('Capitán por definir');
    expect(panel).toContain('Promedio —');
  });

  it('redirects the old free-players link to the tab', async () => {
    const free = await t.get('/t/relampago/libres');
    expect(free.status).toBe(302);
    expect(free.headers.get('location')).toBe('/t/relampago#previa-libres');
    const teams = await t.get('/t/relampago/libres?ver=equipos');
    expect(teams.status).toBe(302);
    expect(teams.headers.get('location')).toBe('/t/relampago#previa-equipos');
  });

  it('disappears once the playoffs start', async () => {
    startPlayoffs();
    for (const path of ['/', '/t/relampago']) {
      const html = await (await t.get(path)).text();
      expect(html).not.toContain('data-tab="previa"');
      expect(html).not.toContain('id="p-previa"');
    }
    expect((await t.get('/t/relampago/libres')).status).toBe(404);
  });

  it('is only on the live tournament and only for the Previa + Doble eliminación format', async () => {
    const liga = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    t.repo.setActiveTournament(liga.id);
    for (const path of ['/', '/t/liga', '/t/relampago']) {
      expect(await (await t.get(path)).text(), path).not.toContain('data-tab="previa"');
    }
    expect((await t.get('/t/liga/libres')).status).toBe(404);
    expect((await t.get('/t/relampago/libres')).status).toBe(404);
  });

  it('keeps the other tabs exactly as before on a non-draft tournament', async () => {
    const liga = t.repo.createTournament({ name: 'Liga', slug: 'liga' });
    t.repo.setActiveTournament(liga.id);
    const html = await (await t.get('/')).text();
    expect([...html.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1])).toEqual(['partidos', 'envivo', 'posiciones', 'playoffs', 'reglas']);
    expect(html).toMatch(/aria-selected="true" data-tab="partidos"/);
  });
});

interface PreviaCore {
  previaOrder(rows: { name: string; mmr: number; roles: number[] }[], view: { q: string; role: string; sort: string }): number[];
  canPatchRegions(oldPage: unknown, nextPage: unknown): boolean;
}
const core = (() => {
  const sandbox: Record<string, unknown> = {};
  runInNewContext(readFileSync(new URL('../public/site-core.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.SiteCore as PreviaCore;
})();

describe('free players list in the browser (site-core)', () => {
  const rows = [
    { name: 'Ñandú', mmr: 4000, roles: [1, 2] },
    { name: 'Álvaro', mmr: 5000, roles: [3] },
    { name: 'beto', mmr: 4500, roles: [2] },
  ];
  it('sorts by MMR (highest first) or by name, accent-insensitively, never dropping a row', () => {
    expect(core.previaOrder(rows, { q: '', role: '', sort: 'mmr' })).toEqual([1, 2, 0]);
    expect(core.previaOrder(rows, { q: '', role: '', sort: 'nombre' })).toEqual([1, 2, 0]);
  });
  it('filters by role and by name without accents', () => {
    expect(core.previaOrder(rows, { q: '', role: '2', sort: 'mmr' })).toEqual([2, 0]);
    expect(core.previaOrder(rows, { q: 'alva', role: '', sort: 'mmr' })).toEqual([1]);
    expect(core.previaOrder(rows, { q: 'nandu', role: '1', sort: 'nombre' })).toEqual([0]);
  });
  it('patches a page with the previa panel only when both sides have it', () => {
    const base = ['partidos', 'envivo', 'posiciones', 'playoffs', 'reglas'];
    const page = (panels: string[]) => ({ main: true, hero: true, tabsBar: true, serverNow: true, panels });
    expect(core.canPatchRegions(page(['previa', ...base]), page(['previa', ...base]))).toBe(true);
    expect(core.canPatchRegions(page(['previa', ...base]), page(base))).toBe(false);
    expect(core.canPatchRegions(page(base), page(['previa', ...base]))).toBe(false);
  });
});

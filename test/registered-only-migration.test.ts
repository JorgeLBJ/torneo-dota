import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/open.js';
import { makeApp } from './helpers/app.js';
import { migrationsUpTo } from './helpers/schema.js';

// Migration 031 on a database of release 030: players 1 to 8 were loaded by hand, 11 to 14 have an account.
let file: string;
let db: Database.Database;
const AT = '2026-12-01T00:00:00.000Z';
const all = (sql: string) => db.prepare(sql).all();
const list = (sql: string) => db.prepare(sql).pluck().all();

/** A previa of two teams: two captains and two picks, in this order. */
const previa = (tournament: number, status: 'open' | 'confirmed', [c1, c2, p1, p2]: number[]) => `
  INSERT INTO draft_settings (tournament_id, teams, mmr_cap, status, pending_slot, confirmed_at)
    VALUES (${tournament}, 2, 24200, '${status}', ${status === 'open' ? 1 : 'NULL'}, ${status === 'open' ? 'NULL' : `'${AT}'`});
  INSERT INTO draft_participants VALUES (${tournament}, ${c1}), (${tournament}, ${c2}), (${tournament}, ${p1}), (${tournament}, ${p2});
  INSERT INTO draft_captains VALUES (${tournament}, 1, ${c1}), (${tournament}, 2, ${c2});
  INSERT INTO draft_picks (tournament_id, slot, player_id, pick_number, created_at) VALUES (${tournament}, 1, ${p1}, 1, '${AT}'), (${tournament}, 2, ${p2}, 2, '${AT}');
  INSERT INTO draft_round_kinds VALUES (${tournament}, 2, 'reverse', '${AT}');
  INSERT INTO draft_round_skips (tournament_id, round, slot, created_at) VALUES (${tournament}, 1, 2, '${AT}');`;

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'release-030-')), 'x.db');
  db = openDatabase(file, migrationsUpTo(30));
  const player = (id: number, name: string) => `INSERT INTO pool_players (id, name, region, mmr, status, created_at, updated_at) VALUES (${id}, '${name}', 'PE', 4000, 'confirmado', '${AT}', '${AT}');`;
  db.exec(`
    ${[1, 2, 3, 4, 5, 6, 7, 8].map((id) => player(id, `Viejo ${id}`)).join('\n')}
    ${[11, 12, 13, 14].map((id) => `${player(id, `Nuevo ${id}`)} INSERT INTO player_accounts (player_id, email, password_hash, created_at) VALUES (${id}, 'n${id}@correo.example', 'x', '${AT}');`).join('\n')}
    INSERT INTO pool_roles VALUES (1, 2), (11, 3);
    INSERT INTO player_invites VALUES (1, 'token', 'admin', '${AT}', '${AT}');
    INSERT INTO email_codes (id, purpose, email, player_id, code_hash, sent_at, expires_at) VALUES
      ('a', 'activate', 'otro@correo.example', 11, 'x', '${AT}', '${AT}'), ('b', 'signup', 'alguien@correo.example', NULL, 'x', '${AT}', '${AT}');

    INSERT INTO tournaments (id, name, slug, format, created_at) VALUES
      (1, 'A medias', 'a-medias', 'draft_league', '${AT}'), (2, 'Sin sembrar', 'sin-sembrar', 'draft_league', '${AT}'),
      (3, 'Jugado', 'jugado', 'double_elimination', '${AT}'), (4, 'Liga antigua', 'liga-antigua', 'draft_league', '${AT}'),
      (5, 'Con cuentas', 'con-cuentas', 'draft_league', '${AT}'), (6, 'Mezclado', 'mezclado', 'draft_league', '${AT}'),
      (7, 'Mezclado jugado', 'mezclado-jugado', 'double_elimination', '${AT}'), (8, 'Mezclado sin sembrar', 'mezclado-sin-sembrar', 'draft_league', '${AT}');
    ${previa(1, 'open', [1, 2, 3, 4])}
    ${previa(2, 'confirmed', [1, 2, 3, 4])}
    ${previa(3, 'confirmed', [1, 2, 3, 4])}
    ${previa(4, 'confirmed', [5, 6, 7, 8])}
    ${previa(5, 'open', [11, 12, 13, 14])}
    ${previa(6, 'open', [11, 1, 12, 2])}
    ${previa(7, 'confirmed', [11, 1, 12, 2])}
    ${previa(8, 'confirmed', [11, 1, 12, 2])}
    -- Somebody with an account who was left out of the teams of a played tournament.
    INSERT INTO draft_participants VALUES (3, 14);
    -- The second one had started to draw its letters.
    INSERT INTO draft_seeds VALUES (2, 'A', 2, '${AT}'), (3, 'A', 1, '${AT}'), (3, 'B', 2, '${AT}'), (7, 'A', 1, '${AT}'), (7, 'B', 2, '${AT}');
    INSERT INTO teams (id, tournament_id, code, name, captain) VALUES
      (1, 2, '1', 'Team ?', 'Viejo 1'), (2, 2, '2', 'Team ?', 'Viejo 2'), (3, 3, 'A', 'Team A', 'Viejo 1'), (4, 3, 'B', 'Team B', 'Viejo 2'),
      (5, 4, 'A', 'Rojo', 'Viejo 5'), (6, 4, 'B', 'Azul', 'Viejo 6'), (7, 7, 'A', 'Verde', 'Nuevo 11'), (8, 7, 'B', 'Negro', 'Viejo 1'),
      (9, 8, '1', 'Team ?', 'Nuevo 11'), (10, 8, '2', 'Team ?', 'Viejo 1');
    INSERT INTO matches (id, tournament_id, phase, round, match_number, team1_id, team2_id, winner_id, team1_kills, team1_deaths, team2_kills, team2_deaths) VALUES
      (1, 3, 'final', 1, 1, 3, 4, 3, 30, 20, 20, 30), (2, 4, 'group', 1, 1, 5, 6, 6, 10, 25, 25, 10), (3, 7, 'final', 1, 1, 7, 8, 8, 12, 25, 25, 12);

    INSERT INTO registrations (id, tournament_id, player_id, state, source, method, currency, amount, created_at, updated_at) VALUES
      (1, 1, 1, 'confirmado', 'manual', 'efectivo', 'PEN', 3000, '${AT}', '${AT}'), (2, 5, 11, 'confirmado', 'web', 'yape', 'PEN', 3000, '${AT}', '${AT}');
    INSERT INTO registration_proofs (registration_id, image, created_at) VALUES (1, x'01', '${AT}'), (2, x'02', '${AT}');
    INSERT INTO registration_events (registration_id, kind, created_at) VALUES (1, 'confirmado', '${AT}'), (2, 'confirmado', '${AT}');
    INSERT INTO team_players (tournament_id, team_id, player_id, captain, created_at) VALUES (4, 5, 5, 1, '${AT}'), (4, 6, 11, 1, '${AT}');
  `);
});
afterEach(() => db.close());

const upgrade = () => {
  db.close();
  db = openDatabase(file);
};
/** Everything a tournament keeps of its draw, to compare before and after. */
const draw = (id: number) =>
  ['draft_settings', 'draft_participants', 'draft_captains', 'draft_picks', 'draft_seeds', 'draft_round_kinds', 'draft_round_skips'].map((table) => all(`SELECT * FROM ${table} WHERE tournament_id = ${id}`));
const played = () => [all('SELECT * FROM teams WHERE tournament_id IN (3, 4, 7)'), all('SELECT * FROM matches'), all('SELECT * FROM match_games')];

describe('migration 031: only registered players', () => {
  it('keeps who has an account, and takes the others with what hung from them', () => {
    upgrade();
    expect(list('SELECT name FROM pool_players ORDER BY id')).toEqual(['Nuevo 11', 'Nuevo 12', 'Nuevo 13', 'Nuevo 14']);
    expect(list('SELECT player_id FROM pool_roles')).toEqual([11]);
    expect(list('SELECT id FROM registrations')).toEqual([2]);
    expect(list('SELECT registration_id FROM registration_proofs')).toEqual([2]);
    expect(list('SELECT registration_id FROM registration_events')).toEqual([2]);
    expect(list('SELECT player_id FROM team_players')).toEqual([11]);
    // A code that came from an activation could be redeemed as a change of address.
    expect(list('SELECT purpose FROM email_codes')).toEqual(['signup']);
    expect(list("SELECT name FROM sqlite_master WHERE name = 'player_invites'")).toEqual([]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });

  it('keeps the teams, matches and results of what was already played, without its draw', () => {
    const before = played();
    upgrade();
    expect(played()).toEqual(before);
    expect(draw(3).flat()).toEqual([]);
    expect(draw(4).flat()).toEqual([]);
    expect(all('SELECT id, format FROM tournaments WHERE id IN (3, 4)')).toEqual([{ id: 3, format: 'double_elimination' }, { id: 4, format: 'league_playoffs' }]);
  });

  it('empties an open previa so it starts clean, and opens again one confirmed but never seeded', () => {
    upgrade();
    for (const id of [1, 2]) {
      expect(all(`SELECT status, pending_slot, confirmed_at, teams, mmr_cap FROM draft_settings WHERE tournament_id = ${id}`)).toEqual([
        { status: 'open', pending_slot: null, confirmed_at: null, teams: 2, mmr_cap: 24200 },
      ]);
      expect(draw(id).slice(1).flat()).toEqual([]);
      expect(list(`SELECT id FROM teams WHERE tournament_id = ${id}`)).toEqual([]);
    }
  });

  it('leaves alone a previa of registered players, and in a mixed one only they stay', () => {
    const before = draw(5);
    upgrade();
    expect(draw(5)).toEqual(before);
    expect(list('SELECT player_id FROM draft_participants WHERE tournament_id = 6')).toEqual([11, 12]);
    expect(list('SELECT player_id FROM draft_captains WHERE tournament_id = 6')).toEqual([11]);
    expect(list('SELECT player_id FROM draft_picks WHERE tournament_id = 6')).toEqual([12]);
    expect(all('SELECT status, pending_slot FROM draft_settings WHERE tournament_id = 6')).toEqual([{ status: 'open', pending_slot: null }]);
  });

  it('keeps a played draw with the players who stay, and opens again a mixed one that was never seeded', () => {
    upgrade();
    expect(list('SELECT slot FROM draft_seeds WHERE tournament_id = 7 ORDER BY letter')).toEqual([1, 2]);
    expect(all('SELECT status, confirmed_at FROM draft_settings WHERE tournament_id = 7')).toEqual([{ status: 'confirmed', confirmed_at: AT }]);
    expect(list('SELECT name FROM teams WHERE tournament_id = 7 ORDER BY code')).toEqual(['Verde', 'Negro']);
    expect(all('SELECT status, confirmed_at FROM draft_settings WHERE tournament_id = 8')).toEqual([{ status: 'open', confirmed_at: null }]);
    expect(list('SELECT id FROM teams WHERE tournament_id = 8')).toEqual([]);
    for (const id of [7, 8]) {
      expect(list(`SELECT player_id FROM draft_captains WHERE tournament_id = ${id}`)).toEqual([11]);
      expect(list(`SELECT player_id FROM draft_picks WHERE tournament_id = ${id}`)).toEqual([12]);
    }
  });

  it('changes nothing when everybody has an account', () => {
    db.exec(`DELETE FROM registrations WHERE player_id < 10; DELETE FROM team_players WHERE player_id < 10; DELETE FROM pool_players WHERE id < 10;
      DELETE FROM tournaments WHERE id <> 5;`);
    const before = [draw(5), all('SELECT * FROM pool_players'), all('SELECT * FROM registrations'), all('SELECT * FROM tournaments')];
    upgrade();
    // What migration 032 adds, empty.
    const added = ['mmr_recheck_at', 'mmr_stated'];
    for (const row of all('SELECT * FROM pool_players') as Record<string, unknown>[]) expect(added.map((name) => row[name])).toEqual([null, null]);
    for (const name of added) db.exec(`ALTER TABLE pool_players DROP COLUMN ${name}`);
    expect([draw(5), all('SELECT * FROM pool_players'), all('SELECT * FROM registrations'), all('SELECT * FROM tournaments')]).toEqual(before);
  });

  it('leaves no broken page', async () => {
    upgrade();
    const t = await makeApp({}, { db });
    const cookie = await t.login();
    for (const id of list('SELECT id FROM tournaments') as number[]) {
      t.repo.setActiveTournament(id);
      expect([id, (await t.get('/')).status]).toEqual([id, 200]);
      // Every page its own menu offers.
      const config = await (await t.get(`/admin/t/${id}/config`, cookie)).text();
      const menu = [...new Set(config.match(new RegExp(`/admin/t/${id}/[a-z/]+(?=")`, 'g')))].filter((path) => /(previa|inscritos|reglas|banners|equipos|fixture|resultados|playoffs|siembra)$/.test(path));
      expect(menu.length).toBeGreaterThan(3);
      for (const path of menu) expect([path, (await t.get(path, cookie)).status]).toEqual([path, 200]);
    }
    t.repo.setActiveTournament(4);
    const league = await (await t.get('/')).text();
    for (const team of ['Rojo', 'Azul']) expect(league).toContain(team);
    const mixed = await (await t.get('/admin/t/7/equipos', cookie)).text();
    for (const team of ['Verde', 'Negro']) expect(mixed).toContain(team);
    expect((await t.get('/admin/jugadores', cookie)).status).toBe(200);
  });
});

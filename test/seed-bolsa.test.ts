import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/open.js';
import { createRepository, type Repository } from '../src/db/repository.js';
import { medalForMmr } from '../src/domain/pool.js';
import { seedInitialPool } from '../src/seed-bolsa.js';

let db: Database.Database;
let repo: Repository;

beforeEach(() => {
  db = openDatabase(':memory:');
  repo = createRepository(db);
});
afterEach(() => db.close());

// The stakeholder's sheet, verbatim: player, region, medal as typed in the sheet, MMR, roles.
const SHEET: [string, string, string, number, string[]][] = [
  ['Bg', 'eu', 'Immortal', 6971, ['Support 4']],
  ['Gremory', 'pe', 'Immortal', 6470, ['Mid']],
  ['Dr Constructor', 'pe', 'Immortal', 6283, ['Mid']],
  ['Tradeo', 'pe', 'Immortal', 5620, ['Hard Carry', 'Mid', 'Off Lane']],
  ['Phirulays', 'eu', 'Immortal', 5620, ['Support 4', 'Support 5']],
  ['Vonn', 'eu', 'Divine 4', 5260, ['Mid', 'Off Lane', 'Support 4']],
  ['Neytan', 'eu', 'Divine 4', 5260, ['Mid', 'Hard Carry']],
  ['Elfo', 'pe', 'Divine 3', 5100, ['Support 4']],
  ['taiga', 'eu', 'Divine 3', 5100, ['Support 4', 'Support 5', 'Off Lane']],
  ['Tester', 'pe', 'Divine 2', 4940, ['Support 4', 'Support 5']],
  ['Zendo', 'pe', 'Divine 2', 4940, ['Hard Carry']],
  ['Dark chala', 'pe', 'Divine 1', 4780, ['Mid', 'Support 4', 'Support 5']],
  ['Kris', 'pe', 'Ancient 5', 4619, ['Hard Carry']],
  ['iKeizy', 'pe', 'Ancient 4', 4450, ['Support 4', 'Support 5', 'Hard Carry']],
  ['SilentHex', 'pe', 'Ancient 2', 4150, ['Mid', 'Support 4', 'Support 5']],
  ['Mythiseh', 'eu', 'Ancient 2', 4150, ['Mid', 'Hard Carry', 'Support 4']],
  ['Hunter', 'eu', 'Ancient 1', 4000, ['Hard Carry', 'Support 4', 'Off Lane']],
  ['Zippo', 'eu', 'Legend 5', 3849, ['Mid', 'Support 4']],
  ['Kairos', 'eu', 'Legend 5', 3849, ['Support 4', 'Support 5']],
  ['Lokito', 'pe', 'Legend 4', 3680, ['Support 4', 'Support 5']],
  ['Jomakato', 'Us', 'Legend 2', 3380, ['Off Lane', 'Support 4', 'Support 5']],
  ['Shanks', 'pe', 'Legend 1', 3230, ['Support 4', 'Support 5', 'Off Lane']],
  ['Pimba', 'pe', 'Archon 5', 3079, ['Mid', 'Support 4', 'Support 5']],
  ['Papuchini', 'eu', 'Archon 3', 2760, ['Mid', 'Hard Carry']],
];

// Second block of the sheet (columns J-O): name and MMR only; regions given by the user, no roles yet.
const EXTRA: [string, string, number][] = [
  ['Narumi', 'EU', 5619],
  ['Cristiano', 'PE', 6500],
  ['Omi', 'EU', 5707],
  ['Idl', 'EU', 6349],
  ['Sumico', 'PE', 5619],
  ['Watsubro', 'EU', 5953],
];
const TOTAL = SHEET.length + EXTRA.length;

const POSITION: Record<string, number> = { 'Hard Carry': 1, Mid: 2, 'Off Lane': 3, 'Support 4': 4, 'Support 5': 5 };
const MEDAL_ES: Record<string, string> = { Immortal: 'Inmortal', Divine: 'Divino', Ancient: 'Ancestral', Legend: 'Leyenda', Archon: 'Arconte' };
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const sheetMedal = (text: string): string => {
  const [name, star] = text.split(' ');
  return star ? `${MEDAL_ES[name!]} ${ROMAN[Number(star)]}` : MEDAL_ES[name!]!;
};

describe('seed:bolsa (initial player pool from the stakeholder sheet)', () => {
  it('creates every player of the sheet with its region, MMR and roles, and the US region', () => {
    const result = seedInitialPool(repo);
    expect(result).toEqual({ created: TOTAL, skipped: 0, regionsCreated: ['US'] });
    expect(repo.listPoolRegions().map((region) => region.code)).toEqual(['EU', 'PE', 'US']);
    const players = repo.listPoolPlayers();
    expect(players).toHaveLength(TOTAL);
    for (const [name, region, mmr] of EXTRA) {
      expect(players.find((candidate) => candidate.name === name), name).toMatchObject({ region, mmr, roles: [], status: 'confirmado' });
    }
    for (const [name, region, , mmr, roles] of SHEET) {
      const player = players.find((candidate) => candidate.name === name);
      expect(player, name).toBeDefined();
      expect(player).toMatchObject({ region: region.toUpperCase(), mmr, accountId: null, status: 'confirmado' });
      expect([...player!.roles].sort()).toEqual(roles.map((role) => POSITION[role]).sort());
    }
  });

  it('adds a player missing from the first run when the seed runs again (an existing pool gets the new names)', () => {
    seedInitialPool(repo);
    const narumi = repo.listPoolPlayers().find((player) => player.name === 'Narumi')!;
    repo.deletePoolPlayer(narumi.id);
    expect(seedInitialPool(repo)).toEqual({ created: 1, skipped: TOTAL - 1, regionsCreated: [] });
  });

  it('derives from the MMR exactly the medal the sheet typed for each player', () => {
    seedInitialPool(repo);
    const cuts = repo.listMedalCuts();
    for (const [name, , medal, mmr] of SHEET) {
      expect(medalForMmr(mmr, cuts)?.label, name).toBe(sheetMedal(medal));
    }
  });

  it('is safe to run twice and never duplicates a player already in the pool (case-insensitive name)', () => {
    repo.createPoolPlayer({ name: 'TRADEO', region: 'PE', mmr: 5000, accountId: null, status: 'en_duda', notes: null, roles: [1] });
    expect(seedInitialPool(repo)).toEqual({ created: TOTAL - 1, skipped: 1, regionsCreated: ['US'] });
    expect(seedInitialPool(repo)).toEqual({ created: 0, skipped: TOTAL, regionsCreated: [] });
    expect(repo.listPoolPlayers()).toHaveLength(TOTAL);
    // The existing row is left untouched: the seed fills an empty pool, it never edits what the admin typed.
    expect(repo.listPoolPlayers().find((player) => player.name === 'TRADEO')).toMatchObject({ mmr: 5000, status: 'en_duda' });
  });
});

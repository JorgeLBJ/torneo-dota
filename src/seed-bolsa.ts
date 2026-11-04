// Fills the player pool (Bolsa de jugadores) with the league's roster from the stakeholder's sheet.
// Usage: npm run seed:bolsa (development) or, in the Docker image, node dist/seed-bolsa.js
// (uses DATABASE_PATH like the server; safe to run twice). It lives in src/ so the build ships it in dist/.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase } from './db/open.js';
import { createRepository, type Repository } from './db/repository.js';

// Positions as the pool stores them: 1 Hard Carry, 2 Mid, 3 Off Lane, 4 Support 4, 5 Support 5.
const HC = 1;
const MID = 2;
const OFF = 3;
const S4 = 4;
const S5 = 5;

/**
 * The sheet, verbatim (name, region, MMR, roles). The medal is not copied: the pool derives it from the MMR
 * with the cut table, and every derived medal matches the one the sheet typed (pinned by the tests).
 */
export const INITIAL_POOL: readonly { name: string; region: string; mmr: number; roles: number[] }[] = [
  { name: 'Bg', region: 'EU', mmr: 6971, roles: [S4] },
  { name: 'Gremory', region: 'PE', mmr: 6470, roles: [MID] },
  { name: 'Dr Constructor', region: 'PE', mmr: 6283, roles: [MID] },
  { name: 'Tradeo', region: 'PE', mmr: 5620, roles: [HC, MID, OFF] },
  { name: 'Phirulays', region: 'EU', mmr: 5620, roles: [S4, S5] },
  { name: 'Vonn', region: 'EU', mmr: 5260, roles: [MID, OFF, S4] },
  { name: 'Neytan', region: 'EU', mmr: 5260, roles: [MID, HC] },
  { name: 'Elfo', region: 'PE', mmr: 5100, roles: [S4] },
  { name: 'taiga', region: 'EU', mmr: 5100, roles: [S4, S5, OFF] },
  { name: 'Tester', region: 'PE', mmr: 4940, roles: [S4, S5] },
  { name: 'Zendo', region: 'PE', mmr: 4940, roles: [HC] },
  { name: 'Dark chala', region: 'PE', mmr: 4780, roles: [MID, S4, S5] },
  { name: 'Kris', region: 'PE', mmr: 4619, roles: [HC] },
  { name: 'iKeizy', region: 'PE', mmr: 4450, roles: [S4, S5, HC] },
  { name: 'SilentHex', region: 'PE', mmr: 4150, roles: [MID, S4, S5] },
  { name: 'Mythiseh', region: 'EU', mmr: 4150, roles: [MID, HC, S4] },
  { name: 'Hunter', region: 'EU', mmr: 4000, roles: [HC, S4, OFF] },
  { name: 'Zippo', region: 'EU', mmr: 3849, roles: [MID, S4] },
  { name: 'Kairos', region: 'EU', mmr: 3849, roles: [S4, S5] },
  { name: 'Lokito', region: 'PE', mmr: 3680, roles: [S4, S5] },
  { name: 'Jomakato', region: 'US', mmr: 3380, roles: [OFF, S4, S5] },
  { name: 'Shanks', region: 'PE', mmr: 3230, roles: [S4, S5, OFF] },
  { name: 'Pimba', region: 'PE', mmr: 3079, roles: [MID, S4, S5] },
  { name: 'Papuchini', region: 'EU', mmr: 2760, roles: [MID, HC] },
  // Second block of the sheet (columns J-O): only name and MMR. Regions come from the organizer; roles are
  // not in the sheet yet, so they stay empty until someone fills them in the pool.
  { name: 'Narumi', region: 'EU', mmr: 5619, roles: [] },
  { name: 'Cristiano', region: 'PE', mmr: 6500, roles: [] },
  { name: 'Omi', region: 'EU', mmr: 5707, roles: [] },
  { name: 'Idl', region: 'EU', mmr: 6349, roles: [] },
  { name: 'Sumico', region: 'PE', mmr: 5619, roles: [] },
  { name: 'Watsubro', region: 'EU', mmr: 5953, roles: [] },
];

// The sheet uses a region the pool did not have yet; it is added the same way an admin would add it.
const EXTRA_REGIONS: readonly { code: string; label: string }[] = [{ code: 'US', label: 'Estados Unidos' }];

export interface SeedPoolResult {
  created: number;
  skipped: number;
  regionsCreated: string[];
}

/**
 * Adds the sheet's players in one transaction. It only fills: a player whose name already exists (ignoring
 * case) is skipped and left exactly as the admin typed it, so running it again changes nothing.
 */
export function seedInitialPool(repo: Repository): SeedPoolResult {
  return repo.transaction(() => {
    const regions = new Set(repo.listPoolRegions().map((region) => region.code));
    const regionsCreated: string[] = [];
    for (const region of EXTRA_REGIONS) {
      if (regions.has(region.code)) continue;
      repo.createPoolRegion(region.code, region.label);
      regionsCreated.push(region.code);
    }
    const existing = new Set(repo.listPoolPlayers().map((player) => player.name.toLowerCase()));
    let created = 0;
    let skipped = 0;
    for (const player of INITIAL_POOL) {
      if (existing.has(player.name.toLowerCase())) {
        skipped += 1;
        continue;
      }
      repo.createPoolPlayer({ ...player, accountId: null, status: 'confirmado', notes: null });
      existing.add(player.name.toLowerCase());
      created += 1;
    }
    return { created, skipped, regionsCreated };
  });
}

// Run only when executed directly (not when imported by tests). Comparing file URLs works for Windows paths too.
const isMain = process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const databasePath = resolve(process.env.DATABASE_PATH ?? './data/torneos.db');
  mkdirSync(dirname(databasePath), { recursive: true });
  const db = openDatabase(databasePath);
  try {
    const result = seedInitialPool(createRepository(db));
    const regions = result.regionsCreated.length > 0 ? ` · regiones nuevas: ${result.regionsCreated.join(', ')}` : '';
    console.log(`Bolsa de jugadores en ${databasePath}: ${result.created} añadidos, ${result.skipped} ya existían${regions}.`);
  } finally {
    db.close();
  }
}

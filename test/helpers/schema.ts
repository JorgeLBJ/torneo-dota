import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../../src/db/open.js';

/** The version a fully migrated database reports: the number of the last file in migrations/. */
export const LATEST_SCHEMA = Math.max(...readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).map((f) => Number(f.slice(0, 3))));

/** A folder with the migrations up to `version`, to open a database as an older release left it. */
export function migrationsUpTo(version: number): string {
  const dir = mkdtempSync(join(tmpdir(), `migrations-${version}-`));
  for (const file of readdirSync(MIGRATIONS_DIR)) if (Number(file.slice(0, 3)) <= version) copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  return dir;
}

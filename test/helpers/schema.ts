import { readdirSync } from 'node:fs';
import { MIGRATIONS_DIR } from '../../src/db/open.js';

/** The version a fully migrated database reports: the number of the last file in migrations/. */
export const LATEST_SCHEMA = Math.max(...readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).map((f) => Number(f.slice(0, 3))));

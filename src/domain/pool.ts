import { fail, ok, type Checked } from '../checked.js';

/** The eight Dota medals, lowest first. Keys never change; labels are Spanish UI text. */
export type MedalKey = 'herald' | 'guardian' | 'crusader' | 'archon' | 'legend' | 'ancient' | 'divine' | 'immortal';

export const MEDAL_ORDER: readonly MedalKey[] = ['herald', 'guardian', 'crusader', 'archon', 'legend', 'ancient', 'divine', 'immortal'];

export const MEDAL_NAMES: Record<MedalKey, string> = {
  herald: 'Heraldo',
  guardian: 'Guardián',
  crusader: 'Cruzado',
  archon: 'Arconte',
  legend: 'Leyenda',
  ancient: 'Ancestral',
  divine: 'Divino',
  immortal: 'Inmortal',
};

/** One row of the editable cut table: the MMR where a medal (and its star) starts. */
export interface MedalCut {
  medal: MedalKey;
  /** 1–5 for every medal, 0 for Inmortal (it has no stars). */
  star: number;
  minMmr: number;
}

/**
 * The 36 cuts of the league's own table (the sheet's columns I–N): 150 per star, with the first star of each medal
 * one MMR wider and the fifth covering the rest of the tier, and Inmortal from 5620.
 */
export const DEFAULT_MEDAL_CUTS: readonly MedalCut[] = [
  { medal: 'herald', star: 1, minMmr: 0 },
  { medal: 'herald', star: 2, minMmr: 151 },
  { medal: 'herald', star: 3, minMmr: 301 },
  { medal: 'herald', star: 4, minMmr: 451 },
  { medal: 'herald', star: 5, minMmr: 601 },
  { medal: 'guardian', star: 1, minMmr: 770 },
  { medal: 'guardian', star: 2, minMmr: 921 },
  { medal: 'guardian', star: 3, minMmr: 1071 },
  { medal: 'guardian', star: 4, minMmr: 1221 },
  { medal: 'guardian', star: 5, minMmr: 1371 },
  { medal: 'crusader', star: 1, minMmr: 1540 },
  { medal: 'crusader', star: 2, minMmr: 1691 },
  { medal: 'crusader', star: 3, minMmr: 1841 },
  { medal: 'crusader', star: 4, minMmr: 1991 },
  { medal: 'crusader', star: 5, minMmr: 2141 },
  { medal: 'archon', star: 1, minMmr: 2310 },
  { medal: 'archon', star: 2, minMmr: 2461 },
  { medal: 'archon', star: 3, minMmr: 2611 },
  { medal: 'archon', star: 4, minMmr: 2761 },
  { medal: 'archon', star: 5, minMmr: 2911 },
  { medal: 'legend', star: 1, minMmr: 3080 },
  { medal: 'legend', star: 2, minMmr: 3231 },
  { medal: 'legend', star: 3, minMmr: 3381 },
  { medal: 'legend', star: 4, minMmr: 3531 },
  { medal: 'legend', star: 5, minMmr: 3681 },
  { medal: 'ancient', star: 1, minMmr: 3850 },
  { medal: 'ancient', star: 2, minMmr: 4001 },
  { medal: 'ancient', star: 3, minMmr: 4151 },
  { medal: 'ancient', star: 4, minMmr: 4301 },
  { medal: 'ancient', star: 5, minMmr: 4451 },
  { medal: 'divine', star: 1, minMmr: 4620 },
  { medal: 'divine', star: 2, minMmr: 4781 },
  { medal: 'divine', star: 3, minMmr: 4941 },
  { medal: 'divine', star: 4, minMmr: 5101 },
  { medal: 'divine', star: 5, minMmr: 5261 },
  { medal: 'immortal', star: 0, minMmr: 5620 },
];

/** The canonical order of the cut table: one entry per medal star, Inmortal last. */
export const DEFAULT_CUT_ORDER: readonly { medal: MedalKey; star: number }[] = DEFAULT_MEDAL_CUTS.map(({ medal, star }) => ({
  medal,
  star,
}));

export interface Medal {
  medal: MedalKey;
  star: number;
  label: string;
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];

export function medalLabel(medal: MedalKey, star: number): string {
  return star > 0 ? `${MEDAL_NAMES[medal]} ${ROMAN[star] ?? star}` : MEDAL_NAMES[medal];
}

const sortedCuts = (cuts: readonly MedalCut[]): MedalCut[] => [...cuts].sort((a, b) => a.minMmr - b.minMmr);

/** The medal a MMR falls in, or null when there is no MMR yet. The table is the only source of the rule. */
export function medalForMmr(mmr: number | null | undefined, cuts: readonly MedalCut[]): Medal | null {
  if (mmr === null || mmr === undefined || !Number.isFinite(mmr)) return null;
  let found: MedalCut | null = null;
  for (const cut of sortedCuts(cuts)) if (cut.minMmr <= mmr) found = cut;
  return found ? { medal: found.medal, star: found.star, label: medalLabel(found.medal, found.star) } : null;
}

/** The MMR range a medal covers, with an open end for Inmortal. */
export function medalBand(cuts: readonly MedalCut[], medal: MedalKey, star: number): { from: number; to: number | null } | null {
  const sorted = sortedCuts(cuts);
  const index = sorted.findIndex((cut) => cut.medal === medal && cut.star === star);
  if (index < 0) return null;
  const next = sorted[index + 1];
  return { from: sorted[index]!.minMmr, to: next ? next.minMmr - 1 : null };
}

/** Dota reports a medal as `tier * 10 + star` (43 = Ancient III; 80 = Immortal). */
export function medalFromRankTier(rankTier: number | null | undefined): Medal | null {
  if (!rankTier || !Number.isInteger(rankTier) || rankTier < 11 || rankTier > 85) return null;
  const tier = Math.floor(rankTier / 10);
  const star = rankTier % 10;
  const medal = MEDAL_ORDER[tier - 1];
  if (!medal) return null;
  if (medal === 'immortal') return { medal, star: 0, label: MEDAL_NAMES.immortal };
  if (star < 1 || star > 5) return null;
  return { medal, star, label: medalLabel(medal, star) };
}

/** Positions, numbered as Dota positions; the labels are what the organizer writes in the sheet. */
export const POSITIONS: readonly { position: number; label: string; short: string }[] = [
  { position: 1, label: 'Hard Carry', short: 'HC' },
  { position: 2, label: 'Mid', short: 'MID' },
  { position: 3, label: 'Off Lane', short: 'OFF' },
  { position: 4, label: 'Support 4', short: 'S4' },
  { position: 5, label: 'Support 5', short: 'S5' },
];

export function positionLabel(position: number): string {
  return POSITIONS.find((p) => p.position === position)?.label ?? `Posición ${position}`;
}

export function positionShort(position: number): string {
  return POSITIONS.find((p) => p.position === position)?.short ?? String(position);
}

const ROLE_WORDS: Record<string, number> = {
  'hard carry': 1,
  carry: 1,
  hc: 1,
  'pos 1': 1,
  mid: 2,
  medio: 2,
  'pos 2': 2,
  'off lane': 3,
  offlane: 3,
  off: 3,
  'pos 3': 3,
  'support 4': 4,
  'sup 4': 4,
  s4: 4,
  'pos 4': 4,
  'support 5': 5,
  'sup 5': 5,
  s5: 5,
  'pos 5': 5,
};

/** Reads one role written the way the sheet (or a person) writes it; null when it is not a position. */
export function roleFromText(text: string): number | null {
  const key = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^[1-5]$/.test(key)) return Number(key);
  return ROLE_WORDS[key] ?? null;
}

/** Keeps only positions 1–5, sorted and without duplicates. */
export function normalizeRoles(values: readonly string[]): number[] {
  const seen = new Set<number>();
  for (const value of values) {
    const position = roleFromText(value);
    if (position !== null) seen.add(position);
  }
  return [...seen].sort((a, b) => a - b);
}

export type PoolStatus = 'por_contactar' | 'confirmado' | 'en_duda' | 'descartado';

export const POOL_STATUSES: readonly PoolStatus[] = ['por_contactar', 'confirmado', 'en_duda', 'descartado'];

const STATUS_LABELS: Record<PoolStatus, string> = {
  por_contactar: 'Por contactar',
  confirmado: 'Confirmado',
  en_duda: 'En duda',
  descartado: 'Descartado',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as PoolStatus] ?? status;
}

export const isPoolStatus = (value: string): value is PoolStatus => POOL_STATUSES.includes(value as PoolStatus);

export const NAME_MAX = 60;
export const NOTES_MAX = 500;
export const MMR_MAX = 20000;
/** Dota's account_id is the 32-bit friend id, not the 64-bit SteamID64. */
export const ACCOUNT_ID_MAX = 4294967295;

/**
 * A cut table is valid when it has exactly the 36 expected entries, in canonical order, with every MMR a whole
 * number in range and strictly increasing. Because each star ends one MMR before the next one starts, a valid table
 * can never leave a gap or an overlap: every MMR from 0 up has exactly one medal.
 */
export function validateMedalCuts(cuts: readonly { medal: MedalKey; star: number; minMmr: number }[]): Checked<MedalCut[]> {
  if (cuts.length !== DEFAULT_CUT_ORDER.length) {
    return fail(`La tabla debe tener ${DEFAULT_CUT_ORDER.length} cortes: uno por estrella e Inmortal.`);
  }
  const byKey = new Map(cuts.map((cut) => [`${cut.medal}:${cut.star}`, cut]));
  const ordered: MedalCut[] = [];
  for (const key of DEFAULT_CUT_ORDER) {
    const cut = byKey.get(`${key.medal}:${key.star}`);
    if (!cut) return fail(`Falta el corte de ${medalLabel(key.medal, key.star)}.`);
    const value = cut.minMmr;
    if (!Number.isInteger(value) || value < 0 || value > MMR_MAX) {
      return fail(`El corte de ${medalLabel(key.medal, key.star)} debe ser un número entero entre 0 y ${MMR_MAX}.`);
    }
    ordered.push({ ...key, minMmr: value });
  }
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    if (current.minMmr <= previous.minMmr) {
      return fail(
        `${medalLabel(current.medal, current.star)} debe empezar después de ${medalLabel(previous.medal, previous.star)}: ` +
          `escribe al menos ${previous.minMmr + 1} para que ninguna medalla quede sin rango.`,
      );
    }
  }
  return ok(ordered);
}

/**
 * Search normalization: lower case, no accents and no punctuation, so "Watsúbro", "watsubro" and "WATSU" all match
 * each other and a name written with a trailing dot or hyphen is still found.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Every word of the query has to appear somewhere in the text (in any order). */
export function matchesSearch(text: string, query: string): boolean {
  const needle = normalizeSearch(query);
  if (needle === '') return true;
  const haystack = normalizeSearch(text);
  return needle.split(' ').every((word) => haystack.includes(word));
}

export function parsePlayerName(raw: string): Checked<string> {
  const value = raw.trim();
  if (value.length < 1 || value.length > NAME_MAX) {
    return fail(`Escribe el nombre del jugador (máximo ${NAME_MAX} caracteres).`);
  }
  return ok(value);
}

export function parseNotes(raw: string): Checked<string | null> {
  const value = raw.trim();
  if (value.length > NOTES_MAX) return fail(`La nota admite hasta ${NOTES_MAX} caracteres.`);
  return ok(value === '' ? null : value);
}

/** An empty MMR means "not known yet"; anything else must be a whole number in range. */
export function parseMmrInput(raw: string): Checked<number | null> {
  const text = raw.trim().replace(/\s+/g, '');
  if (text === '') return ok(null);
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(text) ? text.replace(/\./g, '') : text;
  if (!/^\d+$/.test(normalized)) return fail(`El MMR debe ser un número entero entre 0 y ${MMR_MAX}.`);
  const value = Number(normalized);
  if (value > MMR_MAX) return fail(`El MMR debe ser un número entero entre 0 y ${MMR_MAX}.`);
  return ok(value);
}

export function parseAccountId(raw: string): Checked<number | null> {
  const text = raw.trim();
  if (text === '') return ok(null);
  if (!/^\d{1,10}$/.test(text)) {
    return fail('El ID de Dota debe ser el ID de amigo (número de hasta 10 dígitos), no el enlace de Steam.');
  }
  const value = Number(text);
  if (value < 1 || value > ACCOUNT_ID_MAX) {
    return fail('El ID de Dota debe ser el ID de amigo (número de hasta 10 dígitos), no el enlace de Steam.');
  }
  return ok(value);
}

const SHEET_MEDALS: [RegExp, MedalKey][] = [
  [/^(herald|heraldo)/, 'herald'],
  [/^(guardian|guardi[aá]n)/, 'guardian'],
  [/^(crusader|cruzado)/, 'crusader'],
  [/^(archon|arconte)/, 'archon'],
  [/^(legend|leyenda)/, 'legend'],
  [/^(ancient|ancestral)/, 'ancient'],
  [/^(divine|divino)/, 'divine'],
  [/^(immortal|inmortal)/, 'immortal'],
];

/** Reads the medal as the sheet writes it ("Divine 4", "Immortal"), only to compare it with the MMR. */
export function medalFromSheetText(text: string): Medal | null {
  const value = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (value === '') return null;
  const match = /^([a-záéíóúñ. ]+?)(?: ([1-5]|i{1,3}|iv|v))?$/.exec(value);
  if (!match) return null;
  const word = match[1]!.trim().replace(/\.$/, '');
  const found = SHEET_MEDALS.find(([pattern]) => pattern.test(word));
  if (!found) return null;
  const medal = found[1];
  if (medal === 'immortal') return { medal, star: 0, label: MEDAL_NAMES.immortal };
  const rawStar = match[2];
  const star = rawStar === undefined ? null : /^\d$/.test(rawStar) ? Number(rawStar) : ['i', 'ii', 'iii', 'iv', 'v'].indexOf(rawStar.toLowerCase()) + 1;
  return star === null ? null : { medal, star, label: medalLabel(medal, star) };
}

export interface ImportRow {
  /** 1-based line in the pasted text, for the warnings. */
  line: number;
  name: string;
  region: string | null;
  regionText: string;
  /** The medal the sheet states, kept only to flag a disagreement with the MMR. */
  sheetMedal: string;
  mmr: number | null;
  roles: number[];
}

export interface ImportPreview {
  rows: ImportRow[];
  warnings: string[];
}

const HEADER = /^(players?|jugador(es)?)$/i;

/**
 * Reads a tab-separated paste of the stakeholder sheet: `Jugador · Región · Rango · MMR · Roles`.
 * The sheet's medal column is ignored on purpose: the medal comes from the MMR.
 */
export function parseImport(text: string, knownRegions: readonly string[]): ImportPreview {
  const rows: ImportRow[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.forEach((rawLine, index) => {
    const line = index + 1;
    if (rawLine.trim() === '') return;
    const cells = (rawLine.includes('\t') ? rawLine.split('\t') : rawLine.split(/\s{2,}/)).map((cell) => cell.trim());
    if (cells.length > 0 && HEADER.test(cells[0] ?? '')) return;

    const name = cells[0] ?? '';
    if (name === '') {
      warnings.push(`Línea ${line}: no tiene nombre, se omite.`);
      return;
    }
    if (name.length > NAME_MAX) {
      warnings.push(`Línea ${line}: el nombre supera ${NAME_MAX} caracteres, se omite.`);
      return;
    }

    const regionText = cells[1] ?? '';
    const region = regionText === '' ? null : regionText.toUpperCase();
    let regionOut = region;
    if (region !== null && !knownRegions.includes(region)) {
      warnings.push(`Línea ${line}: la región «${regionText}» no está configurada; queda sin región.`);
      regionOut = null;
    }

    // The sheet has five columns (Jugador · Región · Medalla · MMR · Roles); a four-column paste without the
    // medal column is accepted too, so both shapes load correctly.
    const rest = cells.slice(2);
    const sheetMedal = rest.length >= 3 ? (rest[0] ?? '') : '';
    const mmrText = rest.length >= 3 ? (rest[1] ?? '') : rest.length > 0 ? (rest[0] ?? '') : '';
    const rolesText = rest.length >= 3 ? (rest[2] ?? '') : (rest[1] ?? '');
    const mmrResult = parseMmrInput(mmrText);
    let mmr: number | null = mmrResult.ok ? mmrResult.value : null;
    if (!mmrResult.ok) {
      warnings.push(`Línea ${line}: el MMR «${mmrText}» no es un número; queda sin MMR.`);
      mmr = null;
    }

    const roles: number[] = [];
    for (const token of rolesText.split(',').map((t) => t.trim()).filter(Boolean)) {
      const position = roleFromText(token);
      if (position === null) warnings.push(`Línea ${line}: no reconozco el rol «${token}».`);
      else roles.push(position);
    }

    rows.push({ line, name, region: regionOut, regionText, sheetMedal, mmr, roles: [...new Set(roles)].sort((a, b) => a - b) });
  });
  return { rows, warnings };
}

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

/** From this many stars away, the medal Dota shows says the MMR is out of date or was mistyped. */
export const MEDAL_GAP = 2;

/**
 * Stars between the medal Dota reports and the one an MMR falls in (positive: Dota's is higher). Dota never publishes
 * the MMR itself. Null when either is unknown.
 */
export function starsApart(mmr: number | null, rankTier: number | null, cuts: readonly MedalCut[]): number | null {
  const own = medalForMmr(mmr, cuts);
  const dota = medalFromRankTier(rankTier);
  if (!own || !dota) return null;
  const rung = ({ medal, star }: Medal) => MEDAL_ORDER.indexOf(medal) * 5 + Math.max(star, 1);
  return rung(dota) - rung(own);
}

/** Positions, numbered as Dota positions; the labels are what the organizer writes in the sheet. */
/** How far the MMR of a player can be trusted: what every screen needs to tell it. */
export interface MmrStanding {
  mmr: number | null;
  /** The MMR is only the player's word («Indicado por el jugador»). */
  mmrDeclared: boolean;
  /** Since when a registration waits for an admin to corroborate the MMR again; null: none does. */
  recheckAt: string | null;
  /** What the player said in that registration; null when an admin registered them by hand. */
  mmrStated: number | null;
}

const written = (mmr: number | null): string => (mmr === null ? '—' : mmr.toLocaleString('es-PE'));

/** Nobody corroborated this MMR for the latest registration. */
export const mmrPending = ({ mmrDeclared, recheckAt }: MmrStanding): boolean => mmrDeclared || recheckAt !== null;

/** An admin still has to corroborate the Dota ID, or the MMR of the latest registration. */
export const isUnchecked = ({ checkedAt, recheckAt }: { checkedAt: string | null; recheckAt: string | null }): boolean => checkedAt === null || recheckAt !== null;

/** A tournament that is over asks nobody to corroborate anything: its lists show the MMR without a mark. */
export const unmarked = <T extends MmrStanding>(player: T): T => ({ ...player, mmrDeclared: false, recheckAt: null, mmrStated: null });

/** The MMR in force is not just the player's word, so only «Corroborar» may put another one in its place. */
export const holdsMmr = (player: MmrStanding): boolean => player.mmr !== null && !player.mmrDeclared;

/** The MMR an admin is asked to corroborate: the latest the player said. */
export const mmrToCheck = ({ mmr, mmrStated }: MmrStanding): number | null => mmrStated ?? mmr;

/** The mark by the number, in a few words; empty when it is corroborated. */
export function mmrMark(player: MmrStanding): string {
  if (player.mmrDeclared) return 'Indicado por el jugador';
  if (player.recheckAt === null) return '';
  return player.mmrStated === null || player.mmrStated === player.mmr ? 'Por corroborar' : `Por corroborar: indicó ${written(player.mmrStated)}`;
}

/** The same for an admin about to corroborate it, in a sentence. */
export function mmrStory({ mmr, mmrDeclared, recheckAt, mmrStated }: MmrStanding): string {
  if (mmrDeclared) return `Indicó ${written(mmr)} MMR.`;
  if (recheckAt === null || mmrStated === null) return `Tiene ${written(mmr)} MMR.`;
  return mmrStated === mmr ? `Indicó ${written(mmr)} MMR, el mismo que tenía.` : `Indicó ${written(mmrStated)} MMR. Antes tenía ${written(mmr)}.`;
}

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
  return Object.hasOwn(ROLE_WORDS, key) ? ROLE_WORDS[key]! : null;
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

/** A player has from one role to this many. */
export const ROLES_MAX = 3;
export const NO_ROLES = 'Marca al menos un rol.';
export const TOO_MANY_ROLES = `Marca ${ROLES_MAX} roles como máximo.`;

/**
 * Why these normalized roles cannot be saved, or undefined. `saved`: the ones the player has, for whoever is not there to
 * ask them again; those of before the rule stay until somebody changes them.
 */
export function rolesProblem(roles: readonly number[], saved?: readonly number[]): string | undefined {
  if (saved && roles.join() === saved.join()) return undefined;
  if (roles.length === 0) return NO_ROLES;
  return roles.length > ROLES_MAX ? TOO_MANY_ROLES : undefined;
}

export const NAME_MAX = 60;
export const NOTES_MAX = 500;
/** Region a new player starts with, until they or an admin change it. */
export const DEFAULT_REGION = 'PE';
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
 * each other and a name written with a trailing dot or hyphen is still found. Letters of any alphabet are kept.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Every word of the query has to appear somewhere in the text (in any order). */
export function matchesSearch(text: string, query: string): boolean {
  const needle = normalizeSearch(query);
  // Only symbols: looked for as they are.
  if (needle === '') return text.includes(query.trim());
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

/** The MMR is always asked for: a whole number in range, 0 for a player who has none yet. */
export function parseMmrInput(raw: string): Checked<number> {
  const text = raw.trim().replace(/\s+/g, '');
  if (text === '') return fail('Escribe el MMR. Si no tiene, pon 0.');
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

import { fail, ok, type Checked } from '../checked.js';
import {
  BRACKET_TEAMS_MAX,
  BRACKET_TEAMS_MIN,
  DEFAULT_BRACKET_TEAMS,
  buildDeSlots,
  deSlotForKey,
  isBracketTeams,
  positionsFor,
  type Position,
} from './double-elimination.js';
import type { DraftStatus } from './draft.js';
import type { TournamentFormat } from './formats.js';

// Seeding of the playoff after the previa (S13, S14): every team of the confirmed draft gets one bracket letter, one
// at a time (a wheel among the teams still without a letter, or by hand). The letters are the positions A…(N-th) of
// the double elimination of the previa's size (domain/double-elimination.ts): each letter has a fixed place in the
// bracket, so seeding a letter IS choosing where the team starts. Teams are identified by their draft slot until
// the seeding is confirmed and they become «Team A»…

/** The letters of a seeding of `teams` teams, in the order «Girar la siguiente letra» fills them. */
export const seedLetters = (teams: number): readonly Position[] => (isBracketTeams(teams) ? positionsFor(teams) : []);

export const SEED_WRONG_COUNT = (teams: number): string =>
  `La llave de doble eliminación es para ${BRACKET_TEAMS_MIN} a ${BRACKET_TEAMS_MAX} equipos; esta previa tiene ${teams}.`;

const NUMBER_WORDS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis'];
/** «seis», «dieciséis»: counts read as words in the Spanish messages. */
export const countWord = (count: number): string => NUMBER_WORDS[count] ?? String(count);

export interface Seed {
  letter: Position;
  /** The draft team slot (1-based) sitting on that letter. */
  slot: number;
}

export interface SeedingState {
  /** Every draft team slot of the confirmed previa: its length is the bracket size. */
  slots: number[];
  seeds: Seed[];
}

const lettersOf = (state: SeedingState) => seedLetters(state.slots.length);

/** Normalises a posted letter («c» → «C»); anything outside the letters of a `teams`-team bracket is refused. */
export function parseSeedLetter(raw: string, teams: number = DEFAULT_BRACKET_TEAMS): Checked<Position> {
  const letters = seedLetters(teams);
  const letter = raw.trim().toUpperCase();
  return (letters as readonly string[]).includes(letter)
    ? ok(letter as Position)
    : fail(`Elige un lugar de la A a la ${letters[letters.length - 1] ?? 'A'}.`);
}

/** Any previa of 2–16 teams can be seeded (the draft itself allows no other count). */
export function checkSeedTeamCount(teams: number): Checked<true> {
  return isBracketTeams(teams) ? ok(true) : fail(SEED_WRONG_COUNT(teams));
}

/**
 * Seeding happens between the previa confirmation and the bracket: once confirmed, the tournament becomes a
 * double elimination (that format switch is what marks the seeding as done).
 */
export function checkSeedingStage(input: { draftStatus: DraftStatus; format: TournamentFormat }): Checked<true> {
  if (input.format === 'double_elimination') return fail('La siembra ya está confirmada: las llaves están generadas.');
  if (input.draftStatus !== 'confirmed') return fail('Confirma la previa antes de sembrar el playoff.');
  return ok(true);
}

/** Teams still without a letter, by slot. */
export function unassignedSlots(state: SeedingState): number[] {
  const placed = new Set(state.seeds.map((seed) => seed.slot));
  return state.slots.filter((slot) => !placed.has(slot));
}

/** Letters still free, A → the last letter. */
export function freeLetters(state: SeedingState): Position[] {
  const taken = new Set(state.seeds.map((seed) => seed.letter));
  return lettersOf(state).filter((letter) => !taken.has(letter));
}

/** The letter «Girar la siguiente letra» fills: the first free one. */
export function nextFreeLetter(state: SeedingState): Position | null {
  return freeLetters(state)[0] ?? null;
}

export function seedingComplete(state: SeedingState): boolean {
  return isBracketTeams(state.slots.length) && freeLetters(state).length === 0 && unassignedSlots(state).length === 0;
}

/** The team on a letter, if any. */
export const seedAt = (state: SeedingState, letter: Position): Seed | undefined => state.seeds.find((seed) => seed.letter === letter);

/**
 * Places a team on a letter. When that leaves exactly one team and one letter, the last team takes it too
 * (L44: «the last team enters by itself»), so the answer lists one or two placements, the chosen one first.
 */
export function placeSeed(state: SeedingState, rawLetter: string, slot: number): Checked<Seed[]> {
  const count = checkSeedTeamCount(state.slots.length);
  if (!count.ok) return count;
  const letter = parseSeedLetter(rawLetter, state.slots.length);
  if (!letter.ok) return letter;
  if (seedAt(state, letter.value)) return fail(`El lugar ${letter.value} ya tiene equipo: quítalo antes de cambiarlo.`);
  if (!state.slots.includes(slot)) return fail('Ese equipo no está en la previa.');
  const placedOn = state.seeds.find((seed) => seed.slot === slot);
  if (placedOn) return fail(`Ese equipo ya tiene el lugar ${placedOn.letter}.`);
  const placed: Seed = { letter: letter.value, slot };
  const after: SeedingState = { ...state, seeds: [...state.seeds, placed] };
  const teamsLeft = unassignedSlots(after);
  const lettersLeft = freeLetters(after);
  if (teamsLeft.length === 1 && lettersLeft.length === 1) return ok([placed, { letter: lettersLeft[0]!, slot: teamsLeft[0]! }]);
  return ok([placed]);
}

/**
 * The wheel of one letter (empty `rawLetter`: the next free one): pure chance among the teams without a letter.
 * `random` is injected so tests can pin the draw; the server draws, the browser only animates the answer.
 */
export function drawSeed(state: SeedingState, rawLetter: string, random: () => number = Math.random): Checked<Seed[]> {
  const count = checkSeedTeamCount(state.slots.length);
  if (!count.ok) return count;
  let letter: string;
  if (rawLetter.trim() === '') {
    const next = nextFreeLetter(state);
    if (next === null) return fail(`Los ${countWord(state.slots.length)} lugares ya tienen equipo.`);
    letter = next;
  } else {
    letter = rawLetter;
  }
  const pool = unassignedSlots(state);
  const parsed = parseSeedLetter(letter, state.slots.length);
  if (!parsed.ok) return parsed;
  if (seedAt(state, parsed.value)) return fail(`El lugar ${parsed.value} ya tiene equipo: quítalo antes de cambiarlo.`);
  if (pool.length === 0) return fail('Todos los equipos ya tienen lugar.');
  const slot = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
  return placeSeed(state, parsed.value, slot);
}

/** «Quitar»: the letter becomes free and its team goes back to «Sin lugar»; the other letters stay. */
export function clearSeed(state: SeedingState, rawLetter: string): Checked<Seed> {
  const letter = parseSeedLetter(rawLetter, state.slots.length);
  if (!letter.ok) return letter;
  const seed = seedAt(state, letter.value);
  return seed ? ok(seed) : fail(`El lugar ${letter.value} ya está libre.`);
}

/** Confirming needs every letter filled; the seeds come back in A → last order (the order of `assignPositions`). */
export function checkSeedingConfirm(state: SeedingState): Checked<Seed[]> {
  const count = checkSeedTeamCount(state.slots.length);
  if (!count.ok) return count;
  const missing = freeLetters(state);
  if (missing.length > 0) return fail(`Faltan lugares por llenar: ${missing.join(', ').replace(/, ([^,]+)$/, ' y $1')}.`);
  return ok(lettersOf(state).map((letter) => seedAt(state, letter)!));
}

/** What a letter plays first: «S1 · ronda 1 contra B», or a bye («pasa directo a la ronda 2»). */
export interface LetterFate {
  series: string;
  bye: boolean;
  /**
   * Round-1 opponent letter; for a bye, the series whose winner it waits for, or the other bye letter it meets
   * in round 2.
   */
  against: string;
}

/** The fixed fate of a letter in the bracket of `teams` teams, read from the bracket template itself. */
export function letterFate(letter: Position, teams: number = DEFAULT_BRACKET_TEAMS): LetterFate {
  const slot = buildDeSlots(teams).find((s) => s.sources.some((src) => 'position' in src && src.position === letter));
  if (!slot) throw new RangeError(`No letter ${letter} in a ${teams}-team bracket`);
  const other = slot.sources.find((src) => !('position' in src && src.position === letter))!;
  // A letter in round 1 (or the two-team final) plays its pair; one in a later column got there by a bye.
  const bye = slot.side === 'upper' && slot.round > 1;
  const against = 'position' in other ? other.position : 'winnerOf' in other ? deSlotForKey(other.winnerOf, teams).code : '';
  return { series: slot.code, bye, against };
}

/** The fates of A–F in the six-team bracket. */
export const LETTER_FATES: Readonly<Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', LetterFate>> = Object.fromEntries(
  positionsFor(DEFAULT_BRACKET_TEAMS).map((letter) => [letter, letterFate(letter)]),
) as Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', LetterFate>;

/**
 * «S1 · ronda 1 contra B» / «S3 · bye: pasa directo a la ronda 2 y espera al ganador de S1 (A–B)» / «S3 · bye: pasa
 * directo a la ronda 2 contra E» (two byes meet) / «GF · gran final contra A» (two teams).
 */
export function letterFateText(letter: Position, teams: number = DEFAULT_BRACKET_TEAMS): string {
  const fate = letterFate(letter, teams);
  if (teams === 2) return `${fate.series} · gran final contra ${fate.against}`;
  if (!fate.bye) return `${fate.series} · ronda 1 contra ${fate.against}`;
  const waited = buildDeSlots(teams).find((s) => s.code === fate.against);
  if (!waited) return `${fate.series} · bye: pasa directo a la ronda 2 contra ${fate.against}`;
  const pair = waited.sources.map((src) => ('position' in src ? src.position : '?')).join('–');
  return `${fate.series} · bye: pasa directo a la ronda 2 y espera al ganador de ${fate.against} (${pair})`;
}

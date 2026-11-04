import { fail, ok, type Checked } from '../checked.js';
import { POSITIONS, type Position } from './double-elimination.js';
import type { DraftStatus } from './draft.js';
import type { TournamentFormat } from './formats.js';

// Seeding of the playoff after the previa (S13): every team of the confirmed draft gets one bracket letter, one
// at a time (a wheel among the teams still without a letter, or by hand). The letters are the positions A–F of
// the six-team double elimination (domain/double-elimination.ts): each letter has a fixed place in the bracket,
// so seeding a letter IS choosing where the team starts. Teams are identified by their draft slot until the
// seeding is confirmed and they become «Team A»…

/** The letters to fill, in the order «Girar la siguiente letra» fills them. */
export const SEED_LETTERS: readonly Position[] = POSITIONS;

/** The bracket engine is a fixed six-team template today (the dynamic one of design/siembra-playoff/02 is pending). */
export const SEED_TEAMS = SEED_LETTERS.length;

export const SEED_WRONG_COUNT = (teams: number): string =>
  `La llave de doble eliminación es para ${SEED_TEAMS} equipos; esta previa tiene ${teams}.`;

export interface Seed {
  letter: Position;
  /** The draft team slot (1-based) sitting on that letter. */
  slot: number;
}

export interface SeedingState {
  /** Every draft team slot of the confirmed previa. */
  slots: number[];
  seeds: Seed[];
}

const isLetter = (value: string): value is Position => (SEED_LETTERS as readonly string[]).includes(value);

/** Normalises a posted letter («c» → «C»); anything outside A–F is refused. */
export function parseSeedLetter(raw: string): Checked<Position> {
  const letter = raw.trim().toUpperCase();
  return isLetter(letter) ? ok(letter) : fail(`Elige un lugar de la A a la ${SEED_LETTERS[SEED_LETTERS.length - 1]}.`);
}

/** The six-team rule: any other number of teams cannot be seeded into this bracket. */
export function checkSeedTeamCount(teams: number): Checked<true> {
  return teams === SEED_TEAMS ? ok(true) : fail(SEED_WRONG_COUNT(teams));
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

/** Letters still free, A → F. */
export function freeLetters(state: SeedingState): Position[] {
  const taken = new Set(state.seeds.map((seed) => seed.letter));
  return SEED_LETTERS.filter((letter) => !taken.has(letter));
}

/** The letter «Girar la siguiente letra» fills: the first free one. */
export function nextFreeLetter(state: SeedingState): Position | null {
  return freeLetters(state)[0] ?? null;
}

export function seedingComplete(state: SeedingState): boolean {
  return state.slots.length === SEED_TEAMS && freeLetters(state).length === 0 && unassignedSlots(state).length === 0;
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
  const letter = parseSeedLetter(rawLetter);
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
    if (next === null) return fail('Los seis lugares ya tienen equipo.');
    letter = next;
  } else {
    letter = rawLetter;
  }
  const pool = unassignedSlots(state);
  const parsed = parseSeedLetter(letter);
  if (!parsed.ok) return parsed;
  if (seedAt(state, parsed.value)) return fail(`El lugar ${parsed.value} ya tiene equipo: quítalo antes de cambiarlo.`);
  if (pool.length === 0) return fail('Todos los equipos ya tienen lugar.');
  const slot = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
  return placeSeed(state, parsed.value, slot);
}

/** «Quitar»: the letter becomes free and its team goes back to «Sin lugar»; the other letters stay. */
export function clearSeed(state: SeedingState, rawLetter: string): Checked<Seed> {
  const letter = parseSeedLetter(rawLetter);
  if (!letter.ok) return letter;
  const seed = seedAt(state, letter.value);
  return seed ? ok(seed) : fail(`El lugar ${letter.value} ya está libre.`);
}

/** Confirming needs every letter filled; the seeds come back in A → F order (the order of `assignPositions`). */
export function checkSeedingConfirm(state: SeedingState): Checked<Seed[]> {
  const count = checkSeedTeamCount(state.slots.length);
  if (!count.ok) return count;
  const missing = freeLetters(state);
  if (missing.length > 0) return fail(`Faltan lugares por llenar: ${missing.join(', ').replace(/, ([^,]+)$/, ' y $1')}.`);
  return ok(SEED_LETTERS.map((letter) => seedAt(state, letter)!));
}

/** What a letter plays first: «S1 · ronda 1 contra B», or the bye of E and F («pasa directo a la ronda 2»). */
export interface LetterFate {
  series: string;
  bye: boolean;
  /** Round-1 opponent letter, or the series whose winner a bye letter waits for. */
  against: string;
}

/** The fixed fate of every letter in the six-team bracket (U1 = A–B, U2 = C–D, E waits for U1, F for U2). */
export const LETTER_FATES: Readonly<Record<Position, LetterFate>> = {
  A: { series: 'S1', bye: false, against: 'B' },
  B: { series: 'S1', bye: false, against: 'A' },
  C: { series: 'S2', bye: false, against: 'D' },
  D: { series: 'S2', bye: false, against: 'C' },
  E: { series: 'S3', bye: true, against: 'S1' },
  F: { series: 'S4', bye: true, against: 'S2' },
};

/** «S1 · ronda 1 contra B» / «S3 · bye: pasa directo a la ronda 2 y espera al ganador de S1 (A–B)». */
export function letterFateText(letter: Position): string {
  const fate = LETTER_FATES[letter];
  if (!fate.bye) return `${fate.series} · ronda 1 contra ${fate.against}`;
  const pair = fate.against === 'S1' ? 'A–B' : 'C–D';
  return `${fate.series} · bye: pasa directo a la ronda 2 y espera al ganador de ${fate.against} (${pair})`;
}

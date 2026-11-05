// Double elimination for 2–16 teams (S14, design/siembra-playoff/02): upper and lower brackets from the start, then
// a grand final. The series are stored as ordinary playoff matches (upper and lower series as 'semifinal' 1..k in
// play order, the grand final as 'final' 1); this module owns that mapping, the bracket's shape and every label.
// The shape depends only on the number of teams, which the tournament stores (`bracket_teams`, 6 by default): the
// six-team template is exactly the bracket every existing tournament was stored with, so their matches keep meaning.

export const ALL_POSITIONS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'] as const;
export type Position = (typeof ALL_POSITIONS)[number];
export const BRACKET_TEAMS_MIN = 2;
export const BRACKET_TEAMS_MAX = ALL_POSITIONS.length;
/** The size of every bracket created before the template was dynamic, and of a direct double elimination. */
export const DEFAULT_BRACKET_TEAMS = 6;

export const isBracketTeams = (teams: number): boolean =>
  Number.isInteger(teams) && teams >= BRACKET_TEAMS_MIN && teams <= BRACKET_TEAMS_MAX;

function checkTeams(teams: number): void {
  if (!isBracketTeams(teams)) throw new RangeError(`A double elimination needs ${BRACKET_TEAMS_MIN}-${BRACKET_TEAMS_MAX} teams, got ${teams}`);
}

/** The letters of a bracket of `teams` teams: the first N of A…P. */
export function positionsFor(teams: number): readonly Position[] {
  checkTeams(teams);
  return ALL_POSITIONS.slice(0, teams);
}

export type DeSlotKey = `U${number}` | `L${number}` | 'GF';
export type DeSide = 'upper' | 'lower' | 'grand';
type Source = { position: Position } | { winnerOf: DeSlotKey } | { loserOf: DeSlotKey };

export interface DeSlot {
  key: DeSlotKey;
  /** Short code shown next to the series and in placeholders ("Ganador S1"). */
  code: string;
  label: string;
  side: DeSide;
  /** Column inside its side, from 1. */
  round: number;
  phase: 'semifinal' | 'final';
  matchNumber: number;
  sources: readonly [Source, Source];
}

/** What reaches a seat while the template is built: a letter, a series' winner or loser, or nobody (a bye). */
type Feed = Source | null;
interface Outcome {
  winner: Feed;
  loser: Feed;
}

function template(teams: number): DeSlot[] {
  const letters = positionsFor(teams);
  if (teams === 2) {
    // No bracket at all: the two teams meet in the final.
    return [{ key: 'GF', code: 'GF', label: 'Gran final', side: 'grand', round: 1, phase: 'final', matchNumber: 1, sources: [{ position: 'A' }, { position: 'B' }] }];
  }
  const size = 2 ** Math.ceil(Math.log2(teams));
  const byes = size - teams;
  const pairs = teams - size / 2;
  const drafts: { key: DeSlotKey; side: DeSide; step: number; sources: [Source, Source] }[] = [];
  let upperCount = 0;
  let lowerCount = 0;
  /** A series between two real feeds; a feed against nobody skips the series and goes on as it is. */
  const play = (side: DeSide, step: number, a: Feed, b: Feed): Outcome => {
    if (a === null) return { winner: b, loser: null };
    if (b === null) return { winner: a, loser: null };
    const key: DeSlotKey = side === 'upper' ? `U${++upperCount}` : side === 'lower' ? `L${++lowerCount}` : 'GF';
    drafts.push({ key, side, step, sources: [a, b] });
    return { winner: { winnerOf: key }, loser: { loserOf: key } };
  };

  // Round 1: the first 2·pairs letters play in pairs (A–B, C–D…); the last `byes` letters wait, interleaved so that
  // each bye meets the winner of a round-1 pair in order, and the surplus byes meet each other in round 2.
  const opening: ({ pair: [Position, Position] } | { bye: Position })[] = [];
  for (let i = 0; i < Math.max(pairs, byes); i++) {
    if (i < pairs) opening.push({ pair: [letters[2 * i]!, letters[2 * i + 1]!] });
    if (i < byes) opening.push({ bye: letters[2 * pairs + i]! });
  }
  const first: Outcome[] = opening.map((entry) =>
    'pair' in entry ? play('upper', 1, { position: entry.pair[0] }, { position: entry.pair[1] }) : { winner: { position: entry.bye }, loser: null },
  );
  const drops: Feed[][] = [first.map((r) => r.loser)];
  let alive = first.map((r) => r.winner);
  for (let round = 2; alive.length > 1; round++) {
    const next: Outcome[] = [];
    for (let k = 0; k < alive.length; k += 2) {
      let a = alive[k]!;
      let b = alive[k + 1]!;
      // The organiser's sheet seats the bye on top in every second round-2 series (S4 = F vs winner S2); the
      // template does the same. It only flips the seats, never who meets whom.
      if (round === 2 && (k / 2) % 2 === 1 && a !== null && b !== null && 'winnerOf' in a && 'position' in b) [a, b] = [b, a];
      next.push(play('upper', round, a, b));
    }
    drops.push(next.map((r) => r.loser));
    alive = next.map((r) => r.winner);
  }

  // Lower bracket: the standard one of the full size with every series against a missing loser skipped. The
  // round-1 losers meet in pairs, then each later upper round drops its losers in reverse order (rematches come as
  // late as possible) and the survivors pair off again.
  let step = 1;
  let lower: Feed[] = [];
  const opened = drops[0]!;
  for (let k = 0; k < opened.length; k += 2) lower.push(play('lower', step, opened[k]!, opened[k + 1]!).winner);
  step++;
  for (let u = 1; u < drops.length; u++) {
    const dropped = [...drops[u]!].reverse();
    lower = lower.map((feed, k) => play('lower', step, feed, dropped[k]!).winner);
    step++;
    if (lower.length > 1) {
      const next: Feed[] = [];
      for (let k = 0; k < lower.length; k += 2) next.push(play('lower', step, lower[k]!, lower[k + 1]!).winner);
      lower = next;
      step++;
    }
  }
  play('grand', 1, alive[0]!, lower[0]!);

  // Rounds are the columns that hold series: a step made only of skipped series is no column.
  const columns = (side: DeSide) => [...new Set(drafts.filter((d) => d.side === side).map((d) => d.step))];
  let number = 0;
  const side = (which: 'upper' | 'lower', prefix: string, name: string, last: string): DeSlot[] => {
    const steps = columns(which);
    return drafts
      .filter((d) => d.side === which)
      .map((d, i) => {
        const round = steps.indexOf(d.step) + 1;
        return {
          key: d.key,
          code: `${prefix}${i + 1}`,
          label: round === steps.length ? last : `${name} · Ronda ${round}`,
          side: which,
          round,
          phase: 'semifinal' as const,
          matchNumber: ++number,
          sources: d.sources,
        };
      });
  };
  const upperSlots = side('upper', 'S', 'Superior', 'Final superior');
  const lowerSlots = side('lower', 'I', 'Inferior', 'Final inferior');
  const grand = drafts.find((d) => d.side === 'grand')!;
  return [
    ...upperSlots,
    ...lowerSlots,
    { key: 'GF', code: 'GF', label: 'Gran final', side: 'grand', round: 1, phase: 'final', matchNumber: 1, sources: grand.sources },
  ];
}

const TEMPLATES = new Map<number, readonly DeSlot[]>();

/** Every series of a bracket of `teams` teams (2–16), in play order: every series only depends on earlier ones. */
export function buildDeSlots(teams: number): readonly DeSlot[] {
  checkTeams(teams);
  let slots = TEMPLATES.get(teams);
  if (!slots) {
    slots = template(teams);
    TEMPLATES.set(teams, slots);
  }
  return slots;
}

/** The six-team bracket (S1–S5, I1–I4, GF), the default size. */
export const DE_SLOTS: readonly DeSlot[] = buildDeSlots(DEFAULT_BRACKET_TEAMS);
/** The letters of the six-team bracket, A–F. */
export const POSITIONS: readonly Position[] = positionsFor(DEFAULT_BRACKET_TEAMS);

/** The series with this key in a bracket of `teams` teams, if it has one. */
export function findDeSlot(key: string, teams: number = DEFAULT_BRACKET_TEAMS): DeSlot | undefined {
  return buildDeSlots(teams).find((s) => s.key === key);
}

export function deSlotForKey(key: DeSlotKey, teams: number = DEFAULT_BRACKET_TEAMS): DeSlot {
  const slot = findDeSlot(key, teams);
  if (!slot) throw new RangeError(`No series ${key} in a ${teams}-team bracket`);
  return slot;
}

/** The series stored as this playoff match, if any. */
export function deSlotFor(phase: string, matchNumber: number, teams: number = DEFAULT_BRACKET_TEAMS): DeSlot | undefined {
  return buildDeSlots(teams).find((s) => s.phase === phase && s.matchNumber === matchNumber);
}

/** Where each position is stored: the seat (1 or 2) of a series fed directly by that position. */
export function positionSeats(teams: number): Readonly<Partial<Record<Position, { key: DeSlotKey; seat: 1 | 2 }>>> {
  return Object.fromEntries(
    buildDeSlots(teams).flatMap((s) =>
      s.sources.flatMap((src, i) => ('position' in src ? [[src.position, { key: s.key, seat: (i + 1) as 1 | 2 }]] : [])),
    ),
  );
}

/** How a bracket starts, for the texts that explain it: round-1 pairs, byes waiting for a pair, byes meeting. */
export interface BracketOpening {
  /** Round-1 pairs (A–B, C–D…); with two teams, the final. */
  pairs: [Position, Position][];
  /** A bye letter and the round-1 pair whose winner it meets in round 2. */
  waits: { bye: Position; pair: [Position, Position] }[];
  /** Two bye letters that meet each other in round 2. */
  meets: [Position, Position][];
  /**
   * The places of the round-1 column from top to bottom, as the template interleaves them: a round-1 series or a
   * bye letter (U1, E, U2, F with six teams). Empty with two teams.
   */
  rows: ({ key: DeSlotKey } | { bye: Position })[];
}

export function bracketOpening(teams: number): BracketOpening {
  const slots = buildDeSlots(teams);
  const lettersOf = (slot: DeSlot) => slot.sources.flatMap((src) => ('position' in src ? [src.position] : []));
  const opening: BracketOpening = { pairs: [], waits: [], meets: [], rows: [] };
  if (teams > 2) {
    const first = slots.filter((s) => s.side === 'upper' && s.round === 1);
    const byes = positionsFor(teams).slice(2 * first.length);
    for (let i = 0; i < Math.max(first.length, byes.length); i++) {
      if (i < first.length) opening.rows.push({ key: first[i]!.key });
      if (i < byes.length) opening.rows.push({ bye: byes[i]! });
    }
  }
  for (const slot of slots) {
    const letters = lettersOf(slot);
    if (slot.round === 1 && letters.length === 2) opening.pairs.push([letters[0]!, letters[1]!]);
    else if (letters.length === 2) opening.meets.push([letters[0]!, letters[1]!]);
    else if (letters.length === 1) {
      const fed = slot.sources.find((src) => 'winnerOf' in src) as { winnerOf: DeSlotKey };
      const pair = lettersOf(findDeSlot(fed.winnerOf, teams)!);
      opening.waits.push({ bye: letters[0]!, pair: [pair[0]!, pair[1]!] });
    }
  }
  return opening;
}

/** The seats of A–F in the six-team bracket. */
export const POSITION_SEATS = positionSeats(DEFAULT_BRACKET_TEAMS) as Readonly<
  Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', { key: DeSlotKey; seat: 1 | 2 }>
>;

export interface DeStoredMatch {
  id: number;
  phase: string;
  matchNumber: number;
  team1Id: number | null;
  team2Id: number | null;
  winnerId: number | null;
}

export interface DeSeries {
  key: DeSlotKey;
  code: string;
  label: string;
  side: DeSide;
  round: number;
  phase: 'semifinal' | 'final';
  matchNumber: number;
  matchId: number | null;
  /** Teams in their seats, from the positions and earlier results. */
  team1Id: number | null;
  team2Id: number | null;
  /** Counts only when it is one of the two seated teams and the stored teams are those seats. */
  winnerId: number | null;
  loserId: number | null;
  /** What fills each seat, for empty placeholders ("Posición A", "Ganador S1", "Perdedor S4"). */
  sources: [string, string];
  /** The stored teams no longer match the seats (an earlier result changed): its games must be cleared. */
  stale: boolean;
}

export interface DoubleEliminationBracket {
  /** Number of teams the bracket is built for. */
  teams: number;
  series: DeSeries[];
  /** The team on each of the bracket's letters (exactly the first `teams` letters). */
  positions: Partial<Record<Position, number | null>>;
  championId: number | null;
  complete: boolean;
}

function describe(src: Source, teams: number): string {
  if ('position' in src) return `Posición ${src.position}`;
  if ('winnerOf' in src) return `Ganador ${deSlotForKey(src.winnerOf, teams).code}`;
  return `Perdedor ${deSlotForKey(src.loserOf, teams).code}`;
}

/** Derives the whole bracket of `teams` teams from the stored matches; nothing derived is persisted. */
export function buildDoubleElimination(matches: readonly DeStoredMatch[], teams: number = DEFAULT_BRACKET_TEAMS): DoubleEliminationBracket {
  const slots = buildDeSlots(teams);
  const storedFor = (s: DeSlot) => matches.find((m) => m.phase === s.phase && m.matchNumber === s.matchNumber);
  const done = new Map<DeSlotKey, DeSeries>();
  const positions: Partial<Record<Position, number | null>> = Object.fromEntries(positionsFor(teams).map((p) => [p, null]));

  for (const s of slots) {
    const stored = storedFor(s);
    const seat = (src: Source, i: number): number | null => {
      if ('position' in src) {
        const team = (i === 0 ? stored?.team1Id : stored?.team2Id) ?? null;
        positions[src.position] = team;
        return team;
      }
      if ('winnerOf' in src) return done.get(src.winnerOf)?.winnerId ?? null;
      return done.get(src.loserOf)?.loserId ?? null;
    };
    const team1Id = seat(s.sources[0], 0);
    const team2Id = seat(s.sources[1], 1);
    const storedTeams = [stored?.team1Id ?? null, stored?.team2Id ?? null];
    const seatsMatch = storedTeams[0] === team1Id && storedTeams[1] === team2Id;
    const winner = stored?.winnerId ?? null;
    const winnerId =
      seatsMatch && team1Id !== null && team2Id !== null && (winner === team1Id || winner === team2Id) ? winner : null;
    const loserId = winnerId === null ? null : winnerId === team1Id ? team2Id : team1Id;
    // A seat fed by a result is stale when it still stores a team the results no longer put there. (Position seats
    // are the stored teams themselves; a seat stored empty is simply not filled yet.)
    const derived = [team1Id, team2Id];
    const stale = s.sources.some((src, i) => !('position' in src) && storedTeams[i] !== null && storedTeams[i] !== derived[i]);
    done.set(s.key, {
      key: s.key,
      code: s.code,
      label: s.label,
      side: s.side,
      round: s.round,
      phase: s.phase,
      matchNumber: s.matchNumber,
      matchId: stored?.id ?? null,
      team1Id,
      team2Id,
      winnerId,
      loserId,
      sources: [describe(s.sources[0], teams), describe(s.sources[1], teams)],
      stale,
    });
  }

  const series = slots.map((s) => done.get(s.key)!);
  const championId = done.get('GF')!.winnerId;
  return { teams, series, positions, championId, complete: championId !== null };
}

import { fail, ok, type Checked } from '../checked.js';
import type { Match, Repository, Schedule, Tournament } from '../db/repository.js';
import {
  buildDeSlots,
  buildDoubleElimination,
  findDeSlot,
  positionSeats,
  positionsFor,
  type DeSeries,
  type DeSlot,
  type DeSlotKey,
  type DoubleEliminationBracket,
} from '../domain/double-elimination.js';
import { countWord } from '../domain/seeding.js';
import { liveEligibility } from '../domain/live.js';
import { seriesLengthFor } from '../domain/series.js';
import { deleteGameResult, saveGameResult, type ImportChoice } from './games.js';
import { markLive } from './live.js';
import { validateResult, type RawResult } from './results.js';

// The admin side of a double-elimination tournament. The positions A…(N-th) are the only teams typed by hand; every
// other seat follows from results (domain/double-elimination.ts). The bracket has the tournament's size
// (`bracketTeams`). After any change the stored series are repaired so a series whose seats moved loses its games:
// a changed or removed result clears everything that depended on it.

/** A series key of a bracket of `teams` teams (six by default). */
export const isDeSlotKey = (value: string, teams?: number): value is DeSlotKey => findDeSlot(value, teams) !== undefined;

const slotsOf = (tournament: Tournament) => buildDeSlots(tournament.bracketTeams);
const slotOf = (tournament: Tournament, key: DeSlotKey): DeSlot | undefined => findDeSlot(key, tournament.bracketTeams);

const bracketMatches = (repo: Repository, tournamentId: number): Match[] =>
  repo.listMatches(tournamentId).filter((m) => m.phase !== 'group');

const storedFor = (matches: Match[], slot: Pick<DeSlot, 'phase' | 'matchNumber'>): Match | undefined =>
  matches.find((m) => m.phase === slot.phase && m.matchNumber === slot.matchNumber);

/** The bracket as the stored matches make it right now. */
export function currentBracket(repo: Repository, tournament: Tournament): DoubleEliminationBracket {
  return buildDoubleElimination(bracketMatches(repo, tournament.id), tournament.bracketTeams);
}

/** Creates the series of the bracket (once), unscheduled: the whole bracket is played the same day, in order. */
export function ensureBracketMatches(repo: Repository, tournament: Tournament): Match[] {
  const existing = bracketMatches(repo, tournament.id);
  for (const slot of slotsOf(tournament)) {
    if (storedFor(existing, slot)) continue;
    repo.createMatch({ tournamentId: tournament.id, phase: slot.phase, round: slot.round, matchNumber: slot.matchNumber });
  }
  return bracketMatches(repo, tournament.id);
}

/**
 * Brings the stored series in line with the bracket: every series whose stored teams are no longer its seats loses
 * its games and takes the derived teams (or none). Clearing one can make a later one stale, so it repeats in bracket
 * order until nothing is stale.
 */
export function repairBracket(repo: Repository, tournament: Tournament): void {
  for (let pass = 0, passes = slotsOf(tournament).length; pass <= passes; pass++) {
    const stale = currentBracket(repo, tournament).series.find((s) => s.stale && s.matchId !== null);
    if (!stale) return;
    repo.clearResult(stale.matchId!);
    repo.updateMatchTeams(stale.matchId!, stale.team1Id, stale.team2Id);
  }
}

/** Places N distinct teams of this tournament in positions A…(N-th) (in that order), N being the bracket size. */
export function assignPositions(repo: Repository, tournament: Tournament, ids: readonly number[]): Checked<true> {
  const positions = positionsFor(tournament.bracketTeams);
  const count = countWord(positions.length);
  const range = `A a ${positions[positions.length - 1]}`;
  if (ids.length !== positions.length || !ids.every((id) => Number.isInteger(id))) return fail(`Elige los ${count} equipos de las posiciones ${range}.`);
  const valid = new Set(repo.listTeams(tournament.id).map((t) => t.id));
  if (!ids.every((id) => valid.has(id))) return fail('Elige equipos de este torneo para las posiciones.');
  if (new Set(ids).size !== positions.length) return fail(`Los ${count} equipos de las posiciones deben ser distintos.`);

  const matches = ensureBracketMatches(repo, tournament);
  const seats = positionSeats(tournament.bracketTeams);
  // The new stored pair of every series fed by a position; the other seat (a derived one) stays as stored.
  const pairs = new Map<DeSlotKey, [number | null, number | null]>();
  positions.forEach((position, i) => {
    const { key, seat } = seats[position]!;
    const match = storedFor(matches, slotOf(tournament, key)!)!;
    const pair = pairs.get(key) ?? [match.team1Id, match.team2Id];
    pair[seat - 1] = ids[i]!;
    pairs.set(key, pair);
  });
  for (const [key, [team1Id, team2Id]] of pairs) {
    const match = storedFor(matches, slotOf(tournament, key)!)!;
    if (match.team1Id === team1Id && match.team2Id === team2Id) continue;
    repo.clearResult(match.id);
    repo.updateMatchTeams(match.id, team1Id, team2Id);
  }
  repairBracket(repo, tournament);
  return ok(true);
}

const NOT_FOUND = 'Serie de las llaves no encontrada.';

/** The series and its stored match, with the stored teams aligned to its seats (a realignment drops its games). */
function alignedMatch(repo: Repository, tournament: Tournament, series: DeSeries): Match {
  const matches = ensureBracketMatches(repo, tournament);
  let match = storedFor(matches, series)!;
  if (match.team1Id !== series.team1Id || match.team2Id !== series.team2Id) {
    repo.clearResult(match.id);
    match = repo.updateMatchTeams(match.id, series.team1Id, series.team2Id);
  }
  return match;
}

const findSeries = (repo: Repository, tournament: Tournament, key: string): DeSeries | undefined =>
  isDeSlotKey(key, tournament.bracketTeams) ? currentBracket(repo, tournament).series.find((s) => s.key === key) : undefined;

/** The stored match of a series of this tournament's bracket, or undefined for a key it does not have. */
function storedSeries(repo: Repository, tournament: Tournament, key: string): Match | undefined {
  const slot = findDeSlot(key, tournament.bracketTeams);
  return slot && storedFor(ensureBracketMatches(repo, tournament), slot);
}

/** Records one game of a series; later series that depended on its previous outcome are cleared. */
export function recordBracketResult(
  repo: Repository,
  tournament: Tournament,
  key: string,
  raw: RawResult,
  options: { gameNumber?: number; imported?: ImportChoice } = {},
): Checked<Match> {
  const series = findSeries(repo, tournament, key);
  if (!series) return fail(NOT_FOUND);
  const checked = validateResult([series.team1Id, series.team2Id], raw);
  if (!checked.ok) return checked;
  const match = alignedMatch(repo, tournament, series);
  const saved = saveGameResult(repo, tournament, match, options.gameNumber ?? 1, raw, options.imported);
  if (!saved.ok) return saved;
  repairBracket(repo, tournament);
  return ok(repo.getMatch(saved.value.id) ?? saved.value);
}

/** Marks a game of a series as live; the series' teams are stored first, like a result would. */
export function markBracketLive(repo: Repository, tournament: Tournament, key: string, gameNumber: number, now: Date): Checked<void> {
  const series = findSeries(repo, tournament, key);
  if (!series) return fail(NOT_FOUND);
  if (series.team1Id === null || series.team2Id === null) return fail('El partido todavía no tiene los dos equipos definidos.');
  // Validate first, against what the series will look like after the teams are aligned: a refusal changes nothing.
  const existing = series.matchId === null ? undefined : repo.getMatch(series.matchId);
  const realigned = !existing || existing.team1Id !== series.team1Id || existing.team2Id !== series.team2Id;
  const refusal = liveEligibility(
    series.team1Id,
    series.team2Id,
    seriesLengthFor(tournament, series.phase, false),
    realigned ? [] : repo.listGames(existing.id),
    gameNumber,
  );
  if (refusal) return fail(refusal);
  return markLive(repo, tournament, alignedMatch(repo, tournament, series), gameNumber, now);
}

/** Removes one game of a series (the last one loaded) and clears what depended on it. */
export function deleteBracketGame(repo: Repository, tournament: Tournament, key: string, gameNumber: number): Checked<Match> {
  const match = storedSeries(repo, tournament, key);
  if (!match) return fail(NOT_FOUND);
  const removed = deleteGameResult(repo, tournament, match, gameNumber);
  if (removed.ok) repairBracket(repo, tournament);
  return removed;
}

/** Drops every game of a series and clears what depended on it. */
export function clearBracketSeries(repo: Repository, tournament: Tournament, key: string): Checked<true> {
  const match = storedSeries(repo, tournament, key);
  if (!match) return fail(NOT_FOUND);
  repo.clearResult(match.id);
  repairBracket(repo, tournament);
  return ok(true);
}

/** Sets (or clears, with nulls) when a series is played; its teams and games stay as they are. */
export function scheduleBracketSeries(repo: Repository, tournament: Tournament, key: string, schedule: Schedule): Checked<Match> {
  const match = storedSeries(repo, tournament, key);
  if (!match) return fail(NOT_FOUND);
  return ok(repo.updateMatchSchedule(match.id, schedule));
}

/** Deletes every series with their teams and games: the positions start empty again. */
export function resetBracket(repo: Repository, tournament: Tournament): void {
  repo.deleteMatches(tournament.id, 'semifinal');
  repo.deleteMatches(tournament.id, 'final');
}

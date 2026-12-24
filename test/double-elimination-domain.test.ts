// The generic double-elimination template (odd/tasks/previa-draft.md S14, T27): `buildDeSlots(n)` for 2–16 teams.
// The six-team case is pinned to the literal bracket every existing tournament stores, so its matches keep meaning.
import { describe, expect, it } from 'vitest';
import {
  BRACKET_TEAMS_MAX,
  BRACKET_TEAMS_MIN,
  DE_SLOTS,
  buildDeSlots,
  buildDoubleElimination,
  positionsFor,
  type DeSlot,
  type DeStoredMatch,
} from '../src/domain/double-elimination.js';

/** Today's six-team bracket, copied from the stored shape before the template existed. */
const SIX_TEAM_LITERAL = [
  { key: 'U1', code: 'S1', label: 'Superior · Ronda 1', side: 'upper', round: 1, phase: 'semifinal', matchNumber: 1, sources: [{ position: 'A' }, { position: 'B' }] },
  { key: 'U2', code: 'S2', label: 'Superior · Ronda 1', side: 'upper', round: 1, phase: 'semifinal', matchNumber: 2, sources: [{ position: 'C' }, { position: 'D' }] },
  { key: 'U3', code: 'S3', label: 'Superior · Ronda 2', side: 'upper', round: 2, phase: 'semifinal', matchNumber: 3, sources: [{ winnerOf: 'U1' }, { position: 'E' }] },
  { key: 'U4', code: 'S4', label: 'Superior · Ronda 2', side: 'upper', round: 2, phase: 'semifinal', matchNumber: 4, sources: [{ position: 'F' }, { winnerOf: 'U2' }] },
  { key: 'U5', code: 'S5', label: 'Final superior', side: 'upper', round: 3, phase: 'semifinal', matchNumber: 5, sources: [{ winnerOf: 'U3' }, { winnerOf: 'U4' }] },
  { key: 'L1', code: 'I1', label: 'Inferior · Ronda 1', side: 'lower', round: 1, phase: 'semifinal', matchNumber: 6, sources: [{ loserOf: 'U1' }, { loserOf: 'U4' }] },
  { key: 'L2', code: 'I2', label: 'Inferior · Ronda 1', side: 'lower', round: 1, phase: 'semifinal', matchNumber: 7, sources: [{ loserOf: 'U2' }, { loserOf: 'U3' }] },
  { key: 'L3', code: 'I3', label: 'Inferior · Ronda 2', side: 'lower', round: 2, phase: 'semifinal', matchNumber: 8, sources: [{ winnerOf: 'L1' }, { winnerOf: 'L2' }] },
  { key: 'L4', code: 'I4', label: 'Final inferior', side: 'lower', round: 3, phase: 'semifinal', matchNumber: 9, sources: [{ winnerOf: 'L3' }, { loserOf: 'U5' }] },
  { key: 'GF', code: 'GF', label: 'Gran final', side: 'grand', round: 1, phase: 'final', matchNumber: 1, sources: [{ winnerOf: 'U5' }, { winnerOf: 'L4' }] },
];

const SIZES = Array.from({ length: BRACKET_TEAMS_MAX - BRACKET_TEAMS_MIN + 1 }, (_, i) => i + BRACKET_TEAMS_MIN);
const pairOf = (slot: DeSlot) => slot.sources.map((s) => JSON.stringify(s)).sort();
const refs = (slots: readonly DeSlot[], kind: 'winnerOf' | 'loserOf', key: string) =>
  slots.flatMap((s, index) => s.sources.map((src) => ({ index, src }))).filter(({ src }) => kind in src && (src as Record<string, string>)[kind] === key);

describe('the six-team template is today\'s bracket (S14)', () => {
  it('buildDeSlots(6) deep-equals the stored six-team bracket and DE_SLOTS', () => {
    expect(buildDeSlots(6)).toEqual(SIX_TEAM_LITERAL);
    expect(DE_SLOTS).toEqual(SIX_TEAM_LITERAL);
  });
});

describe('the generic template for 2–16 teams (S14)', () => {
  it('uses the first N letters A…P', () => {
    expect(positionsFor(2)).toEqual(['A', 'B']);
    expect(positionsFor(5)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(positionsFor(16).join('')).toBe('ABCDEFGHIJKLMNOP');
  });

  it('refuses a size outside 2–16', () => {
    expect(() => buildDeSlots(1)).toThrow(RangeError);
    expect(() => buildDeSlots(17)).toThrow(RangeError);
    expect(() => buildDeSlots(4.5)).toThrow(RangeError);
  });

  it('with two teams is a single final A–B and no lower bracket', () => {
    expect(buildDeSlots(2)).toEqual([
      { key: 'GF', code: 'GF', label: 'Gran final', side: 'grand', round: 1, phase: 'final', matchNumber: 1, sources: [{ position: 'A' }, { position: 'B' }] },
    ]);
  });

  it.each(SIZES)('N = %i: every letter appears exactly once, in round 1 or as a round-2 bye', (n) => {
    const slots = buildDeSlots(n);
    const seated = slots.flatMap((s) => s.sources.flatMap((src) => ('position' in src ? [{ letter: src.position, slot: s }] : [])));
    expect(seated.map((x) => x.letter).sort()).toEqual([...positionsFor(n)]);
    for (const { slot } of seated) {
      if (n === 2) expect(slot.side).toBe('grand');
      else {
        expect(slot.side).toBe('upper');
        expect(slot.round).toBeLessThanOrEqual(2);
      }
    }
  });

  it.each(SIZES)('N = %i: 2N−2 series (1 with two teams), codes and match numbers in play order', (n) => {
    const slots = buildDeSlots(n);
    expect(slots).toHaveLength(n === 2 ? 1 : 2 * n - 2);
    const upper = slots.filter((s) => s.side === 'upper');
    const lower = slots.filter((s) => s.side === 'lower');
    expect(upper.map((s) => s.code)).toEqual(upper.map((_, i) => `S${i + 1}`));
    expect(upper.map((s) => s.key)).toEqual(upper.map((_, i) => `U${i + 1}`));
    expect(lower.map((s) => s.code)).toEqual(lower.map((_, i) => `I${i + 1}`));
    expect(lower.map((s) => s.key)).toEqual(lower.map((_, i) => `L${i + 1}`));
    expect(slots.at(-1)).toMatchObject({ key: 'GF', code: 'GF', side: 'grand', phase: 'final', matchNumber: 1 });
    expect(slots.slice(0, -1).map((s) => `${s.phase}:${s.matchNumber}`)).toEqual(slots.slice(0, -1).map((_, i) => `semifinal:${i + 1}`));
    // Upper first, then lower, each round by round: every series only depends on earlier ones.
    slots.forEach((s, index) => {
      for (const src of s.sources) {
        const from = 'winnerOf' in src ? src.winnerOf : 'loserOf' in src ? src.loserOf : null;
        if (from) expect(slots.findIndex((x) => x.key === from)).toBeLessThan(index);
      }
    });
    for (const side of [upper, lower]) {
      const rounds = side.map((s) => s.round);
      expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
      if (side.length > 0) expect(new Set(rounds)).toEqual(new Set(Array.from({ length: Math.max(...rounds) }, (_, i) => i + 1)));
    }
  });

  it.each(SIZES.filter((n) => n >= 3))('N = %i: winners feed one later seat, upper losers one lower seat, the grand final is upper vs lower', (n) => {
    const slots = buildDeSlots(n);
    for (const s of slots.filter((x) => x.side !== 'grand')) {
      expect(refs(slots, 'winnerOf', s.key)).toHaveLength(1);
      if (s.side === 'upper') {
        const losers = refs(slots, 'loserOf', s.key);
        expect(losers).toHaveLength(1);
        expect(slots[losers[0]!.index]!.side).toBe('lower');
      } else expect(refs(slots, 'loserOf', s.key)).toHaveLength(0);
    }
    const upperFinal = slots.filter((s) => s.side === 'upper').at(-1)!;
    const lowerFinal = slots.filter((s) => s.side === 'lower').at(-1)!;
    expect(upperFinal.label).toBe('Final superior');
    expect(lowerFinal.label).toBe('Final inferior');
    expect(slots.at(-1)!.sources).toEqual([{ winnerOf: upperFinal.key }, { winnerOf: lowerFinal.key }]);
    expect(slots.at(-1)!.label).toBe('Gran final');
  });

  it('N = 5: C waits for the winner of A–B and D meets E in upper round 2', () => {
    const round2 = buildDeSlots(5).filter((s) => s.side === 'upper' && s.round === 2).map(pairOf);
    expect(round2).toContainEqual(pairOf({ sources: [{ winnerOf: 'U1' }, { position: 'C' }] } as unknown as DeSlot));
    expect(round2).toContainEqual(pairOf({ sources: [{ position: 'D' }, { position: 'E' }] } as unknown as DeSlot));
    expect(buildDeSlots(5).filter((s) => s.side === 'upper' && s.round === 1).map((s) => s.sources)).toEqual([[{ position: 'A' }, { position: 'B' }]]);
  });

  it('N = 7: G waits for the winner of A–B; C–D and E–F meet in round 2', () => {
    const slots = buildDeSlots(7);
    expect(slots.filter((s) => s.side === 'upper' && s.round === 1).map((s) => s.sources)).toEqual([
      [{ position: 'A' }, { position: 'B' }],
      [{ position: 'C' }, { position: 'D' }],
      [{ position: 'E' }, { position: 'F' }],
    ]);
    const round2 = slots.filter((s) => s.side === 'upper' && s.round === 2).map(pairOf);
    expect(round2).toContainEqual(pairOf({ sources: [{ winnerOf: 'U1' }, { position: 'G' }] } as unknown as DeSlot));
    expect(round2).toContainEqual(pairOf({ sources: [{ winnerOf: 'U2' }, { winnerOf: 'U3' }] } as unknown as DeSlot));
  });

  it.each(SIZES)('N = %i: playing every series to the end crowns one champion; everyone else loses twice except the grand finalist', (n) => {
    const slots = buildDeSlots(n);
    // Team ids 1..n sit on A…; lower id wins, except every second series goes to the other seat.
    const letters = positionsFor(n);
    const seats = new Map<string, [number | null, number | null]>();
    for (const s of slots) {
      const pair = s.sources.map((src) => ('position' in src ? letters.indexOf(src.position) + 1 : null)) as [number | null, number | null];
      if (pair.some((id) => id !== null)) seats.set(s.key, pair);
    }
    let matches: DeStoredMatch[] = slots.map((s, i) => ({
      id: i + 1,
      phase: s.phase,
      matchNumber: s.matchNumber,
      team1Id: seats.get(s.key)?.[0] ?? null,
      team2Id: seats.get(s.key)?.[1] ?? null,
      winnerId: null,
    }));
    const losses = new Map<number, number>();
    slots.forEach((s, i) => {
      const series = buildDoubleElimination(matches, n).series.find((x) => x.key === s.key)!;
      expect(series.team1Id).not.toBeNull();
      expect(series.team2Id).not.toBeNull();
      const winner = i % 2 === 0 ? series.team1Id! : series.team2Id!;
      const loser = winner === series.team1Id ? series.team2Id! : series.team1Id!;
      losses.set(loser, (losses.get(loser) ?? 0) + 1);
      matches = matches.map((m) => (m.id === i + 1 ? { ...m, team1Id: series.team1Id, team2Id: series.team2Id, winnerId: winner } : m));
    });
    const bracket = buildDoubleElimination(matches, n);
    expect(bracket.complete).toBe(true);
    expect(bracket.championId).not.toBeNull();
    expect(Object.keys(bracket.positions)).toEqual([...letters]);
    const gf = bracket.series.at(-1)!;
    for (let id = 1; id <= n; id++) {
      if (id === bracket.championId) expect(losses.get(id) ?? 0).toBeLessThanOrEqual(1);
      else if (n > 2 && !(id === gf.loserId && (losses.get(id) ?? 0) === 1)) expect(losses.get(id)).toBe(2);
    }
  });
});

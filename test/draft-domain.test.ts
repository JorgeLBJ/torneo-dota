import { describe, expect, it } from 'vitest';
import {
  DRAFT_CAP_DEFAULT,
  canConfirmDraft,
  canJoinDraft,
  canSpin,
  capCheck,
  checkCaptain,
  checkCaptainSet,
  checkPick,
  checkDraftOpen,
  draftFreePlayers,
  draftMissing,
  draftTeams,
  checkConfirmReview,
  directSlot,
  draftOverCap,
  draftReadiness,
  draftRound,
  draftRounds,
  directTurn,
  nextDraftSlot,
  parseDraftSettings,
  pendingAfterChange,
  teamName,
  teamLabel,
  teamAverage,
  roundKind,
  checkRoundKind,
  roundToInvalidate,
  checkInvalidateRound,
  staleRoundKinds,
  TEAM_UNKNOWN,
  type DraftPlayer,
  type DraftState,
} from '../src/domain/draft.js';
import {
  SEED_WRONG_COUNT,
  checkSeedTeamCount,
  freeLetters,
  letterFate,
  letterFateText,
  checkSeedingConfirm,
  checkSeedingStage,
  clearSeed,
  drawSeed,
  nextFreeLetter,
  placeSeed,
  seedingComplete,
  unassignedSlots,
  type SeedingState,
} from '../src/domain/seeding.js';

const player = (id: number, name: string, mmr: number, roles: number[] = [2]): DraftPlayer => ({
  id,
  name,
  mmr,
  region: 'PE',
  roles,
  dotaNick: null,
});

const P = [
  player(1, 'Bg', 6971, [4]),
  player(2, 'Idl', 6349, [1]),
  player(3, 'Watsubro', 5953, [2]),
  player(4, 'Narumi', 5619, [5]),
  player(5, 'Tradeo', 5614, [1]),
  player(6, 'Vonn', 5260, [2]),
  player(7, 'Elfo', 5100, [4]),
  player(8, 'Tester', 4940, [5]),
  player(9, 'Zendo', 4940, [1]),
  player(10, 'Kris', 4619, [1]),
  player(11, 'iKeizy', 4450, [4]),
  player(12, 'SilentHex', 4150, [2]),
  player(13, 'Mythiseh', 4150, [2]),
  player(14, 'Hunter', 4000, [3]),
  player(15, 'Zippo', 3849, [2]),
  player(16, 'Kairos', 3849, [5]),
  player(17, 'Lokito', 3680, [5]),
  player(18, 'Jomakato', 3380, [3]),
  player(19, 'Shanks', 3230, [4]),
  player(20, 'Pimba', 3079, [2]),
  player(21, 'Papuchini', 2760, [2]),
  player(22, 'Negrito Wtf', 2460, [5]),
  player(23, 'Cristiano', 6500, [2]),
  player(24, 'Sumico', 5619, [1]),
];

/** Two teams of five, seven picks so far: Team A has 3, Team B has 4 (and A won the pending turn). */
const state = (patch: Partial<DraftState['settings']> = {}, overrides: Partial<DraftState> = {}): DraftState => ({
  ...overrides,
  settings: {
    teams: 2,
    mmrCap: DRAFT_CAP_DEFAULT,
    status: 'open',
    pendingSlot: null,
    confirmedAt: null,
    ...patch,
  },
  participants: P,
  captains: [
    { slot: 1, playerId: 1 },
    { slot: 2, playerId: 2 },
  ],
  picks: overrides.picks ?? [
    { slot: 1, playerId: 7, pickNumber: 1 },
    { slot: 2, playerId: 8, pickNumber: 2 },
    { slot: 1, playerId: 9, pickNumber: 3 },
    { slot: 2, playerId: 10, pickNumber: 4 },
    { slot: 1, playerId: 11, pickNumber: 5 },
    { slot: 2, playerId: 12, pickNumber: 6 },
    { slot: 2, playerId: 13, pickNumber: 7 },
  ],
  skips: overrides.skips ?? [],
  roundKinds: overrides.roundKinds ?? [],
});

describe('draft teams', () => {
  it('names the slots A, B, C…', () => {
    expect(teamName(1)).toBe('Team A');
    expect(teamName(6)).toBe('Team F');
  });

  it('puts the captain first, then the picks, and sums their MMR', () => {
    const [a, b] = draftTeams(state());
    expect(a!.name).toBe('Team A');
    expect(a!.players.map((p) => p.name)).toEqual(['Bg', 'Elfo', 'Zendo', 'iKeizy']);
    expect(a!.mmr).toBe(6971 + 5100 + 4940 + 4450);
    expect(a!.slotsLeft).toBe(1);
    expect(b!.players.map((p) => p.name)).toEqual(['Idl', 'Tester', 'Kris', 'SilentHex', 'Mythiseh']);
    expect(b!.full).toBe(true);
  });

  it('lists the free participants and excludes captains and picks', () => {
    const free = draftFreePlayers(state()).map((p) => p.name);
    expect(free).not.toContain('Bg');
    expect(free).not.toContain('Elfo');
    expect(free).toContain('Vonn');
    expect(free).toHaveLength(P.length - 2 - 7);
  });

  it('reports the missing players per team', () => {
    expect(draftMissing(state())).toEqual([{ slot: 1, missing: 1 }]);
  });
});

describe('the wheel', () => {
  it('draws at random among the teams that have not picked in the round', () => {
    const empty = state({ teams: 3 }, { picks: [], captains: [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }, { slot: 3, playerId: 3 }] });
    expect(nextDraftSlot(empty, () => 0)).toBe(1);
    expect(nextDraftSlot(empty, () => 0.5)).toBe(2);
    expect(nextDraftSlot(empty, () => 0.99)).toBe(3);
    // Team A already picked in round 1: it cannot win again until the round is over.
    const afterA = { ...empty, picks: [{ slot: 1, playerId: 7, pickNumber: 1 }] };
    expect(nextDraftSlot(afterA, () => 0)).toBe(2);
    expect(nextDraftSlot(afterA, () => 0.99)).toBe(3);
  });

  it('never lands on a complete team', () => {
    // Team B is full and Team A has three picks: round 4 has only Team A, so the draw has one outcome.
    expect(nextDraftSlot(state(), () => 0.99)).toBe(1);
    const bFull = state({ teams: 3 }, { captains: [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }, { slot: 3, playerId: 3 }] });
    expect(draftRound(bFull).remaining).not.toContain(2);
  });

  it('returns no slot when every team is complete', () => {
    const full = state({}, {
      picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }],
    });
    expect(nextDraftSlot(full, () => 0)).toBeNull();
  });

  it('skips the wheel when one team alone is left in the round, without randomness', () => {
    const two = state({}, { picks: [{ slot: 1, playerId: 7, pickNumber: 1 }] });
    let calls = 0;
    expect(nextDraftSlot(two, () => { calls += 1; return 0; })).toBe(2);
    expect(calls).toBe(0);
    expect(directSlot(two)).toBe(2);
    expect(directSlot(state({}, { picks: [] }))).toBeNull(); // A and B both still to pick: the wheel spins
    const full = state({}, { picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }] });
    expect(directSlot(full)).toBeNull();
  });
});

describe('the MMR cap', () => {
  it('flags the excess without blocking the pick', () => {
    const check = capCheck(state(), 1, P.find((p) => p.id === 23)!); // Team A 21 461 + Cristiano 6 500
    expect(check.total).toBe(21461 + 6500);
    expect(check.over).toBe(true);
    expect(check.excess).toBe(21461 + 6500 - DRAFT_CAP_DEFAULT);
  });

  it('accepts a pick inside the cap', () => {
    const check = capCheck(state({ mmrCap: 30000 }), 1, P.find((p) => p.id === 23)!);
    expect(check.over).toBe(false);
    expect(check.excess).toBe(0);
  });
});

describe('configuration rules', () => {
  it('requires a valid team count and cap, and nothing else', () => {
    expect(parseDraftSettings({ teams: '6', mmrCap: '24000' })).toEqual({ ok: true, value: { teams: 6, mmrCap: 24000 } });
    expect(parseDraftSettings({ teams: '1', mmrCap: '24000' })).toEqual({ ok: false, error: 'Elige entre 2 y 16 equipos.' });
    expect(parseDraftSettings({ teams: '6', mmrCap: '0' }).ok).toBe(false);
  });

  it('refuses participants without MMR', () => {
    expect(canJoinDraft({ mmr: null }).ok).toBe(false);
    expect(canJoinDraft({ mmr: 5260 }).ok).toBe(true);
  });

  it('refuses a captain that is not a participant or already leads another team', () => {
    expect(checkCaptain(state(), 1, 999).ok).toBe(false);
    expect(checkCaptain(state(), 1, 2).ok).toBe(false);
    expect(checkCaptain(state(), 2, 1).ok).toBe(false);
    expect(checkCaptain(state(), 3, 6).ok).toBe(true);
  });

  it('only accepts a pick for the team that won the wheel, from the free participants', () => {
    expect(checkPick(state(), 1, 6).ok).toBe(false); // nobody spun yet
    const pending = state({ pendingSlot: 1 });
    expect(checkPick(pending, 2, 6).ok).toBe(false); // wrong team
    expect(checkPick(pending, 1, 6).ok).toBe(true);
    expect(checkPick(pending, 1, 7).ok).toBe(false); // already in a team
    expect(checkPick(pending, 1, 999).ok).toBe(false);
  });

  it('confirms only when every team has five players', () => {
    expect(canConfirmDraft(state()).ok).toBe(false);
    const complete = state({}, { picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }] });
    expect(canConfirmDraft(complete).ok).toBe(true);
  });
});

describe('hardening rules', () => {
  it('refuses any change once the previa is confirmed', () => {
    expect(checkDraftOpen(state())).toEqual({ ok: true, value: true });
    expect(checkDraftOpen(state({ status: 'confirmed' }))).toEqual({
      ok: false,
      error: 'La previa está confirmada: reábrela para hacer cambios.',
    });
  });

  it('spins only when every team has a captain and lists the missing ones', () => {
    expect(canSpin(state()).ok).toBe(true);
    const threeTeams = state({ teams: 3 }, { picks: [] });
    // The letters are reserved for the playoff (L42): a team without captain has no name to show, so it is counted.
    expect(canSpin({ ...threeTeams, captains: [{ slot: 2, playerId: 2 }] })).toEqual({
      ok: false,
      error: 'Faltan 2 capitanes: elígelos en la configuración.',
    });
    expect(canSpin({ ...threeTeams, captains: [{ slot: 2, playerId: 2 }, { slot: 3, playerId: 3 }] })).toEqual({
      ok: false,
      error: 'Falta 1 capitán: elígelo en la configuración.',
    });
    expect(canSpin(state({ status: 'confirmed' })).ok).toBe(false);
  });

  it('refuses a captain who is already a pick of any team', () => {
    // Kris (10) was picked by Team B.
    expect(checkCaptain(state({ teams: 3 }), 3, 10)).toEqual({
      ok: false,
      error: 'Kris ya fue elegido por el equipo de Idl: no puede ser capitán.',
    });
  });

  it('validates a captain submission against itself: duplicates fail, swaps pass', () => {
    expect(checkCaptainSet(state(), [
      { slot: 1, playerId: 6 },
      { slot: 2, playerId: 6 },
    ])).toEqual({ ok: false, error: 'Elegiste a Vonn como capitán de dos equipos.' });
    expect(checkCaptainSet(state(), [
      { slot: 1, playerId: 2 },
      { slot: 2, playerId: 1 },
    ])).toEqual({ ok: true, value: [{ slot: 1, playerId: 2 }, { slot: 2, playerId: 1 }] });
    expect(checkCaptainSet(state(), [
      { slot: 1, playerId: 1 },
      { slot: 2, playerId: null },
    ])).toEqual({ ok: true, value: [{ slot: 1, playerId: 1 }] });
    expect(checkCaptainSet(state(), [{ slot: 1, playerId: 7 }]).ok).toBe(false); // Elfo is a pick
  });
});

describe('readiness and review', () => {
  it('reports participants against teams × 5 and the teams without captain', () => {
    const threeTeams = { ...state({ teams: 3 }, { picks: [] }), captains: [{ slot: 2, playerId: 2 }] };
    expect(draftReadiness(threeTeams)).toEqual({
      participantsOk: false,
      participants: 24,
      needed: 15,
      captainsMissing: [1, 3],
      capOk: true,
      canSpin: false,
    });
  });

  it('lets the wheel spin with a short participant list: only captains block', () => {
    const short = { ...state(), participants: P.slice(0, 9) };
    const ready = draftReadiness(short);
    expect(ready).toMatchObject({ participantsOk: false, participants: 9, needed: 10, captainsMissing: [], canSpin: true });
    expect(ready.canSpin).toBe(canSpin(short).ok);
    expect(draftReadiness({ ...state(), participants: P.slice(0, 10) }).participantsOk).toBe(true);
    expect(draftReadiness(state({ status: 'confirmed' })).canSpin).toBe(false);
  });

  it('lists the teams over the cap with their excess', () => {
    // Team B (Idl, Tester, Kris, SilentHex, Mythiseh) = 24 208.
    expect(draftOverCap(state({ mmrCap: 24000 }))).toEqual([{ slot: 2, excess: 6349 + 4940 + 4619 + 4150 + 4150 - 24000 }]);
    expect(draftOverCap(state({ mmrCap: 30000 }))).toEqual([]);
  });

  it('confirms an over-cap draft only after the review is ticked', () => {
    const complete = state({ mmrCap: 24000 }, { picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }] });
    expect(checkConfirmReview(complete, false)).toEqual({
      ok: false,
      error: 'Marca «Revisé los equipos sobre el tope» para confirmar.',
    });
    expect(checkConfirmReview(complete, true)).toEqual({ ok: true, value: true });
    expect(checkConfirmReview(state({ mmrCap: 30000 }, { picks: complete.picks }), false)).toEqual({ ok: true, value: true });
    // The incomplete-roster refusal comes first.
    expect(checkConfirmReview(state(), true).ok).toBe(false);
    expect(checkConfirmReview(state(), true)).toEqual(canConfirmDraft(state()));
  });
});

describe('a direct turn after the roster changes', () => {
  // state(): Team B is full and Team A alone has room in round 4 (reverse), so Team A's turn is direct.
  const direct = () => state({ pendingSlot: 1 });
  const bPick = () => direct().picks.find((pick) => pick.slot === 2)!;

  it('moves the turn to the head of the reverse queue when removing a player reopens another team', () => {
    // Removing B's first pick leaves A and B with three picks: round 4 follows round 3 reversed (A then B → B first).
    const removed = bPick().playerId;
    const next = { teams: 2, captains: direct().captains, picks: direct().picks.filter((pick) => pick.playerId !== removed) };
    const chosen = { ...direct(), roundKinds: [{ round: 4, kind: 'reverse' as const }] };
    expect(pendingAfterChange(chosen, next)).toBe(2);
    // Without a chosen kind for round 4 nobody has a turn: the screen asks ruleta or inversa first.
    expect(pendingAfterChange(direct(), next)).toBeNull();
  });

  it('keeps the direct turn when the change leaves that team alone with room', () => {
    expect(pendingAfterChange(direct(), { teams: 2, captains: direct().captains, picks: direct().picks })).toBe(1);
  });

  it('keeps a spun turn while that team is still to pick in the same wheel round', () => {
    const captains = [1, 2, 3, 4].map((slot) => ({ slot, playerId: slot }));
    const picks = [{ slot: 3, playerId: 7, pickNumber: 1 }, { slot: 2, playerId: 8, pickNumber: 2 }];
    const spun = state({ teams: 4, pendingSlot: 1 }, { captains, picks });
    const next = { teams: 4, captains, picks: picks.filter((pick) => pick.playerId !== 8) };
    expect(pendingAfterChange(spun, next)).toBe(1);
  });
});

/** Six teams, every captain set (players 1-6 lead A-F); picks come from players 7 onwards in the given order. */
const six = (order: number[], skips: DraftState['skips'] = [], roundKinds: DraftState['roundKinds'] = []): DraftState => ({
  ...state({ teams: 6 }),
  captains: [1, 2, 3, 4, 5, 6].map((slot) => ({ slot, playerId: slot })),
  picks: order.map((slot, index) => ({ slot, playerId: 7 + index, pickNumber: index + 1 })),
  skips,
  roundKinds,
});
/** The chosen kinds of rounds 2..4 (L42): the organizer picks one before each round from the second on. */
const KINDS: DraftState['roundKinds'] = [
  { round: 2, kind: 'reverse' },
  { round: 3, kind: 'wheel' },
  { round: 4, kind: 'reverse' },
];
const [A, B, C, D, E, F] = [1, 2, 3, 4, 5, 6] as const;
const R1 = [D, B, A, F, C, E];

describe('rounds (S5)', () => {
  it('starts in round 1 of 4, a wheel round where every team is still to pick', () => {
    expect(draftRound(six([]))).toEqual({ number: 1, total: 4, kind: 'wheel', order: [], remaining: [A, B, C, D, E, F], queue: [] });
  });

  it('keeps a team that already picked out of the rest of the wheel round', () => {
    expect(draftRound(six([D, B]))).toMatchObject({ number: 1, kind: 'wheel', order: [D, B], remaining: [A, C, E, F], queue: [] });
    expect(nextDraftSlot(six([D, B]), () => 0)).toBe(A);
    expect(nextDraftSlot(six([D, B]), () => 0.99)).toBe(F);
  });

  it('turns the last team of a wheel round into a direct turn', () => {
    expect(directSlot(six([D, B, A, F, C]))).toBe(E);
    expect(directTurn(six([D, B, A, F, C]))).toBe(E);
    expect(directSlot(six([D, B, A, F]))).toBeNull();
  });

  it('follows the wheel round reversed in round 2 once «inversa» is chosen, with no randomness', () => {
    expect(draftRound(six(R1, [], KINDS))).toEqual({ number: 2, total: 4, kind: 'reverse', order: [], remaining: [A, B, C, D, E, F], queue: [E, C, F, A, B, D] });
    let calls = 0;
    expect(nextDraftSlot(six(R1, [], KINDS), () => { calls += 1; return 0.99; })).toBe(E);
    expect(calls).toBe(0);
    expect(directTurn(six(R1, [], KINDS))).toBe(E);
  });

  it('moves a SALTAR team to the end of the queue: E, C picked, then F moved → A, B, D, F', () => {
    const picked = [...R1, E, C];
    expect(draftRound(six(picked, [], KINDS)).queue).toEqual([F, A, B, D]);
    const moved = six(picked, [{ round: 2, slot: F }], KINDS);
    expect(draftRound(moved)).toMatchObject({ number: 2, kind: 'reverse', order: [E, C], queue: [A, B, D, F] });
    expect(directTurn(moved)).toBe(A);
    // Two moves keep the order they happened in.
    expect(draftRound(six(picked, [{ round: 2, slot: F }, { round: 2, slot: A }], KINDS)).queue).toEqual([B, D, F, A]);
    // A move recorded for another round does not touch this one.
    expect(draftRound(six(picked, [{ round: 4, slot: F }], KINDS)).queue).toEqual([F, A, B, D]);
  });

  it('brings every team back to the wheel in round 3', () => {
    const r2 = [E, C, F, A, B, D];
    expect(draftRound(six([...R1, ...r2], [], KINDS))).toEqual({ number: 3, total: 4, kind: 'wheel', order: [], remaining: [A, B, C, D, E, F], queue: [] });
    expect(directTurn(six([...R1, ...r2], [], KINDS))).toBeNull();
  });

  it('leaves full teams out of every round', () => {
    // Team A was filled ahead (four picks): round 1 continues without it.
    const s: DraftState = { ...six([]), picks: [7, 8, 9, 10].map((playerId, index) => ({ slot: A, playerId, pickNumber: index + 1 })) };
    expect(draftRound(s)).toMatchObject({ number: 1, kind: 'wheel', order: [A], remaining: [B, C, D, E, F] });
  });

  it('lists every round for the grid with each pick, its place in the round and the moved teams', () => {
    const rounds = draftRounds(six([...R1, E, C, A], [{ round: 2, slot: F }], KINDS.slice(0, 1)));
    // Round 3 and 4 have no choice yet: the grid reads «Por elegir modo» (null).
    expect(rounds.map((round) => [round.number, round.kind])).toEqual([[1, 'wheel'], [2, 'reverse'], [3, null], [4, null]]);
    expect(rounds[0]!.picks).toEqual(R1.map((slot, index) => ({ slot, playerId: 7 + index, ordinal: index + 1 })));
    expect(rounds[1]).toEqual({
      number: 2,
      kind: 'reverse',
      picks: [
        { slot: E, playerId: 13, ordinal: 1 },
        { slot: C, playerId: 14, ordinal: 2 },
        { slot: A, playerId: 15, ordinal: 3 },
      ],
      skipped: [F],
    });
    expect(rounds[2]).toEqual({ number: 3, kind: null, picks: [], skipped: [] });
  });

  it('gives no turn while a team has no captain (JD-S-001)', () => {
    const s = { ...six([D, B, A, F, C]), captains: six([]).captains.filter((captain) => captain.slot !== B) };
    expect(directSlot(s)).toBe(E);
    expect(directTurn(s)).toBeNull();
  });
});


describe('captainless teams (JD-S-001)', () => {
  const base = state();
  const withPicks = (picks: DraftState['picks'], captains: DraftState['captains']): DraftState => ({ ...base, captains, picks });

  it('refuses a pick for the pending team while it has no captain', () => {
    const s: DraftState = { ...withPicks([], [{ slot: 2, playerId: 2 }]), settings: { ...base.settings, pendingSlot: 1 } };
    expect(checkPick(s, 1, 3)).toEqual({ ok: false, error: 'Ese equipo no tiene capitán: elígelo antes de asignar.' });
  });

  it('refuses a captain for a team whose picks already fill the roster', () => {
    const picks = [3, 4, 5, 6, 7].map((playerId, index) => ({ slot: 1, playerId, pickNumber: index + 1 }));
    const s = withPicks(picks, [{ slot: 2, playerId: 2 }]);
    const single = checkCaptain(s, 1, 8);
    expect(single.ok).toBe(false);
    if (!single.ok) expect(single.error).toContain('Ese equipo ya tiene sus cinco jugadores');
    expect(checkCaptainSet(s, [{ slot: 1, playerId: 8 }, { slot: 2, playerId: 2 }]).ok).toBe(false);
  });

  it('refuses to confirm a team with more than five players', () => {
    const picks = [
      ...[3, 4, 5, 6, 7].map((playerId, index) => ({ slot: 1, playerId, pickNumber: index + 1 })),
      ...[8, 9, 10, 11].map((playerId, index) => ({ slot: 2, playerId, pickNumber: index + 6 })),
    ];
    const checked = canConfirmDraft(withPicks(picks, [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }]));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.error).toContain('El equipo de Bg tiene 6 jugadores');
  });
});


// ---------------------------------------------------------------------------------------------------------
// T22 (L42): the letters are reserved for the playoff, the captain names the team, and each team shows its average.

describe('team labels and averages (T22)', () => {
  it('names a team by its captain and falls back to «Team ?» without one', () => {
    expect(TEAM_UNKNOWN).toBe('Team ?');
    expect(teamLabel(state(), 1)).toBe('Bg');
    expect(teamLabel(state(), 2)).toBe('Idl');
    expect(teamLabel({ ...state(), captains: [{ slot: 2, playerId: 2 }] }, 1)).toBe('Team ?');
    const [a] = draftTeams(state());
    expect(a).toMatchObject({ name: 'Team A', captain: 'Bg', label: 'Bg' });
    expect(draftTeams({ ...state(), captains: [] })[0]).toMatchObject({ captain: null, label: 'Team ?' });
  });

  it('averages the MMR of the current players, rounded, and has none without players', () => {
    const [a, b] = draftTeams(state());
    expect(teamAverage(a!)).toBe(Math.round((6971 + 5100 + 4940 + 4450) / 4));
    expect(a!.average).toBe(teamAverage(a!));
    expect(teamAverage(b!)).toBe(Math.round((6349 + 4940 + 4619 + 4150 + 4150) / 5));
    const empty = draftTeams({ ...state(), captains: [], picks: [] })[0]!;
    expect(teamAverage(empty)).toBeNull();
    expect(empty.average).toBeNull();
  });

  it('uses the captain in the turn messages', () => {
    expect(checkPick(state({ pendingSlot: 1 }), 2, 6)).toEqual({ ok: false, error: 'Ahora elige Bg.' });
  });

  it('defaults the cap to 24 200', () => {
    expect(DRAFT_CAP_DEFAULT).toBe(24_200);
  });
});

// ---------------------------------------------------------------------------------------------------------
// T23 (L42): round 1 is always the wheel; from round 2 on the organizer chooses ruleta or inversa per round.

describe('the kind of each round is chosen (T23)', () => {
  it('starts round 1 with the wheel and leaves round 2 without a kind until it is chosen', () => {
    expect(roundKind(six([]), 1)).toBe('wheel');
    expect(roundKind(six(R1), 2)).toBeNull();
    expect(draftRound(six(R1))).toEqual({ number: 2, total: 4, kind: null, order: [], remaining: [A, B, C, D, E, F], queue: [] });
    // No kind, no turn: neither a direct one nor a spin.
    expect(directSlot(six(R1))).toBeNull();
    expect(directTurn(six(R1))).toBeNull();
    expect(nextDraftSlot(six(R1), () => 0)).toBeNull();
  });

  it('runs a round chosen as «ruleta» as a wheel among the teams still to pick', () => {
    const wheel = six([...R1, E], [], [{ round: 2, kind: 'wheel' }]);
    expect(draftRound(wheel)).toMatchObject({ number: 2, kind: 'wheel', order: [E], remaining: [A, B, C, D, F], queue: [] });
    expect(directTurn(wheel)).toBeNull();
    expect(nextDraftSlot(wheel, () => 0)).toBe(A);
  });

  it('reverses the previous round whatever its kind: a wheel round 2 followed by an inversa round 3', () => {
    const r2 = [B, F, A, D, C, E];
    const s = six([...R1, ...r2], [], [{ round: 2, kind: 'wheel' }, { round: 3, kind: 'reverse' }]);
    expect(draftRound(s)).toMatchObject({ number: 3, kind: 'reverse', queue: [E, C, D, A, F, B] });
    expect(directTurn(s)).toBe(E);
  });

  it('accepts a choice for the current round while it has no picks and refuses it otherwise', () => {
    expect(checkRoundKind(six(R1), 'inversa')).toEqual({ ok: true, value: { round: 2, kind: 'reverse' } });
    expect(checkRoundKind(six(R1), 'RULETA')).toEqual({ ok: true, value: { round: 2, kind: 'wheel' } });
    // Changing it back before the first pick is the organizer's «retroceder».
    expect(checkRoundKind(six(R1, [], [{ round: 2, kind: 'reverse' }]), 'ruleta')).toEqual({ ok: true, value: { round: 2, kind: 'wheel' } });
    expect(checkRoundKind(six([]), 'inversa')).toEqual({ ok: false, error: 'La ronda 1 siempre es con ruleta.' });
    expect(checkRoundKind(six([D]), 'ruleta')).toEqual({ ok: false, error: 'La ronda 1 siempre es con ruleta.' });
    expect(checkRoundKind(six([...R1, E], [], [{ round: 2, kind: 'reverse' }]), 'ruleta')).toEqual({
      ok: false,
      error: 'La ronda 2 ya empezó: su modo queda fijo. Invalida la ronda para cambiarlo.',
    });
    expect(checkRoundKind(six(R1), 'serpiente')).toEqual({ ok: false, error: 'Elige «ruleta» o «inversa».' });
    expect(checkRoundKind({ ...six(R1), settings: { ...six(R1).settings, status: 'confirmed' } }, 'inversa')).toEqual({
      ok: false,
      error: 'La previa está confirmada: reábrela para hacer cambios.',
    });
  });

  it('forgets the choice of every round past the first that is left with no picks', () => {
    const kinds: DraftState['roundKinds'] = [{ round: 2, kind: 'reverse' }, { round: 3, kind: 'wheel' }];
    // Round 2 complete and round 3 chosen but not started: undoing the last pick of round 2 empties round 3.
    expect(staleRoundKinds(six([...R1, E, C, F, A, B, D], [], kinds))).toEqual([3]);
    expect(staleRoundKinds(six([...R1, E, C, F, A, B], [], kinds))).toEqual([3]);
    expect(staleRoundKinds(six([...R1], [], kinds))).toEqual([2, 3]);
    expect(staleRoundKinds(six([...R1, E, C, F, A, B, D, A], [], kinds))).toEqual([]);
  });
});

describe('invalidating a whole round (T23)', () => {
  const kinds: DraftState['roundKinds'] = [{ round: 2, kind: 'reverse' }, { round: 3, kind: 'wheel' }];

  it('targets only the most recent round with picks: the current one, or the last completed', () => {
    expect(roundToInvalidate(six([]))).toBeNull();
    expect(roundToInvalidate(six([D, B]))).toBe(1);
    expect(roundToInvalidate(six(R1))).toBe(1); // round 2 has no picks yet
    expect(roundToInvalidate(six([...R1, E], [], kinds))).toBe(2);
    expect(roundToInvalidate(six([...R1, E, C, F, A, B, D], [], kinds))).toBe(2); // round 3 chosen but empty
  });

  it('requires typing «INVALIDAR RONDA N» for that N and returns the picks it removes', () => {
    const s = six([...R1, E, C], [], kinds);
    expect(checkInvalidateRound(s, 'invalidar ronda 2')).toEqual({ ok: true, value: { round: 2, pickNumbers: [7, 8] } });
    expect(checkInvalidateRound(s, '  INVALIDAR   RONDA 2 ')).toEqual({ ok: true, value: { round: 2, pickNumbers: [7, 8] } });
    // Never an earlier round (L42: «No es que yo pueda invalidar la ronda 2 mientras estoy en la ronda 4»).
    expect(checkInvalidateRound(s, 'INVALIDAR RONDA 1')).toEqual({ ok: false, error: 'Escribe INVALIDAR RONDA 2 para confirmar.' });
    expect(checkInvalidateRound(s, 'INVALIDAR')).toEqual({ ok: false, error: 'Escribe INVALIDAR RONDA 2 para confirmar.' });
    expect(checkInvalidateRound(six([]), 'INVALIDAR RONDA 1')).toEqual({ ok: false, error: 'No hay elecciones que invalidar.' });
    expect(checkInvalidateRound({ ...s, settings: { ...s.settings, status: 'confirmed' } }, 'INVALIDAR RONDA 2')).toEqual({
      ok: false,
      error: 'La previa está confirmada: reábrela para hacer cambios.',
    });
  });
});

describe('seeding the playoff after the previa (S13, T26)', () => {
  const seeding = (seeds: SeedingState['seeds'] = [], teams = 6): SeedingState => ({
    slots: Array.from({ length: teams }, (_, index) => index + 1),
    seeds,
  });

  it('lists the teams without a letter and the next free letter in A → F order', () => {
    const state = seeding([
      { letter: 'A', slot: 3 },
      { letter: 'C', slot: 1 },
    ]);
    expect(unassignedSlots(state)).toEqual([2, 4, 5, 6]);
    expect(nextFreeLetter(state)).toBe('B');
    expect(nextFreeLetter(seeding())).toBe('A');
    expect(seedingComplete(state)).toBe(false);
  });

  it('places a team on a free letter and refuses a taken letter, a placed team or an unknown one', () => {
    const state = seeding([{ letter: 'A', slot: 3 }]);
    expect(placeSeed(state, 'B', 5)).toEqual({ ok: true, value: [{ letter: 'B', slot: 5 }] });
    expect(placeSeed(state, 'b', 5)).toEqual({ ok: true, value: [{ letter: 'B', slot: 5 }] });
    expect(placeSeed(state, 'A', 5)).toEqual({ ok: false, error: 'El lugar A ya tiene equipo: quítalo antes de cambiarlo.' });
    expect(placeSeed(state, 'B', 3)).toEqual({ ok: false, error: 'Ese equipo ya tiene el lugar A.' });
    expect(placeSeed(state, 'B', 9)).toEqual({ ok: false, error: 'Ese equipo no está en la previa.' });
    expect(placeSeed(state, 'G', 5)).toEqual({ ok: false, error: 'Elige un lugar de la A a la F.' });
  });

  it('places the last team by itself when one team and one letter remain', () => {
    const state = seeding([
      { letter: 'A', slot: 1 },
      { letter: 'B', slot: 2 },
      { letter: 'C', slot: 3 },
      { letter: 'E', slot: 4 },
    ]);
    expect(placeSeed(state, 'F', 6)).toEqual({
      ok: true,
      value: [
        { letter: 'F', slot: 6 },
        { letter: 'D', slot: 5 },
      ],
    });
  });

  it('draws uniformly among the unassigned teams only, for the next free letter by default', () => {
    const state = seeding([{ letter: 'A', slot: 2 }]);
    // Five teams left: 0 → the first, 0.99 → the last, 0.5 → the middle one; slot 2 is never drawn.
    expect(drawSeed(state, '', () => 0)).toEqual({ ok: true, value: [{ letter: 'B', slot: 1 }] });
    expect(drawSeed(state, '', () => 0.99)).toEqual({ ok: true, value: [{ letter: 'B', slot: 6 }] });
    expect(drawSeed(state, 'E', () => 0.5)).toEqual({ ok: true, value: [{ letter: 'E', slot: 4 }] });
    expect(drawSeed(state, 'A', () => 0)).toEqual({ ok: false, error: 'El lugar A ya tiene equipo: quítalo antes de cambiarlo.' });
    const counts = new Map<number, number>();
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let index = 0; index < 5000; index += 1) {
      const drawn = drawSeed(state, '', random);
      if (drawn.ok) counts.set(drawn.value[0]!.slot, (counts.get(drawn.value[0]!.slot) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual([1, 3, 4, 5, 6]);
    for (const value of counts.values()) expect(Math.abs(value / 5000 - 0.2)).toBeLessThan(0.03);
  });

  it('clears a filled letter and refuses an empty one', () => {
    const state = seeding([{ letter: 'C', slot: 4 }]);
    expect(clearSeed(state, 'c')).toEqual({ ok: true, value: { letter: 'C', slot: 4 } });
    expect(clearSeed(state, 'D')).toEqual({ ok: false, error: 'El lugar D ya está libre.' });
    expect(clearSeed(state, '')).toEqual({ ok: false, error: 'Elige un lugar de la A a la F.' });
  });

  it('confirms only with the six letters, in A → F order', () => {
    const full = seeding([
      { letter: 'F', slot: 1 },
      { letter: 'A', slot: 2 },
      { letter: 'B', slot: 3 },
      { letter: 'C', slot: 4 },
      { letter: 'D', slot: 5 },
      { letter: 'E', slot: 6 },
    ]);
    expect(seedingComplete(full)).toBe(true);
    const confirmed = checkSeedingConfirm(full);
    expect(confirmed.ok && confirmed.value.map((seed) => seed.letter).join('')).toBe('ABCDEF');
    expect(checkSeedingConfirm(seeding([{ letter: 'A', slot: 1 }]))).toEqual({ ok: false, error: 'Faltan lugares por llenar: B, C, D, E y F.' });
  });

  it('seeds any previa of 2 to 16 teams (S14); only a count outside that range is refused', () => {
    for (const teams of [2, 5, 6, 7, 16]) expect(checkSeedTeamCount(teams)).toEqual({ ok: true, value: true });
    expect(checkSeedTeamCount(1)).toEqual({ ok: false, error: 'La llave de doble eliminación es para 2 a 16 equipos; esta previa tiene 1.' });
    expect(SEED_WRONG_COUNT(17)).toBe('La llave de doble eliminación es para 2 a 16 equipos; esta previa tiene 17.');
    expect(placeSeed(seeding([], 17), 'A', 1)).toEqual({ ok: false, error: SEED_WRONG_COUNT(17) });
    expect(drawSeed(seeding([], 1), '', () => 0)).toEqual({ ok: false, error: SEED_WRONG_COUNT(1) });
    expect(checkSeedingConfirm(seeding([], 17))).toEqual({ ok: false, error: SEED_WRONG_COUNT(17) });
  });

  it('uses the letters A…(N-th) of the previa size: five teams fill A–E, seven A–G', () => {
    const five = seeding([], 5);
    expect(freeLetters(five)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(placeSeed(five, 'F', 1)).toEqual({ ok: false, error: 'Elige un lugar de la A a la E.' });
    expect(placeSeed(five, 'E', 1)).toEqual({ ok: true, value: [{ letter: 'E', slot: 1 }] });
    expect(placeSeed(seeding([], 7), 'G', 7)).toEqual({ ok: true, value: [{ letter: 'G', slot: 7 }] });
    expect(placeSeed(seeding([], 16), 'p', 16)).toEqual({ ok: true, value: [{ letter: 'P', slot: 16 }] });
    const four = seeding([{ letter: 'A', slot: 1 }, { letter: 'B', slot: 2 }, { letter: 'C', slot: 3 }, { letter: 'D', slot: 4 }], 5);
    expect(drawSeed(four, '', () => 0)).toEqual({ ok: true, value: [{ letter: 'E', slot: 5 }] });
    expect(seedingComplete({ ...four, seeds: [...four.seeds, { letter: 'E', slot: 5 }] })).toBe(true);
    expect(checkSeedingConfirm(seeding([{ letter: 'A', slot: 1 }], 5))).toEqual({ ok: false, error: 'Faltan lugares por llenar: B, C, D y E.' });
    const full = seeding([{ letter: 'A', slot: 1 }, { letter: 'B', slot: 2 }], 2);
    expect(drawSeed(full, '', () => 0)).toEqual({ ok: false, error: 'Los dos lugares ya tienen equipo.' });
  });

  it('tells each letter its fate from the bracket of the previa size', () => {
    // Six teams keep today's texts.
    expect(letterFateText('A', 6)).toBe('S1 · ronda 1 contra B');
    expect(letterFateText('E', 6)).toBe('S3 · bye: pasa directo a la ronda 2 y espera al ganador de S1 (A–B)');
    expect(letterFateText('F', 6)).toBe('S4 · bye: pasa directo a la ronda 2 y espera al ganador de S2 (C–D)');
    expect(letterFate('F', 6)).toEqual({ series: 'S4', bye: true, against: 'S2' });
    // Five teams: C waits for A–B, D and E meet in round 2.
    expect(letterFateText('C', 5)).toBe('S2 · bye: pasa directo a la ronda 2 y espera al ganador de S1 (A–B)');
    expect(letterFateText('D', 5)).toBe('S3 · bye: pasa directo a la ronda 2 contra E');
    expect(letterFate('E', 5)).toEqual({ series: 'S3', bye: true, against: 'D' });
    // Seven teams: G waits for A–B; two teams: the final.
    expect(letterFateText('G', 7)).toBe('S4 · bye: pasa directo a la ronda 2 y espera al ganador de S1 (A–B)');
    expect(letterFateText('F', 7)).toBe('S3 · ronda 1 contra E');
    expect(letterFateText('B', 2)).toBe('GF · gran final contra A');
  });

  it('only seeds a confirmed previa that is still a draft tournament', () => {
    expect(checkSeedingStage({ draftStatus: 'confirmed', format: 'draft_league' })).toEqual({ ok: true, value: true });
    expect(checkSeedingStage({ draftStatus: 'open', format: 'draft_league' })).toEqual({
      ok: false,
      error: 'Confirma la previa antes de sembrar el playoff.',
    });
    expect(checkSeedingStage({ draftStatus: 'confirmed', format: 'double_elimination' })).toEqual({
      ok: false,
      error: 'La siembra ya está confirmada: las llaves están generadas.',
    });
  });
});

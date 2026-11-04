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
  nextDraftSlot,
  parseDraftSettings,
  pendingAfterChange,
  teamName,
  type DraftPlayer,
  type DraftState,
} from '../src/domain/draft.js';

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
  it('draws at random among every team with room, the same team can win again', () => {
    const empty = state({ teams: 3 }, { picks: [] });
    expect(nextDraftSlot(empty, () => 0)).toBe(1);
    expect(nextDraftSlot(empty, () => 0.5)).toBe(2);
    expect(nextDraftSlot(empty, () => 0.99)).toBe(3);
    const afterA = { ...empty, picks: [{ slot: 1, playerId: 7, pickNumber: 1 }] };
    expect(nextDraftSlot(afterA, () => 0)).toBe(1);
  });

  it('never lands on a complete team', () => {
    // Team B is full: with three teams only A and C stay in the draw, whatever the random says.
    const bFull = state({ teams: 3 });
    expect(nextDraftSlot(bFull, () => 0)).toBe(1);
    expect(nextDraftSlot(bFull, () => 0.5)).toBe(3);
    expect(nextDraftSlot(bFull, () => 0.999)).toBe(3);
  });

  it('returns no slot when every team is complete', () => {
    const full = state({}, {
      picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }],
    });
    expect(nextDraftSlot(full, () => 0)).toBeNull();
  });

  it('skips the wheel when exactly one team still has room', () => {
    expect(directSlot(state())).toBe(1); // Team B is full, only Team A has room
    expect(directSlot(state({ teams: 3 }))).toBeNull(); // A and C have room: the wheel spins
    const full = state({}, { picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }] });
    expect(directSlot(full)).toBeNull();
  });
});

describe('the MMR cap', () => {
  it('flags the excess without blocking the pick', () => {
    const check = capCheck(state(), 1, P.find((p) => p.id === 23)!); // Team A 21 461 + Cristiano 6 500
    expect(check.total).toBe(21461 + 6500);
    expect(check.over).toBe(true);
    expect(check.excess).toBe(21461 + 6500 - 24000);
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
    expect(canSpin({ ...threeTeams, captains: [{ slot: 2, playerId: 2 }] })).toEqual({
      ok: false,
      error: 'Falta capitán en Team A, Team C: elígelos en la configuración.',
    });
    expect(canSpin(state({ status: 'confirmed' })).ok).toBe(false);
  });

  it('refuses a captain who is already a pick of any team', () => {
    // Kris (10) was picked by Team B.
    expect(checkCaptain(state({ teams: 3 }), 3, 10)).toEqual({
      ok: false,
      error: 'Kris ya fue elegido por Team B: no puede ser capitán.',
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
    expect(draftOverCap(state())).toEqual([{ slot: 2, excess: 6349 + 4940 + 4619 + 4150 + 4150 - 24000 }]);
    expect(draftOverCap(state({ mmrCap: 30000 }))).toEqual([]);
  });

  it('confirms an over-cap draft only after the review is ticked', () => {
    const complete = state({}, { picks: [...state().picks, { slot: 1, playerId: 14, pickNumber: 8 }] });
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
  // state(): Team B is full and Team A alone has room, so Team A's pending turn is a direct one.
  const direct = () => state({ pendingSlot: 1 });
  const bPick = () => direct().picks.find((pick) => pick.slot === 2)!;

  it('drops the direct turn when removing a player reopens another team, so the wheel has to spin', () => {
    const removed = bPick().playerId;
    const next = { teams: 2, captains: direct().captains, picks: direct().picks.filter((pick) => pick.playerId !== removed) };
    expect(pendingAfterChange(direct(), next)).toBeNull();
  });

  it('keeps the direct turn when the change leaves that team alone with room', () => {
    expect(pendingAfterChange(direct(), { teams: 2, captains: direct().captains, picks: direct().picks })).toBe(1);
  });

  it('keeps a spun turn when another team reopens (the wheel already chose it)', () => {
    const spun = state({ teams: 3, pendingSlot: 1 }, { captains: [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }, { slot: 3, playerId: 3 }] });
    const removed = spun.picks.find((pick) => pick.slot === 2)!.playerId;
    const next = { teams: 3, captains: spun.captains, picks: spun.picks.filter((pick) => pick.playerId !== removed) };
    expect(pendingAfterChange(spun, next)).toBe(1);
  });
});


describe('captainless teams (JD-S-001)', () => {
  const base = state();
  const withPicks = (picks: DraftState['picks'], captains: DraftState['captains']): DraftState => ({ ...base, captains, picks });

  it('refuses a pick for the pending team while it has no captain', () => {
    const s: DraftState = { ...withPicks([], [{ slot: 2, playerId: 2 }]), settings: { ...base.settings, pendingSlot: 1 } };
    expect(checkPick(s, 1, 3)).toEqual({ ok: false, error: 'Team A no tiene capitán: elígelo antes de asignar.' });
  });

  it('refuses a captain for a team whose picks already fill the roster', () => {
    const picks = [3, 4, 5, 6, 7].map((playerId, index) => ({ slot: 1, playerId, pickNumber: index + 1 }));
    const s = withPicks(picks, [{ slot: 2, playerId: 2 }]);
    const single = checkCaptain(s, 1, 8);
    expect(single.ok).toBe(false);
    if (!single.ok) expect(single.error).toContain('Team A ya tiene sus cinco jugadores');
    expect(checkCaptainSet(s, [{ slot: 1, playerId: 8 }, { slot: 2, playerId: 2 }]).ok).toBe(false);
  });

  it('refuses to confirm a team with more than five players', () => {
    const picks = [
      ...[3, 4, 5, 6, 7].map((playerId, index) => ({ slot: 1, playerId, pickNumber: index + 1 })),
      ...[8, 9, 10, 11].map((playerId, index) => ({ slot: 2, playerId, pickNumber: index + 6 })),
    ];
    const checked = canConfirmDraft(withPicks(picks, [{ slot: 1, playerId: 1 }, { slot: 2, playerId: 2 }]));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.error).toContain('Team A tiene 6 jugadores');
  });
});

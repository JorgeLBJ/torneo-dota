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
  nextDraftSlot,
  parseDraftSettings,
  roundAfterPick,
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
    wheelMode: 'repeat',
    status: 'open',
    round: 1,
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
    { slot: 1, playerId: 7, round: 1, pickNumber: 1 },
    { slot: 2, playerId: 8, round: 1, pickNumber: 2 },
    { slot: 1, playerId: 9, round: 1, pickNumber: 3 },
    { slot: 2, playerId: 10, round: 1, pickNumber: 4 },
    { slot: 1, playerId: 11, round: 1, pickNumber: 5 },
    { slot: 2, playerId: 12, round: 1, pickNumber: 6 },
    { slot: 2, playerId: 13, round: 1, pickNumber: 7 },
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
  it('in repeat mode can pick the same team while it has room', () => {
    expect(nextDraftSlot(state(), () => 0)).toBe(1);
    expect(nextDraftSlot(state({ teams: 3 }), () => 0.99)).toBe(3);
  });

  it('in round mode skips the teams that already picked in this round', () => {
    const onlyA = state({ wheelMode: 'round' }, { picks: [{ slot: 1, playerId: 7, round: 1, pickNumber: 1 }] });
    expect(nextDraftSlot(onlyA, () => 0)).toBe(2);
    const done = state({ wheelMode: 'round' }, { picks: [
      { slot: 1, playerId: 7, round: 1, pickNumber: 1 },
      { slot: 2, playerId: 8, round: 1, pickNumber: 2 },
    ] });
    expect(nextDraftSlot(done, () => 0)).toBeNull();
  });

  it('advances the round once every team with room picked in it', () => {
    const both = state({ wheelMode: 'round' }, { picks: [
      { slot: 1, playerId: 7, round: 1, pickNumber: 1 },
      { slot: 2, playerId: 8, round: 1, pickNumber: 2 },
    ] });
    expect(roundAfterPick(both)).toBe(2);
    expect(roundAfterPick(state({ wheelMode: 'repeat' }))).toBe(1);
  });

  it('in serpentine mode goes A, B, B, A, A, B…', () => {
    const snake = state({ wheelMode: 'serpentine' }, { picks: [] });
    const order: (number | null)[] = [];
    let current = snake;
    for (let pick = 1; pick <= 8; pick += 1) {
      const slot = nextDraftSlot(current);
      order.push(slot);
      if (slot === null) break;
      current = {
        ...current,
        picks: [...current.picks, { slot, playerId: 20 + pick, round: 1, pickNumber: pick }],
        participants: [...current.participants, player(20 + pick, `Pick ${pick}`, 3000)],
      };
    }
    expect(order).toEqual([1, 2, 2, 1, 1, 2, 2, 1]);
  });

  it('returns no slot when every team is complete', () => {
    const full = state({}, {
      picks: [...state().picks, { slot: 1, playerId: 14, round: 1, pickNumber: 8 }],
    });
    expect(nextDraftSlot(full, () => 0)).toBeNull();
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
  it('requires a valid team count, cap and wheel mode', () => {
    expect(parseDraftSettings({ teams: '6', mmrCap: '24000', wheelMode: 'repeat' }).ok).toBe(true);
    expect(parseDraftSettings({ teams: '1', mmrCap: '24000', wheelMode: 'repeat' }).ok).toBe(false);
    expect(parseDraftSettings({ teams: '6', mmrCap: '0', wheelMode: 'repeat' }).ok).toBe(false);
    expect(parseDraftSettings({ teams: '6', mmrCap: '24000', wheelMode: 'azar' }).ok).toBe(false);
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
    const complete = state({}, { picks: [...state().picks, { slot: 1, playerId: 14, round: 1, pickNumber: 8 }] });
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

  it('opens the next round before a spin with the same rule used after a pick', () => {
    const both = state({ wheelMode: 'round' }, { picks: [
      { slot: 1, playerId: 7, round: 1, pickNumber: 1 },
      { slot: 2, playerId: 8, round: 1, pickNumber: 2 },
    ] });
    expect(roundAfterPick(both)).toBe(2);
    const half = state({ wheelMode: 'round' }, { picks: [{ slot: 1, playerId: 7, round: 1, pickNumber: 1 }] });
    expect(roundAfterPick(half)).toBe(1);
  });
});

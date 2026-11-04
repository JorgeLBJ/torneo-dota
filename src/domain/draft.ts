import { fail, ok, type Checked } from '../checked.js';

/** Five players per team: the captain plus four picks. */
export const DRAFT_TEAM_SIZE = 5;
export const DRAFT_TEAMS_MIN = 2;
export const DRAFT_TEAMS_MAX = 16;
/** Default cap for NEW tournaments (L42); existing tournaments keep the cap they were saved with. */
export const DRAFT_CAP_DEFAULT = 24_200;
export const DRAFT_CAP_MIN = 1_000;
export const DRAFT_CAP_MAX = 100_000;

export type DraftStatus = 'open' | 'confirmed';

/**
 * `Team A`, `Team B`… for slots 1, 2…: the name the team gets in the tournament once the previa is confirmed.
 * The previa screens never show it (L42: the letters are reserved for the playoff); they use `teamLabel`.
 */
export const teamName = (slot: number): string => `Team ${String.fromCharCode(64 + slot)}`;

/** What the previa shows instead of the letter: the stakeholder assigns the letters later, for the playoff. */
export const TEAM_UNKNOWN = 'Team ?';

export interface DraftSettings {
  teams: number;
  mmrCap: number;
  status: DraftStatus;
  /** The team that must pick now, or null when the wheel has to spin. */
  pendingSlot: number | null;
  confirmedAt: string | null;
}

export interface DraftPlayer {
  id: number;
  name: string;
  region: string | null;
  mmr: number;
  roles: number[];
  dotaNick: string | null;
}

export interface DraftPick {
  slot: number;
  playerId: number;
  pickNumber: number;
}

/** A SALTAR move (S5): in reverse round `round`, team `slot` was sent to the end of the queue. */
export interface DraftSkip {
  round: number;
  slot: number;
}

export type DraftRoundKind = 'wheel' | 'reverse';

export interface DraftState {
  settings: DraftSettings;
  participants: DraftPlayer[];
  captains: { slot: number; playerId: number }[];
  picks: DraftPick[];
  /** SALTAR moves in the order they happened (the queue applies them in that order). */
  skips: DraftSkip[];
  /** The kind chosen for rounds 2..4 (L42); round 1 is always the wheel and is never stored. */
  roundKinds: { round: number; kind: DraftRoundKind }[];
}

export interface DraftTeam {
  slot: number;
  /** `Team A`…: only for the teams created on confirm. Screens show `label`. */
  name: string;
  captainId: number | null;
  /** The captain's name, or null while the team has none. */
  captain: string | null;
  /** The captain's name, or «Team ?» (L42). */
  label: string;
  /** Rounded average MMR of the current players, null with none (L42: the picker balances against it). */
  average: number | null;
  /** Captain first, then the picks in pick order. */
  players: DraftPlayer[];
  mmr: number;
  slotsLeft: number;
  /** True when the roster already has five players. */
  full: boolean;
}

const byId = (state: DraftState): Map<number, DraftPlayer> => new Map(state.participants.map((p) => [p.id, p]));

export function draftTeams(state: DraftState): DraftTeam[] {
  const players = byId(state);
  return Array.from({ length: state.settings.teams }, (_, index) => {
    const slot = index + 1;
    const captainId = state.captains.find((c) => c.slot === slot)?.playerId ?? null;
    const picked = state.picks
      .filter((pick) => pick.slot === slot)
      .sort((a, b) => a.pickNumber - b.pickNumber)
      .map((pick) => players.get(pick.playerId))
      .filter((player): player is DraftPlayer => player !== undefined);
    const captain = captainId === null ? undefined : players.get(captainId);
    const roster = [...(captain ? [captain] : []), ...picked];
    const mmr = roster.reduce((sum, player) => sum + player.mmr, 0);
    return {
      slot,
      name: teamName(slot),
      captainId,
      captain: captain?.name ?? null,
      label: captain?.name ?? TEAM_UNKNOWN,
      average: teamAverage({ mmr, players: roster }),
      players: roster,
      mmr,
      slotsLeft: Math.max(0, DRAFT_TEAM_SIZE - roster.length),
      full: roster.length >= DRAFT_TEAM_SIZE,
    };
  });
}

/** Total of the current players over their count, rounded; null with no players (shown as «—»). */
export function teamAverage(team: { mmr: number; players: readonly unknown[] }): number | null {
  return team.players.length === 0 ? null : Math.round(team.mmr / team.players.length);
}

/** How the previa names a team (L42): its captain, or «Team ?» while it has none. */
export function teamLabel(state: DraftState, slot: number): string {
  const captainId = state.captains.find((captain) => captain.slot === slot)?.playerId;
  return state.participants.find((player) => player.id === captainId)?.name ?? TEAM_UNKNOWN;
}

/** «el equipo de Narumi» for sentences where the bare captain name would read as the player. */
const teamPhrase = (state: DraftState, slot: number): string => {
  const label = teamLabel(state, slot);
  return label === TEAM_UNKNOWN ? TEAM_UNKNOWN : `el equipo de ${label}`;
};

/** Captains and picked players cannot be chosen again. */
export function assignedIds(state: DraftState): Set<number> {
  return new Set([...state.captains.map((c) => c.playerId), ...state.picks.map((p) => p.playerId)]);
}

/** Participants still to be assigned, in name order. */
export function draftFreePlayers(state: DraftState): DraftPlayer[] {
  const taken = assignedIds(state);
  return state.participants.filter((player) => !taken.has(player.id)).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** Teams that still need players. */
export function draftOpenSlots(state: DraftState): number[] {
  return draftTeams(state)
    .filter((team) => !team.full)
    .map((team) => team.slot);
}

/** Every team picks once per round, so a draft of teams of five has four rounds (captains are not picks). */
export const DRAFT_ROUNDS = DRAFT_TEAM_SIZE - 1;

/**
 * The kind of a round (L42): round 1 is always the wheel; any later round has the kind the organizer chose
 * for it, or null while nobody chose yet.
 */
export function roundKind(state: DraftState, round: number): DraftRoundKind | null {
  if (round <= 1) return 'wheel';
  return state.roundKinds.find((entry) => entry.round === round)?.kind ?? null;
}

/**
 * The round of a pick is derived, not stored: the k-th pick of a team (by pick number) belongs to round k.
 * Deriving it keeps undo and participant removal consistent without renumbering anything.
 */
function pickRounds(state: DraftState): { pick: DraftPick; round: number }[] {
  const seen = new Map<number, number>();
  return [...state.picks]
    .sort((a, b) => a.pickNumber - b.pickNumber)
    .map((pick) => {
      const round = (seen.get(pick.slot) ?? 0) + 1;
      seen.set(pick.slot, round);
      return { pick, round };
    });
}

/** Slots that picked in `round`, in the order they picked. */
function roundOrder(state: DraftState, round: number): number[] {
  return pickRounds(state)
    .filter((entry) => entry.round === round)
    .map((entry) => entry.pick.slot);
}

export interface DraftRound {
  number: number;
  total: number;
  /** Null while the organizer has not chosen the kind of this round (round 2 onwards). */
  kind: DraftRoundKind | null;
  /** Slots that already picked in this round, in order. */
  order: number[];
  /** Teams with room that have not picked in this round yet, by slot. */
  remaining: number[];
  /** Reverse rounds: `remaining` in the order they pick (SALTAR moves applied). Wheel rounds: empty. */
  queue: number[];
}

/**
 * The round being played: the lowest round some team with room has not picked in. A full team never takes
 * part, so a team filled ahead does not hold the others back. With every team full it reports the last round.
 */
export function draftRound(state: DraftState): DraftRound {
  const counts = new Map<number, number>();
  for (const pick of state.picks) counts.set(pick.slot, (counts.get(pick.slot) ?? 0) + 1);
  const open = draftOpenSlots(state);
  const lowest = Math.min(...open.map((slot) => (counts.get(slot) ?? 0) + 1));
  const number = open.length === 0 ? DRAFT_ROUNDS : Math.min(DRAFT_ROUNDS, lowest);
  const remaining = open.filter((slot) => (counts.get(slot) ?? 0) < number);
  // A round with a single team left has one possible order, so it is never asked: it reads as the wheel's
  // «last one picks without spinning». This only happens after removals or teams filled ahead.
  const kind = roundKind(state, number) ?? (remaining.length <= 1 ? 'wheel' : null);
  const order = roundOrder(state, number);
  if (kind !== 'reverse') return { number, total: DRAFT_ROUNDS, kind, order, remaining, queue: [] };
  // The last to pick in the previous round (whatever its kind) picks first here. A team missing from that order
  // (its pick there was removed with the participant) still gets its turn, after the others.
  const reversed = roundOrder(state, number - 1).reverse();
  let queue = [...reversed.filter((slot) => remaining.includes(slot)), ...remaining.filter((slot) => !reversed.includes(slot))];
  for (const skip of state.skips) {
    if (skip.round === number && queue.includes(skip.slot)) queue = [...queue.filter((slot) => slot !== skip.slot), skip.slot];
  }
  return { number, total: DRAFT_ROUNDS, kind, order, remaining, queue };
}

export interface DraftRoundSummary {
  number: number;
  /** Null while the round has no chosen kind («Por elegir modo» in the grid). */
  kind: DraftRoundKind | null;
  /** The picks of this round in order; `ordinal` is the place in the round (1 = first to pick). */
  picks: { slot: number; playerId: number; ordinal: number }[];
  /** Teams moved to the end of this round with SALTAR, in the order they were moved (no repeats). */
  skipped: number[];
}

/** Every round 1..total for the round grid. */
export function draftRounds(state: DraftState): DraftRoundSummary[] {
  const rounds = pickRounds(state);
  return Array.from({ length: DRAFT_ROUNDS }, (_, index) => {
    const number = index + 1;
    const skipped: number[] = [];
    for (const skip of state.skips) if (skip.round === number && !skipped.includes(skip.slot)) skipped.push(skip.slot);
    return {
      number,
      kind: roundKind(state, number),
      picks: rounds
        .filter((entry) => entry.round === number)
        .map((entry, place) => ({ slot: entry.pick.slot, playerId: entry.pick.playerId, ordinal: place + 1 })),
      skipped,
    };
  });
}

/**
 * The SALTAR moves that still apply: a move recorded for a round past the current one belongs to a round that
 * an undo or a removal stepped back from, so replaying it later would move a team nobody chose to move.
 */
export function liveSkips(state: DraftState): DraftSkip[] {
  const current = draftRound(state).number;
  return state.skips.filter((skip) => skip.round <= current);
}

/**
 * The turn that needs no wheel: the head of the queue in a reverse round, or the only team left in a wheel
 * round. Null when the wheel has to spin (or every team is complete).
 */
export function directSlot(state: DraftState): number | null {
  const round = draftRound(state);
  // No kind chosen yet: nobody has a turn until the organizer picks ruleta or inversa.
  if (round.remaining.length === 0 || round.kind === null) return null;
  if (round.kind === 'reverse') return round.queue[0] ?? null;
  return round.remaining.length === 1 ? round.remaining[0]! : null;
}

/**
 * Who picks next. Without a direct turn it is the wheel: pure chance among the teams with room that have not
 * picked in this round, so nobody wins twice in one round. `random` is injected so tests can pin the outcome
 * and is never called for a direct turn. Null when every team is full.
 */
export function nextDraftSlot(state: DraftState, random: () => number = Math.random): number | null {
  const direct = directSlot(state);
  if (direct !== null) return direct;
  const { remaining, kind } = draftRound(state);
  if (remaining.length === 0 || kind !== 'wheel') return null;
  return remaining[Math.min(remaining.length - 1, Math.floor(random() * remaining.length))] ?? null;
}

export interface CapCheck {
  team: number;
  player: number;
  cap: number;
  over: boolean;
  excess: number;
  total: number;
}

export function capCheck(state: DraftState, slot: number, player: DraftPlayer): CapCheck {
  const team = draftTeams(state).find((candidate) => candidate.slot === slot);
  const total = (team?.mmr ?? 0) + player.mmr;
  const cap = state.settings.mmrCap;
  return { team: slot, player: player.id, cap, over: total > cap, excess: Math.max(0, total - cap), total };
}

export interface MissingSlots {
  slot: number;
  missing: number;
}

/** A team can be confirmed only with five players; this lists what is missing. */
export function draftMissing(state: DraftState): MissingSlots[] {
  return draftTeams(state)
    .filter((team) => !team.full)
    .map((team) => ({ slot: team.slot, missing: team.slotsLeft }));
}

export function canConfirmDraft(state: DraftState): Checked<true> {
  const missing = draftMissing(state);
  if (state.settings.status !== 'open') return fail('La previa ya está confirmada.');
  // A roster past five would become a real team with an extra player: it has to be fixed before confirming.
  const oversized = draftTeams(state).find((team) => team.players.length > DRAFT_TEAM_SIZE);
  if (oversized) {
    const who = teamPhrase(state, oversized.slot);
    return fail(`${who.charAt(0).toUpperCase()}${who.slice(1)} tiene ${oversized.players.length} jugadores: deshaz elecciones hasta dejar ${DRAFT_TEAM_SIZE}.`);
  }
  if (missing.length > 0) {
    const detail = missing.map((m) => `${teamLabel(state, m.slot)}: falta${m.missing === 1 ? '' : 'n'} ${m.missing}`).join(' · ');
    return fail(`Faltan jugadores para confirmar: ${detail}.`);
  }
  return ok(true);
}

/** Teams whose roster already passes the cap, with by how much (the review screen lists them). */
export function draftOverCap(state: DraftState): { slot: number; excess: number }[] {
  const cap = state.settings.mmrCap;
  return draftTeams(state)
    .filter((team) => team.mmr > cap)
    .map((team) => ({ slot: team.slot, excess: team.mmr - cap }));
}

export const OVER_CAP_REVIEW_REQUIRED = 'Marca «Revisé los equipos sobre el tope» para confirmar.';

/**
 * The confirmation from the review screen: rosters must be complete, and an over-cap pick (accepted on the
 * spot, S4) has to be acknowledged once more before the teams become real.
 */
export function checkConfirmReview(state: DraftState, reviewed: boolean): Checked<true> {
  const complete = canConfirmDraft(state);
  if (!complete.ok) return complete;
  if (draftOverCap(state).length > 0 && !reviewed) return fail(OVER_CAP_REVIEW_REQUIRED);
  return ok(true);
}

/** Settings validation shared by creation and the configuration form. */
export function parseDraftSettings(input: { teams: string; mmrCap: string }): Checked<Pick<DraftSettings, 'teams' | 'mmrCap'>> {
  const teams = Number(input.teams);
  if (!Number.isInteger(teams) || teams < DRAFT_TEAMS_MIN || teams > DRAFT_TEAMS_MAX) {
    return fail(`Elige entre ${DRAFT_TEAMS_MIN} y ${DRAFT_TEAMS_MAX} equipos.`);
  }
  const mmrCap = Number(input.mmrCap);
  if (!Number.isInteger(mmrCap) || mmrCap < DRAFT_CAP_MIN || mmrCap > DRAFT_CAP_MAX) {
    return fail(`El tope de MMR debe ser un número entero entre ${DRAFT_CAP_MIN} y ${DRAFT_CAP_MAX}.`);
  }
  return ok({ teams, mmrCap });
}

/** A participant can join only with an MMR: without it there is no cap to respect. */
export function canJoinDraft(player: { mmr: number | null }): Checked<true> {
  return player.mmr === null ? fail('Ese jugador no tiene MMR: regístralo en la bolsa antes de añadirlo.') : ok(true);
}

/**
 * A captain must be one of the participants, cannot lead two teams and cannot be someone a team already
 * picked: the captain is part of its team, so a picked captain would count in two rosters.
 */
export function checkCaptain(state: DraftState, slot: number, playerId: number | null): Checked<number | null> {
  if (playerId === null) return ok(null);
  const player = state.participants.find((p) => p.id === playerId);
  if (!player) return fail('Elige un capitán de la lista de participantes.');
  const pick = state.picks.find((p) => p.playerId === playerId);
  if (pick) return fail(`${player.name} ya fue elegido por ${teamPhrase(state, pick.slot)}: no puede ser capitán.`);
  const owner = state.captains.find((c) => c.playerId === playerId && c.slot !== slot);
  if (owner) return fail('Ese jugador ya es capitán de otro equipo.');
  // The captain counts in the roster: a team whose picks already fill it would end with six players.
  if (state.picks.filter((p) => p.slot === slot).length >= DRAFT_TEAM_SIZE) {
    return fail('Ese equipo ya tiene sus cinco jugadores: no puede sumar un capitán.');
  }
  return ok(playerId);
}

/**
 * Validates a whole captains form. The submission replaces the stored captains, so it is checked against
 * itself: swapping two captains in one save is legal, choosing the same player twice is not.
 */
export function checkCaptainSet(
  state: DraftState,
  entries: { slot: number; playerId: number | null }[],
): Checked<{ slot: number; playerId: number }[]> {
  const chosen = entries.filter((entry): entry is { slot: number; playerId: number } => entry.playerId !== null);
  const seen = new Set<number>();
  for (const entry of chosen) {
    if (seen.has(entry.playerId)) {
      const name = state.participants.find((p) => p.id === entry.playerId)?.name ?? 'ese jugador';
      return fail(`Elegiste a ${name} como capitán de dos equipos.`);
    }
    seen.add(entry.playerId);
  }
  const submitted: DraftState = { ...state, captains: chosen };
  for (const entry of chosen) {
    const checked = checkCaptain(submitted, entry.slot, entry.playerId);
    if (!checked.ok) return checked;
  }
  return ok(chosen);
}

/** Once confirmed, the teams exist in the tournament: every previa change goes through «Reabrir previa». */
export function checkDraftOpen(state: DraftState): Checked<true> {
  return state.settings.status === 'open' ? ok(true) : fail('La previa está confirmada: reábrela para hacer cambios.');
}

/** The wheel only spins when the draft is open and every team has its captain (the captain is who picks). */
export function canSpin(state: DraftState): Checked<true> {
  const open = checkDraftOpen(state);
  if (!open.ok) return open;
  // A team without captain has no name to show (the letters are reserved, L42), so the message counts them.
  const missing = draftTeams(state).filter((team) => team.captainId === null).length;
  if (missing === 1) return fail('Falta 1 capitán: elígelo en la configuración.');
  if (missing > 1) return fail(`Faltan ${missing} capitanes: elígelos en la configuración.`);
  return ok(true);
}

/**
 * The pending turn after an assign, undo or SALTAR: the direct slot (S5), but only while every team has its
 * captain. A captainless team never gets a turn, so no picks pile up before its captain arrives (JD-S-001).
 */
export function directTurn(state: DraftState): number | null {
  return canSpin(state).ok ? directSlot(state) : null;
}

export interface DraftReadiness {
  /** True when there are exactly teams × 5 participants; anything else is a warning, never a block. */
  participantsOk: boolean;
  participants: number;
  needed: number;
  /** Slots (1-based) that still have no captain. */
  captainsMissing: number[];
  /** The cap never blocks (S4): it is listed so the checklist reads the same on every screen. */
  capOk: true;
  /** Same answer as `canSpin(state).ok`. */
  canSpin: boolean;
}

/** The configuration checklist (S11): what is ready and whether «Abrir la ruleta» is enabled. */
export function draftReadiness(state: DraftState): DraftReadiness {
  const needed = state.settings.teams * DRAFT_TEAM_SIZE;
  return {
    participantsOk: state.participants.length === needed,
    participants: state.participants.length,
    needed,
    captainsMissing: draftTeams(state)
      .filter((team) => team.captainId === null)
      .map((team) => team.slot),
    capOk: true,
    canSpin: canSpin(state).ok,
  };
}

/**
 * The pending turn after a roster change (captains, team count, a removed participant). A spun turn stays
 * while its team keeps its captain and is still to pick in the same wheel round: the wheel already chose it
 * fairly. Anything else is recomputed as a direct turn (the queue head of a reverse round, the last team of a
 * wheel round) or dropped so the wheel spins again.
 */
export function pendingAfterChange(
  state: DraftState,
  next: {
    teams: number;
    captains: { slot: number; playerId: number }[];
    picks?: DraftPick[];
    skips?: DraftSkip[];
    roundKinds?: DraftState['roundKinds'];
  },
): number | null {
  const changed: DraftState = {
    ...state,
    settings: { ...state.settings, teams: next.teams },
    captains: next.captains,
    picks: next.picks ?? state.picks,
    skips: next.skips ?? state.skips,
    roundKinds: next.roundKinds ?? state.roundKinds,
  };
  const pending = state.settings.pendingSlot;
  if (pending !== null && pending <= next.teams && pending !== directSlot(state)) {
    const before = state.captains.find((c) => c.slot === pending)?.playerId ?? null;
    const after = next.captains.find((c) => c.slot === pending)?.playerId ?? null;
    const was = draftRound(state);
    const now = draftRound(changed);
    const sameRound = now.kind === 'wheel' && now.number === was.number && now.remaining.includes(pending);
    if (before !== null && before === after && sameRound) return pending;
  }
  return directTurn(changed);
}

export const SKIP_WORD = 'SALTAR';

/**
 * The contingency of a reverse round (S5): the current team goes to the end of that round's queue and keeps
 * its pick. Only the head of a reverse queue can be moved, and never the last team of the round (it would be
 * moved behind itself). The typed word is checked last so a refusal explains the real reason first.
 */
export function checkSkip(state: DraftState, typed: string): Checked<DraftSkip> {
  const open = checkDraftOpen(state);
  if (!open.ok) return open;
  const round = draftRound(state);
  if (round.kind !== 'reverse') return fail('Solo se puede saltar en una ronda inversa.');
  const pending = state.settings.pendingSlot;
  if (pending === null || round.queue[0] !== pending) return fail('No hay un turno pendiente.');
  if (round.queue.length < 2) return fail('Es el último de la ronda: no hay a quién pasarle el turno.');
  if (typed.trim().toUpperCase() !== SKIP_WORD) return fail('Escribe SALTAR para pasar el turno al final.');
  return ok({ round: round.number, slot: pending });
}

/** A pick has to be a free participant of the pool and go to the team that won the wheel. */
export function checkPick(state: DraftState, slot: number, playerId: number): Checked<DraftPlayer> {
  if (state.settings.pendingSlot === null) return fail('Primero gira la ruleta para saber qué equipo elige.');
  if (state.settings.pendingSlot !== slot) return fail(`Ahora elige ${teamLabel(state, state.settings.pendingSlot)}.`);
  const team = draftTeams(state).find((candidate) => candidate.slot === slot);
  if (!team || team.full) return fail(`${team?.label ?? TEAM_UNKNOWN} ya tiene sus cinco jugadores.`);
  // The captain is who picks; picks taken without one would overflow the roster once a captain is set.
  if (team.captainId === null) return fail('Ese equipo no tiene capitán: elígelo antes de asignar.');
  const player = state.participants.find((p) => p.id === playerId);
  if (!player) return fail('Ese jugador no está entre los participantes.');
  if (assignedIds(state).has(playerId)) return fail(`${player.name} ya está en un equipo.`);
  return ok(player);
}

// ---------------------------------------------------------------------------------------------------------
// Round kinds chosen per round and invalidating a whole round (L42, T23).

/** Rounds (by derived round number) that have at least one pick. */
function roundsWithPicks(state: DraftState): Set<number> {
  return new Set(pickRounds(state).map((entry) => entry.round));
}

/**
 * The choice of «ruleta» or «inversa» for the current round. Round 1 is always the wheel; any later round can
 * be chosen, and changed (the organizer's «retroceder»), only while it has no picks: after the first pick the
 * order already depends on it.
 */
export function checkRoundKind(state: DraftState, value: string): Checked<{ round: number; kind: DraftRoundKind }> {
  const open = checkDraftOpen(state);
  if (!open.ok) return open;
  const typed = value.trim().toLowerCase();
  const kind: DraftRoundKind | null = typed === 'ruleta' ? 'wheel' : typed === 'inversa' ? 'reverse' : null;
  if (kind === null) return fail('Elige «ruleta» o «inversa».');
  const round = draftRound(state);
  if (round.number <= 1) return fail('La ronda 1 siempre es con ruleta.');
  if (draftOpenSlots(state).length === 0) return fail('Todos los equipos están completos.');
  if (round.order.length > 0) return fail(`La ronda ${round.number} ya empezó: su modo queda fijo. Invalida la ronda para cambiarlo.`);
  return ok({ round: round.number, kind });
}

/**
 * Stored choices that no longer belong to a played round: rounds past the first left without picks (after an
 * undo, a removal or an invalidated round). The next time that round comes, the organizer is asked again.
 */
export function staleRoundKinds(state: DraftState): number[] {
  const played = roundsWithPicks(state);
  return state.roundKinds
    .filter((entry) => entry.round > 1 && !played.has(entry.round))
    .map((entry) => entry.round)
    .sort((a, b) => a - b);
}

/**
 * The only round that can be invalidated: the most recent one with picks, i.e. the current round when it has
 * picks, otherwise the last completed one (L42: never an earlier round). Null when nothing was picked.
 */
export function roundToInvalidate(state: DraftState): number | null {
  const round = draftRound(state);
  if (round.order.length > 0) return round.number;
  const previous = round.number - 1;
  return previous >= 1 && roundsWithPicks(state).has(previous) ? previous : null;
}

export const invalidateRoundWord = (round: number): string => `INVALIDAR RONDA ${round}`;

/**
 * Invalidating a whole round deletes its picks (they go back to the free list), its SALTAR moves and its kind.
 * The typed text names the round, so the organizer confirms the round they mean and no other.
 */
export function checkInvalidateRound(state: DraftState, typed: string): Checked<{ round: number; pickNumbers: number[] }> {
  const open = checkDraftOpen(state);
  if (!open.ok) return open;
  const round = roundToInvalidate(state);
  if (round === null) return fail('No hay elecciones que invalidar.');
  if (typed.trim().replace(/\s+/g, ' ').toUpperCase() !== invalidateRoundWord(round)) {
    return fail(`Escribe ${invalidateRoundWord(round)} para confirmar.`);
  }
  const pickNumbers = pickRounds(state)
    .filter((entry) => entry.round === round)
    .map((entry) => entry.pick.pickNumber);
  return ok({ round, pickNumbers });
}

/** The picks of a round as the dialog lists them: who goes back to the free list. */
export function roundPicks(state: DraftState, round: number): { slot: number; player: DraftPlayer }[] {
  const players = byId(state);
  return pickRounds(state)
    .filter((entry) => entry.round === round)
    .map((entry) => ({ slot: entry.pick.slot, player: players.get(entry.pick.playerId) }))
    .filter((entry): entry is { slot: number; player: DraftPlayer } => entry.player !== undefined);
}

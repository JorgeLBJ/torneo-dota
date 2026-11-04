import { fail, ok, type Checked } from '../checked.js';

/** Five players per team: the captain plus four picks. */
export const DRAFT_TEAM_SIZE = 5;
export const DRAFT_TEAMS_MIN = 2;
export const DRAFT_TEAMS_MAX = 16;
export const DRAFT_CAP_DEFAULT = 24_000;
export const DRAFT_CAP_MIN = 1_000;
export const DRAFT_CAP_MAX = 100_000;

export type DraftStatus = 'open' | 'confirmed';

/** `Team A`, `Team B`… for slots 1, 2… (the names stay fixed during the previa). */
export const teamName = (slot: number): string => `Team ${String.fromCharCode(64 + slot)}`;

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

export interface DraftState {
  settings: DraftSettings;
  participants: DraftPlayer[];
  captains: { slot: number; playerId: number }[];
  picks: DraftPick[];
}

export interface DraftTeam {
  slot: number;
  name: string;
  captainId: number | null;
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
    return {
      slot,
      name: teamName(slot),
      captainId,
      players: roster,
      mmr: roster.reduce((sum, player) => sum + player.mmr, 0),
      slotsLeft: Math.max(0, DRAFT_TEAM_SIZE - roster.length),
      full: roster.length >= DRAFT_TEAM_SIZE,
    };
  });
}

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

/**
 * Who picks next: pure chance among the teams that still have room (S5). The same team can win again and a
 * complete team never wins. `random` is injected so tests can pin the outcome. Null when every team is full.
 */
export function nextDraftSlot(state: DraftState, random: () => number = Math.random): number | null {
  const open = draftOpenSlots(state);
  if (open.length === 0) return null;
  return open[Math.min(open.length - 1, Math.floor(random() * open.length))] ?? null;
}

/**
 * When exactly one team still has room the wheel would have a single outcome, so it is skipped: that team
 * picks one player after another until it is full. Returns that team, or null when the wheel is needed (or
 * every team is complete).
 */
export function directSlot(state: DraftState): number | null {
  const open = draftOpenSlots(state);
  return open.length === 1 ? open[0]! : null;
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
    return fail(`${oversized.name} tiene ${oversized.players.length} jugadores: deshaz elecciones hasta dejar ${DRAFT_TEAM_SIZE}.`);
  }
  if (missing.length > 0) {
    const detail = missing.map((m) => `${teamName(m.slot)}: falta${m.missing === 1 ? '' : 'n'} ${m.missing}`).join(' · ');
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
  if (pick) return fail(`${player.name} ya fue elegido por ${teamName(pick.slot)}: no puede ser capitán.`);
  const owner = state.captains.find((c) => c.playerId === playerId && c.slot !== slot);
  if (owner) return fail(`Ese jugador ya es capitán de ${teamName(owner.slot)}.`);
  // The captain counts in the roster: a team whose picks already fill it would end with six players.
  if (state.picks.filter((p) => p.slot === slot).length >= DRAFT_TEAM_SIZE) {
    return fail(`${teamName(slot)} ya tiene sus cinco jugadores: no puede sumar un capitán.`);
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
  const missing = draftTeams(state).filter((team) => team.captainId === null);
  if (missing.length > 0) {
    return fail(`Falta capitán en ${missing.map((team) => team.name).join(', ')}: elígelos en la configuración.`);
  }
  return ok(true);
}

/**
 * The turn a roster change leaves behind without spinning: the direct slot (S5), but only while every team
 * has its captain. A captainless team never gets a turn, so no picks pile up before its captain arrives.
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
 * A pending turn only makes sense for a team that still exists and keeps the captain it had when the wheel
 * stopped; otherwise the turn is dropped and the wheel spins again.
 */
export function pendingAfterChange(
  state: DraftState,
  next: { teams: number; captains: { slot: number; playerId: number }[]; picks?: DraftPick[] },
): number | null {
  const pending = state.settings.pendingSlot;
  if (pending === null || pending > next.teams) return null;
  const before = state.captains.find((c) => c.slot === pending)?.playerId ?? null;
  const after = next.captains.find((c) => c.slot === pending)?.playerId ?? null;
  if (before === null || before !== after) return null;
  // A direct turn exists only because one team alone had room; if the change reopens another team the
  // wheel has to decide again. A spun turn stays: the wheel already chose that team fairly.
  if (pending === directSlot(state)) {
    const changed: DraftState = { ...state, settings: { ...state.settings, teams: next.teams }, captains: next.captains, picks: next.picks ?? state.picks };
    return directTurn(changed) === pending ? pending : null;
  }
  return pending;
}

/** A pick has to be a free participant of the pool and go to the team that won the wheel. */
export function checkPick(state: DraftState, slot: number, playerId: number): Checked<DraftPlayer> {
  if (state.settings.pendingSlot === null) return fail('Primero gira la ruleta para saber qué equipo elige.');
  if (state.settings.pendingSlot !== slot) return fail(`Ahora elige ${teamName(state.settings.pendingSlot)}.`);
  const team = draftTeams(state).find((candidate) => candidate.slot === slot);
  if (!team || team.full) return fail(`${teamName(slot)} ya tiene sus cinco jugadores.`);
  // The captain is who picks; picks taken without one would overflow the roster once a captain is set.
  if (team.captainId === null) return fail(`${teamName(slot)} no tiene capitán: elígelo antes de asignar.`);
  const player = state.participants.find((p) => p.id === playerId);
  if (!player) return fail('Ese jugador no está entre los participantes.');
  if (assignedIds(state).has(playerId)) return fail(`${player.name} ya está en un equipo.`);
  return ok(player);
}

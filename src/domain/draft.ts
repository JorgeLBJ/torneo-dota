import { fail, ok, type Checked } from '../checked.js';

/** Five players per team: the captain plus four picks. */
export const DRAFT_TEAM_SIZE = 5;
export const DRAFT_TEAMS_MIN = 2;
export const DRAFT_TEAMS_MAX = 16;
export const DRAFT_CAP_DEFAULT = 24_000;
export const DRAFT_CAP_MIN = 1_000;
export const DRAFT_CAP_MAX = 100_000;

export type WheelMode = 'repeat' | 'round' | 'serpentine';

export const WHEEL_MODES: readonly { key: WheelMode; label: string; description: string }[] = [
  {
    key: 'repeat',
    label: 'Puede repetirse',
    description: 'El que sale elige; se vuelve a girar entre todos los que tengan cupo, aunque repita.',
  },
  {
    key: 'round',
    label: 'Una vez por ronda',
    description: 'Nadie repite hasta que todos los que tienen cupo hayan elegido una vez.',
  },
  {
    key: 'serpentine',
    label: 'Serpentina fija',
    description: 'Sin azar: A, B, C… y de vuelta en el otro sentido.',
  },
];

export const isWheelMode = (value: string): value is WheelMode => WHEEL_MODES.some((mode) => mode.key === value);

export type DraftStatus = 'open' | 'confirmed';

/** `Team A`, `Team B`… for slots 1, 2… (the names stay fixed during the previa). */
export const teamName = (slot: number): string => `Team ${String.fromCharCode(64 + slot)}`;

export interface DraftSettings {
  teams: number;
  mmrCap: number;
  wheelMode: WheelMode;
  status: DraftStatus;
  round: number;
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
  round: number;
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

/** In round mode, teams that already picked in the current round are skipped. */
function pickedThisRound(state: DraftState): Set<number> {
  return new Set(state.picks.filter((pick) => pick.round === state.settings.round).map((pick) => pick.slot));
}

/** The order a serpentine draft follows, ignoring teams that are already full. */
function serpentineSlot(state: DraftState, pickIndex: number): number | null {
  const teams = state.settings.teams;
  for (let step = 0; step < teams * (DRAFT_TEAM_SIZE * 2 + 1); step += 1) {
    const position = (pickIndex + step) % (teams * 2);
    const slot = position < teams ? position + 1 : teams * 2 - position;
    if (draftOpenSlots(state).includes(slot)) return slot;
  }
  return null;
}

/**
 * Who picks next. `repeat` and `round` use the injected random (tests pass a fixed one); `serpentine` is
 * deterministic. Returns null when every team is complete.
 */
export function nextDraftSlot(state: DraftState, random: () => number = Math.random): number | null {
  const open = draftOpenSlots(state);
  if (open.length === 0) return null;
  if (state.settings.wheelMode === 'serpentine') return serpentineSlot(state, state.picks.length);
  if (state.settings.wheelMode === 'round') {
    const done = pickedThisRound(state);
    const waiting = open.filter((slot) => !done.has(slot));
    if (waiting.length === 0) return null;
    return waiting[Math.min(waiting.length - 1, Math.floor(random() * waiting.length))] ?? null;
  }
  return open[Math.min(open.length - 1, Math.floor(random() * open.length))] ?? null;
}

/**
 * The round the next turn belongs to: `round` mode moves on once every team with capacity picked in the
 * current one. The same rule runs after a pick and before a spin (a database repaired by hand may have
 * finished a round without the pick that should have advanced it).
 */
export function roundAfterPick(state: DraftState): number {
  if (state.settings.wheelMode !== 'round') return state.settings.round;
  const open = draftOpenSlots(state);
  const done = pickedThisRound(state);
  const everyonePicked = open.length > 0 && open.every((slot) => done.has(slot));
  return everyonePicked ? state.settings.round + 1 : state.settings.round;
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
  if (missing.length > 0) {
    const detail = missing.map((m) => `${teamName(m.slot)}: falta${m.missing === 1 ? '' : 'n'} ${m.missing}`).join(' · ');
    return fail(`Faltan jugadores para confirmar: ${detail}.`);
  }
  return ok(true);
}

/** Settings validation shared by creation and the configuration form. */
export function parseDraftSettings(input: { teams: string; mmrCap: string; wheelMode: string }): Checked<Pick<DraftSettings, 'teams' | 'mmrCap' | 'wheelMode'>> {
  const teams = Number(input.teams);
  if (!Number.isInteger(teams) || teams < DRAFT_TEAMS_MIN || teams > DRAFT_TEAMS_MAX) {
    return fail(`Elige entre ${DRAFT_TEAMS_MIN} y ${DRAFT_TEAMS_MAX} equipos.`);
  }
  const mmrCap = Number(input.mmrCap);
  if (!Number.isInteger(mmrCap) || mmrCap < DRAFT_CAP_MIN || mmrCap > DRAFT_CAP_MAX) {
    return fail(`El tope de MMR debe ser un número entero entre ${DRAFT_CAP_MIN} y ${DRAFT_CAP_MAX}.`);
  }
  if (!isWheelMode(input.wheelMode)) return fail('Elige un modo de ruleta válido.');
  return ok({ teams, mmrCap, wheelMode: input.wheelMode });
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
 * A pending turn only makes sense for a team that still exists and keeps the captain it had when the wheel
 * stopped; otherwise the turn is dropped and the wheel spins again.
 */
export function pendingAfterChange(state: DraftState, next: { teams: number; captains: { slot: number; playerId: number }[] }): number | null {
  const pending = state.settings.pendingSlot;
  if (pending === null || pending > next.teams) return null;
  const before = state.captains.find((c) => c.slot === pending)?.playerId ?? null;
  const after = next.captains.find((c) => c.slot === pending)?.playerId ?? null;
  return before !== null && before === after ? pending : null;
}

/** A pick has to be a free participant of the pool and go to the team that won the wheel. */
export function checkPick(state: DraftState, slot: number, playerId: number): Checked<DraftPlayer> {
  if (state.settings.pendingSlot === null) return fail('Primero gira la ruleta para saber qué equipo elige.');
  if (state.settings.pendingSlot !== slot) return fail(`Ahora elige ${teamName(state.settings.pendingSlot)}.`);
  const team = draftTeams(state).find((candidate) => candidate.slot === slot);
  if (!team || team.full) return fail(`${teamName(slot)} ya tiene sus cinco jugadores.`);
  const player = state.participants.find((p) => p.id === playerId);
  if (!player) return fail('Ese jugador no está entre los participantes.');
  if (assignedIds(state).has(playerId)) return fail(`${player.name} ya está en un equipo.`);
  return ok(player);
}

import { fail, ok, type Checked } from '../checked.js';
import type { PoolPlayer, RegistrationRow, Repository, Tournament } from '../db/repository.js';
import { canJoinDraft } from '../domain/draft.js';
import { isPending, warningsOf, type ReviewWarning } from '../domain/payment-review.js';
import {
  currencyOf,
  DECIDES_FROM,
  feeOf,
  isFree,
  MESSAGE_MAX,
  type PayMethod,
  type Refund,
  type RegistrationState,
} from '../domain/registrations.js';
import { removeFromPrevia } from './previa.js';
import { signupStatus } from './state.js';

// Everything that changes a registration. Each function is one transaction that reads the current state first, so two
// admins (or a player and an admin) acting at once cannot both succeed on the same step.

const MOVED = 'Este pago ya cambió de estado. Mira cómo quedó antes de seguir.';
const DAY_MS = 24 * 60 * 60_000;

/** What a player sends from the web. */
export interface Payment {
  method: PayMethod;
  amount: number;
  operation: string | null;
  /** The processed screenshot (WebP). */
  proof: Uint8Array;
}

/** What a player sends to register: the MMR they have now and the payment, null in a tournament without cost. */
export interface SignUp {
  mmr: number;
  roles: number[];
  payment: Payment | null;
}

/** Where the registration left the player: what the screens tell the admin. */
export interface Decision {
  registration: RegistrationRow;
  /** Confirming: the player joined the open previa. Cancelling: they left it, or their team. */
  moved: boolean;
  /** Cancelling after the previa was confirmed: the drawn team keeps them until the admin changes it. */
  keptInTeam: boolean;
}

/** The registration, only while it is in a state the decision starts from. */
function current(repo: Repository, id: number, decision: keyof typeof DECIDES_FROM): Checked<RegistrationRow> {
  const registration = repo.getRegistration(id);
  const from: readonly RegistrationState[] = DECIDES_FROM[decision];
  return registration && from.includes(registration.state) ? ok(registration) : fail(MOVED);
}

function checkMessage(raw: string, missing: string): Checked<string> {
  const message = raw.trim();
  if (message === '') return fail(missing);
  return message.length <= MESSAGE_MAX ? ok(message) : fail(`El mensaje admite hasta ${MESSAGE_MAX} caracteres.`);
}

/** A confirmed player is available to the tournament at once: in the previa while it is open, or for its teams. */
function joinTournament(repo: Repository, tournamentId: number, playerId: number): boolean {
  const state = repo.getDraftState(tournamentId);
  const player = repo.getPoolPlayer(playerId);
  if (!state || state.settings.status !== 'open' || !player || !canJoinDraft(player).ok) return false;
  if (!state.participants.some((participant) => participant.id === playerId)) repo.addDraftParticipant(tournamentId, playerId);
  return true;
}

function leaveTournament(repo: Repository, tournamentId: number, playerId: number): Pick<Decision, 'moved' | 'keptInTeam'> {
  const state = repo.getDraftState(tournamentId);
  if (state?.participants.some((participant) => participant.id === playerId)) {
    if (state.settings.status !== 'open') {
      const drawn = state.captains.some((captain) => captain.playerId === playerId) || state.picks.some((pick) => pick.playerId === playerId);
      return { moved: false, keptInTeam: drawn };
    }
    removeFromPrevia(repo, tournamentId, state, playerId);
    return { moved: true, keptInTeam: false };
  }
  const team = repo.listTeamPlayers(tournamentId).find((member) => member.playerId === playerId);
  if (!team) return { moved: false, keptInTeam: false };
  repo.removeTeamPlayer(tournamentId, playerId);
  if (team.captain) repo.updateTeam(team.teamId, { captain: null });
  return { moved: true, keptInTeam: false };
}

/** Why the player cannot register now, or ok. A tournament without cost takes no payment, and one with cost needs it. */
export function checkCanRegister(repo: Repository, tournament: Tournament, playerId: number, now: Date): Checked<true> {
  const status = signupStatus(repo, tournament, now);
  if (status === 'completa') return fail('Los cupos están completos: no puedes inscribirte ahora.');
  if (status !== 'abierta') return fail('Las inscripciones están cerradas.');
  return repo.getLiveRegistration(tournament.id, playerId) ? fail('Ya tienes una inscripción en este torneo.') : ok(true);
}

/** The player's request, with their MMR and roles of today. Whatever was corroborated for an earlier tournament, their MMR has to be corroborated for this one. */
export function submitRegistration(repo: Repository, tournamentId: number, playerId: number, { mmr, roles, payment }: SignUp, now: Date): Checked<RegistrationRow> {
  const sent = (id: number): Checked<RegistrationRow> => {
    repo.logRegistrationEvent(id, 'enviado', { message: `Indicó ${mmr.toLocaleString('es-PE')} MMR.` });
    repo.updatePoolPlayer(playerId, { ...repo.askMmrCheck(playerId, mmr), roles });
    return ok(repo.getRegistration(id)!);
  };
  return repo.transaction(() => {
    // Read again inside the transaction: the price or the places may have changed since the page was opened.
    const tournament = repo.getTournamentById(tournamentId);
    if (!tournament) return fail('Ese torneo ya no existe.');
    const allowed = checkCanRegister(repo, tournament, playerId, now);
    if (!allowed.ok) return allowed;
    if (!payment) {
      if (!isFree(tournament)) return fail('Este torneo ahora tiene costo. Vuelve a abrir la página para pagar.');
      const registration = repo.createRegistration({ tournamentId, playerId, state: 'revision', source: 'web', method: 'gratis', currency: 'PEN', amount: 0, fee: 0 });
      return sent(registration.id);
    }
    if (isFree(tournament)) return fail('Este torneo ahora es gratis: no tienes que pagar.');
    if (!tournament.payMethods.includes(payment.method) || feeOf(tournament, currencyOf(payment.method)) === 0) return fail('Este torneo ya no acepta ese medio de pago. Elige otro.');
    const { proof, ...paid } = payment;
    const currency = currencyOf(paid.method);
    const registration = repo.createRegistration({ tournamentId, playerId, state: 'revision', source: 'web', ...paid, currency, fee: feeOf(tournament, currency) });
    repo.addRegistrationProof(registration.id, proof);
    return sent(registration.id);
  });
}

/** Another screenshot for the same registration, before it is decided: it goes back to the queue. */
export function resubmitRegistration(repo: Repository, id: number, payment: Payment, now: Date): Checked<RegistrationRow> {
  return repo.transaction(() => {
    const found = current(repo, id, 'reenviar');
    if (!found.ok) return found;
    if (found.value.method === 'gratis') return fail('Esta inscripción no lleva pago.');
    const { proof, ...paid } = payment;
    const currency = currencyOf(paid.method);
    const tournament = repo.getTournamentById(found.value.tournamentId)!;
    // The price agreed when it was first sent holds, unless they now pay in the other currency.
    const fee = currency === found.value.currency ? found.value.fee : feeOf(tournament, currency);
    repo.addRegistrationProof(id, proof);
    repo.logRegistrationEvent(id, 'reenviado');
    return ok(repo.updateRegistration(id, { ...paid, currency, fee, state: 'revision', message: null, sentAt: now.toISOString(), decidedAt: null, decidedBy: null }));
  });
}

/** Places and closing dates only warn the admin, who may always confirm. */
export function confirmRegistration(repo: Repository, id: number, admin: string, now: Date): Checked<Decision> {
  return repo.transaction(() => {
    const found = current(repo, id, 'confirmar');
    if (!found.ok) return found;
    const registration = repo.updateRegistration(id, { state: 'confirmado', message: null, decidedAt: now.toISOString(), decidedBy: admin });
    repo.logRegistrationEvent(id, 'confirmado', { author: admin });
    return ok({ registration, moved: joinTournament(repo, registration.tournamentId, registration.playerId), keptInTeam: false });
  });
}

/** «Deshacer» right after confirming: the payment goes back to the queue and the player leaves the tournament. */
export function undoConfirmation(repo: Repository, id: number, admin: string): Checked<Decision> {
  return repo.transaction(() => {
    const found = current(repo, id, 'deshacer');
    if (!found.ok) return found;
    if (found.value.source === 'manual') return fail('Una inscripción hecha a mano no vuelve a revisión: anúlala.');
    const left = leaveTournament(repo, found.value.tournamentId, found.value.playerId);
    const registration = repo.updateRegistration(id, { state: 'revision', decidedAt: null, decidedBy: null });
    repo.logRegistrationEvent(id, 'reabierto', { author: admin });
    return ok({ registration, ...left });
  });
}

export function askCorrection(repo: Repository, id: number, rawMessage: string, admin: string, now: Date): Checked<RegistrationRow> {
  return repo.transaction(() => {
    const found = current(repo, id, 'observar');
    if (!found.ok) return found;
    if (found.value.method === 'gratis') return fail('Esta inscripción no lleva pago: confírmala o recházala.');
    const message = checkMessage(rawMessage, `El mensaje está vacío. Escribe qué debe corregir ${found.value.playerName}.`);
    if (!message.ok) return message;
    repo.logRegistrationEvent(id, 'observado', { author: admin, message: message.value });
    return ok(repo.updateRegistration(id, { state: 'observado', message: message.value, decidedAt: now.toISOString(), decidedBy: admin }));
  });
}

/** Ends a registration: a payment that was never accepted (`rechazar`) or a confirmed place (`anular`). */
export function endRegistration(
  repo: Repository,
  id: number,
  how: 'rechazar' | 'anular',
  input: { reason: string; refund: Refund },
  admin: string,
  now: Date,
): Checked<Decision> {
  return repo.transaction(() => {
    const found = current(repo, id, how);
    if (!found.ok) return found;
    const reason = checkMessage(input.reason, how === 'rechazar' ? 'Falta el motivo. Escribe por qué lo rechazas.' : 'Falta el motivo. Escribe por qué la anulas.');
    if (!reason.ok) return reason;
    const left = leaveTournament(repo, found.value.tournamentId, found.value.playerId);
    const outcome = how === 'rechazar' ? 'rechazado' : 'anulado';
    // Nothing to give back when nothing was paid.
    const refund = found.value.amount > 0 ? input.refund : 'no';
    const registration = repo.updateRegistration(id, { state: 'anulado', outcome, message: reason.value, refund, decidedAt: now.toISOString(), decidedBy: admin });
    repo.logRegistrationEvent(id, outcome, { author: admin, message: reason.value });
    if (refund === 'hecha') repo.logRegistrationEvent(id, 'devuelto', { author: admin });
    return ok({ registration, ...left });
  });
}

/** Ticks, or unticks, that the money of a cancelled registration was given back. */
export function setRefund(repo: Repository, id: number, done: boolean, admin: string): Checked<RegistrationRow> {
  return repo.transaction(() => {
    const registration = repo.getRegistration(id);
    if (!registration || registration.state !== 'anulado' || registration.amount === 0) return fail('Ese pago no tiene una devolución pendiente.');
    const refund: Refund = done ? 'hecha' : 'pendiente';
    if (registration.refund === refund) return ok(registration);
    repo.logRegistrationEvent(id, done ? 'devuelto' : 'por_devolver', { author: admin });
    return ok(repo.updateRegistration(id, { refund }));
  });
}

/** A reminder goes to a payment that is still observed, and at most once a day. */
export function checkCanRemind(repo: Repository, id: number, now: Date): Checked<RegistrationRow> {
  const registration = repo.getRegistration(id);
  if (registration?.state !== 'observado') return fail(MOVED);
  return remindedSince(repo, id, now) ? fail('Ya le enviaste un recordatorio en las últimas 24 horas.') : ok(registration);
}

export const remindedSince = (repo: Repository, id: number, now: Date): boolean =>
  repo
    .listRegistrationEvents(id)
    .some((event) => event.kind === 'recordatorio' && Date.parse(event.createdAt) > now.getTime() - DAY_MS);

/**
 * What a decision was taken on: the state and the screenshot. A form that carries another one was filled in before the
 * payment changed, and must not apply.
 */
export const versionOf = (registration: RegistrationRow): string => `${registration.state}.${registration.proofId ?? 0}`;

export function checkSeen(repo: Repository, id: number, seen: string): Checked<RegistrationRow> {
  const registration = repo.getRegistration(id);
  return registration && versionOf(registration) === seen ? ok(registration) : fail(MOVED);
}

export interface PaymentCase {
  registration: RegistrationRow;
  tournament: Tournament;
  player: PoolPlayer;
  /** Another confirmed payment with the same operation number. */
  reused: RegistrationRow | undefined;
  /** Screenshots sent before the current one, the oldest first: a payment may have been completed in two parts. */
  earlier: { id: number; createdAt: string }[];
  /** Places taken in the tournament. */
  confirmed: number;
  warnings: ReviewWarning[];
}

/** Everything the screens say about one payment. */
export function paymentCase(repo: Repository, registration: RegistrationRow): PaymentCase {
  const tournament = repo.getTournamentById(registration.tournamentId)!;
  const player = repo.getPoolPlayer(registration.playerId)!;
  const reused = isPending(registration.state) && registration.operation ? repo.findConfirmedOperation(registration.operation, registration.id) : undefined;
  const { confirmado } = repo.countRegistrations(tournament.id);
  const warnings = warningsOf(registration, { reused: reused !== undefined, confirmed: confirmado, seats: tournament.seats });
  const earlier = repo.listRegistrationProofs(registration.id).filter((proof) => proof.id !== registration.proofId);
  return { registration, tournament, player, reused, earlier, confirmed: confirmado, warnings };
}

export interface ManualEntry {
  method: PayMethod | 'efectivo' | 'exonerado';
  amount: number;
  paidOn: string | null;
  note: string | null;
  proof: Uint8Array | null;
  /** `false` when the payment this one replaces never arrived. Otherwise its money is still to be returned. */
  replacedArrived?: boolean;
}

/** An admin registers somebody who paid outside the web, or plays without paying: it is born confirmed. */
export function registerByHand(repo: Repository, tournamentId: number, player: PoolPlayer, entry: ManualEntry, admin: string, now: Date): Checked<Decision> {
  return repo.transaction(() => {
    const tournament = repo.getTournamentById(tournamentId);
    if (!tournament) return fail('Ese torneo ya no existe.');
    if (player.mmr === null) return fail(`Falta el MMR de ${player.name}. Escríbelo en su ficha; si no tiene, pon 0.`);
    const live = repo.getLiveRegistration(tournamentId, player.id);
    if (live?.state === 'confirmado') return fail(`${player.name} ya está inscrito en ${tournament.name}.`);
    if (live) {
      // The payment that was waiting is replaced by this one.
      const reason = 'El organizador te inscribió a mano.';
      const refund = live.amount > 0 && entry.replacedArrived !== false ? 'pendiente' : 'no';
      repo.updateRegistration(live.id, { state: 'anulado', outcome: 'anulado', message: reason, refund, decidedAt: now.toISOString(), decidedBy: admin });
      repo.logRegistrationEvent(live.id, 'anulado', { author: admin, message: reason });
    }
    const { proof, method, replacedArrived: _, ...rest } = entry;
    const currency = currencyOf(method);
    const amount = method === 'exonerado' ? 0 : entry.amount;
    const created = repo.createRegistration({ ...rest, tournamentId, playerId: player.id, state: 'confirmado', source: 'manual', method, currency, amount, fee: feeOf(tournament, currency), admin });
    if (proof) repo.addRegistrationProof(created.id, proof);
    repo.logRegistrationEvent(created.id, 'confirmado', { author: admin });
    // One that takes the place of what the player sent keeps the MMR they gave there, corroborated or not.
    if (!live) repo.askMmrCheck(player.id, null);
    return ok({ registration: repo.getRegistration(created.id)!, moved: joinTournament(repo, tournamentId, player.id), keptInTeam: false });
  });
}

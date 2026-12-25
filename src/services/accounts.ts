import { fail, ok, type Checked } from '../checked.js';
import { redeemCode } from '../auth/email-code.js';
import { tokenHash } from '../auth/player-session.js';
import type { EmailCode, PlayerInvite, PoolPlayer, Repository } from '../db/repository.js';
import type { PlayerSource, PlayerSummary } from '../dota/players.js';
import { DotaLookupError } from '../dota/source.js';
import { DEFAULT_REGION, parseAccountId, parseMmrInput } from '../domain/pool.js';

// What an email code finishes: nothing typed by a visitor touches the registry until the address is proven.

export const EMAIL_TAKEN = 'Ese correo ya tiene una cuenta.';
export const DOTA_TAKEN = 'Ese ID de Dota ya está en otra cuenta. Revísalo o escribe al organizador.';
/** A corroborated ID is the organizer's: a different one would silently undo that check. */
export const DOTA_CORROBORATED = 'No es el ID que el organizador corroboró. Revísalo o escríbele.';

interface DotaProfile {
  nick: string | null;
  rankTier: number | null;
  leaderboardRank: number | null;
}

export interface SignupPayload {
  name: string;
  accountId: number;
  mmr: number;
  passwordHash: string;
  profile: DotaProfile | null;
}

export interface ActivationPayload {
  inviteHash: string;
  accountId: number;
  /** Only asked when the old record has none. */
  mmr: number | null;
  passwordHash: string;
  profile: DotaProfile | null;
}

export type DotaAnswer = { ok: true; summary: PlayerSummary } | { ok: false; reason: 'missing' | 'down' };

export async function askDota(source: PlayerSource, accountId: number): Promise<DotaAnswer> {
  try {
    return { ok: true, summary: await source.fetch(accountId) };
  } catch (error) {
    if (!(error instanceof DotaLookupError)) console.error(`Dota lookup failed: ${(error as Error).message}`);
    return { ok: false, reason: error instanceof DotaLookupError && error.code === 'not_found' ? 'missing' : 'down' };
  }
}

export const profileOf = (answer: DotaAnswer): DotaProfile | null =>
  answer.ok ? { nick: answer.summary.nick, rankTier: answer.summary.rankTier, leaderboardRank: answer.summary.leaderboardRank } : null;

export const playerWithDotaId = (repo: Repository, accountId: number): PoolPlayer | undefined =>
  repo.listPoolPlayers().find((player) => player.accountId === accountId);

/** The Dota ID of a player's own forms, where it is always required. */
export function parseOwnDotaId(raw: string): Checked<number> {
  if (raw.trim() === '') return fail('Escribe tu ID de Dota. Sin él no puedes crear tu cuenta.');
  if (!/^\d+$/.test(raw.trim())) return fail('El ID de Dota solo lleva números. Cópialo sin letras.');
  const id = parseAccountId(raw);
  if (!id.ok) return id;
  return id.value === null ? fail('Escribe tu ID de Dota.') : ok(id.value);
}

export const parseOwnMmr = (raw: string): Checked<number> =>
  raw.trim() === '' ? fail('Escribe tu MMR. Si todavía no tienes, escribe 0.') : parseMmrInput(raw);

function saveProfile(repo: Repository, playerId: number, profile: DotaProfile | null, now: Date): void {
  if (!profile) return;
  repo.syncPoolPlayer(playerId, { dotaNick: profile.nick, apiRankTier: profile.rankTier, apiLeaderboardRank: profile.leaderboardRank, apiSyncedAt: now.toISOString() });
}

function finishSignup(repo: Repository, pending: EmailCode, now: Date): Checked<number> {
  const { name, accountId, mmr, passwordHash, profile } = JSON.parse(pending.payload) as SignupPayload;
  // Somebody may have taken either of them while the code travelled.
  if (repo.getPlayerAccountByEmail(pending.email)) return fail(EMAIL_TAKEN);
  if (playerWithDotaId(repo, accountId)) return fail(DOTA_TAKEN);
  const player = repo.createPoolPlayer({ name, region: DEFAULT_REGION, mmr, accountId, status: 'confirmado', notes: null, roles: [] }, { declared: true });
  saveProfile(repo, player.id, profile, now);
  repo.createPlayerAccount({ playerId: player.id, email: pending.email, passwordHash });
  return ok(player.id);
}

export const inviteOf = (repo: Repository, token: string): PlayerInvite | undefined => repo.findPlayerInvite(tokenHash(token));

function finishActivation(repo: Repository, pending: EmailCode, now: Date): Checked<number> {
  const { inviteHash, accountId, mmr, passwordHash, profile } = JSON.parse(pending.payload) as ActivationPayload;
  const invite = repo.findPlayerInvite(inviteHash);
  const player = invite && repo.getPoolPlayer(invite.playerId);
  if (!player) return fail('Este enlace ya no sirve. Pide uno nuevo al organizador.');
  if (repo.getPlayerAccountByEmail(pending.email)) return fail(EMAIL_TAKEN);
  const owner = playerWithDotaId(repo, accountId);
  if (owner && owner.id !== player.id) return fail(DOTA_TAKEN);
  if (player.checkedAt && player.accountId !== accountId) return fail(DOTA_CORROBORATED);
  const { name, region, status, notes, roles } = player;
  if (player.accountId !== accountId || (player.mmr === null && mmr !== null)) {
    repo.updatePoolPlayer(player.id, { name, region, status, notes, roles, accountId, mmr: player.mmr ?? mmr }, { declared: true });
  }
  saveProfile(repo, player.id, profile, now);
  repo.createPlayerAccount({ playerId: player.id, email: pending.email, passwordHash });
  return ok(player.id);
}

/** The address of an existing account: the one an admin wrote, or the new one its player asked for. */
function finishEmail(repo: Repository, pending: EmailCode): Checked<number> {
  if (pending.playerId === null || !repo.getPlayerAccount(pending.playerId)) return fail('Esta verificación ya no sirve. Empieza otra vez.');
  const owner = repo.getPlayerAccountByEmail(pending.email);
  if (owner && owner.playerId !== pending.playerId) return fail(EMAIL_TAKEN);
  repo.setPlayerEmail(pending.playerId, pending.email, true);
  return ok(pending.playerId);
}

export type CodeOutcome =
  | { ok: true; playerId: number; pending: EmailCode }
  /** `ended`: the code was right but what it finished is no longer possible, so there is nothing left to verify. */
  | { ok: false; error: string; ended: boolean };

/** Checks a code and finishes what was waiting for it, in one transaction. Passwords have their own (`resetPassword`). */
export function finishWithCode(repo: Repository, token: string, code: string, now: Date): CodeOutcome {
  return repo.transaction(() => {
    const checked = redeemCode(repo, token, code, now);
    if (!checked.ok) return { ok: false, error: checked.error, ended: false };
    const { pending } = checked;
    const done = pending.purpose === 'signup' ? finishSignup(repo, pending, now) : pending.purpose === 'activate' ? finishActivation(repo, pending, now) : finishEmail(repo, pending);
    return done.ok ? { ok: true, playerId: done.value, pending } : { ok: false, error: done.error, ended: true };
  });
}

/** A forgotten password: the code also proves the address, even one an admin had just changed. */
export function resetPassword(repo: Repository, token: string, code: string, passwordHash: string, now: Date): Checked<true> {
  return repo.transaction(() => {
    const checked = redeemCode(repo, token, code, now);
    if (!checked.ok) return fail(checked.error);
    const { playerId, email } = checked.pending;
    // A code asked for an address without an account was never sent, so nobody can know it.
    if (playerId === null || repo.getPlayerAccount(playerId)?.email !== email) return fail('Ese código no es correcto o ya venció. Pide otro.');
    repo.setPlayerEmail(playerId, email, true);
    repo.setPlayerPassword(playerId, passwordHash);
    return ok(true);
  });
}

import { newToken, tokenHash } from '../auth/player-session.js';
import { fail, ok, type Checked } from '../checked.js';
import type { MedalCutRow, PoolPlayer, Repository } from '../db/repository.js';
import type { PlayerSource, PlayerSummary } from '../dota/players.js';
import { INVITE_TTL_MS } from '../domain/accounts.js';
import { MEDAL_GAP, matchesSearch, normalizeRoles, normalizeSearch, parseAccountId, parseMmrInput, parseNotes, parsePlayerName, starsApart } from '../domain/pool.js';
import { askDota } from './accounts.js';

// What an admin does with a player of the registry.

/** A record form as typed, so a rejected one is shown again unchanged. */
export interface RecordValues {
  name: string;
  accountId: string;
  mmr: string;
  region: string;
  notes: string;
  roles: string[];
}

export type RecordErrors = Partial<Record<keyof RecordValues, string>>;

export interface RecordInput {
  name: string;
  accountId: number | null;
  mmr: number;
  region: string | null;
  notes: string | null;
  roles: number[];
}

export const valuesOf = (player: PoolPlayer): RecordValues => ({
  name: player.name,
  accountId: player.accountId === null ? '' : String(player.accountId),
  mmr: player.mmr === null ? '' : String(player.mmr),
  region: player.region ?? '',
  notes: player.notes ?? '',
  roles: player.roles.map(String),
});

/** `dotaRequired`: the message when an empty Dota ID is not accepted (new players and accounts). */
export function parseRecord(
  repo: Repository,
  values: RecordValues,
  { ownId, dotaRequired }: { ownId?: number; dotaRequired?: string },
): { ok: true; value: RecordInput } | { ok: false; errors: RecordErrors } {
  const errors: RecordErrors = {};
  const name = values.name.trim() === '' ? fail('Escribe el nombre.') : parsePlayerName(values.name);
  if (!name.ok) errors.name = name.error;
  const account = parseAccountId(values.accountId);
  if (!account.ok) errors.accountId = account.error;
  else if (account.value === null) {
    if (dotaRequired) errors.accountId = dotaRequired;
  } else {
    const owner = repo.findPoolPlayerByAccount(account.value);
    if (owner && owner.id !== ownId) errors.accountId = `Ese ID de Dota ya es de ${owner.name}.`;
  }
  const mmr = parseMmrInput(values.mmr);
  if (!mmr.ok) errors.mmr = mmr.error;
  else if (mmr.value === null) errors.mmr = 'Escribe el MMR. Si no tiene, pon 0.';
  if (values.region !== '' && !repo.listPoolRegions().some((region) => region.code === values.region)) errors.region = 'Elige una región de la lista.';
  const notes = parseNotes(values.notes);
  if (!notes.ok) errors.notes = notes.error;
  if (Object.keys(errors).length > 0 || !name.ok || !account.ok || !mmr.ok || mmr.value === null || !notes.ok) return { ok: false, errors };
  return {
    ok: true,
    value: { name: name.value, accountId: account.value, mmr: mmr.value, region: values.region || null, notes: notes.value, roles: normalizeRoles(values.roles) },
  };
}

export type Lookup = { summary: PlayerSummary } | { error: string };

/** What Dota says about the ID as typed; nothing is saved. Undefined when there is nothing to ask. */
export async function lookupDota(repo: Repository, source: PlayerSource, raw: string, ownId?: number): Promise<Lookup> {
  const id = parseAccountId(raw);
  if (!id.ok) return { error: id.error };
  if (id.value === null) return { error: 'Escribe el ID de Dota para consultarlo: es el número de «amigo» del juego.' };
  const owner = repo.findPoolPlayerByAccount(id.value);
  if (owner && owner.id !== ownId) return { error: `Ese ID de Dota ya es de ${owner.name}.` };
  const answer = await askDota(source, id.value);
  if (answer.ok) return { summary: answer.summary };
  return { error: answer.reason === 'missing' ? 'Dota no encuentra ese ID.' : 'No se pudo consultar Dota ahora. Inténtalo de nuevo.' };
}

/**
 * Corroborated players whose medal in Dota has moved away from their MMR. Whoever an admin reviewed after the last
 * consultation («Corroborar», «Guardar MMR», «Dejar igual») waits for the next one.
 */
export const driftedPlayers = (players: PoolPlayer[], cuts: MedalCutRow[]): PoolPlayer[] =>
  players.filter(
    (player) =>
      player.checkedAt !== null &&
      player.apiSyncedAt !== null &&
      player.checkedAt < player.apiSyncedAt &&
      Math.abs(starsApart(player.mmr, player.apiRankTier, cuts) ?? 0) >= MEDAL_GAP,
  );

/** Accounts still to corroborate that look like a player who was already in the list without one. */
export function possibleDuplicates(players: PoolPlayer[]): { fresh: PoolPlayer; old: PoolPlayer }[] {
  // Shorter names, or made only of symbols, look like too many others.
  const names = (player: PoolPlayer) => [player.name, player.dotaNick].filter((name): name is string => !!name && normalizeSearch(name).length >= 4);
  const alike = (a: PoolPlayer, b: PoolPlayer) => names(a).some((one) => names(b).some((two) => matchesSearch(one, two) || matchesSearch(two, one)));
  const old = players.filter((player) => player.account !== 'con');
  return players
    .filter((player) => player.account === 'con' && player.checkedAt === null)
    .flatMap((fresh) => {
      const match = old.find((player) => alike(fresh, player));
      return match ? [{ fresh, old: match }] : [];
    });
}

/** A new activation link; the previous one stops working. Only its hash is stored, so this is the one time it is known. */
export function createInvite(repo: Repository, playerId: number, admin: string, now: Date): string {
  const token = newToken();
  repo.savePlayerInvite({ playerId, tokenHash: tokenHash(token), createdBy: admin, expiresAt: new Date(now.getTime() + INVITE_TTL_MS).toISOString() });
  return token;
}

/** Whether the token is the live activation link of that player. */
export const isInviteOf = (repo: Repository, playerId: number, token: string): boolean =>
  repo.findPlayerInvite(tokenHash(token))?.playerId === playerId;

export function checkNewEmail(repo: Repository, playerId: number, email: string): Checked<string> {
  const owner = repo.getPlayerAccountByEmail(email);
  if (!owner) return ok(email);
  if (owner.playerId === playerId) return fail('Ese ya es su correo.');
  return fail(`Ese correo ya lo usa la cuenta de ${repo.getPoolPlayer(owner.playerId)!.name}.`);
}

/** Writes what the admin typed; `check` also marks the Dota ID and the MMR as corroborated by them. */
export function saveRecord(repo: Repository, player: PoolPlayer, input: Omit<RecordInput, 'mmr'> & { mmr: number | null }, admin: string, check: boolean): void {
  repo.transaction(() => {
    const { name, accountId, mmr, region, notes, roles } = input;
    repo.updatePoolPlayer(player.id, { name, accountId, mmr, region, notes, roles, status: player.status }, { author: admin });
    if (check) repo.setPlayerChecked(player.id, admin);
  });
}

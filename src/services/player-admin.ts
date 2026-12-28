import { fail, ok, type Checked } from '../checked.js';
import type { MedalCutRow, PoolPlayer, Repository } from '../db/repository.js';
import type { PlayerSource, PlayerSummary } from '../dota/players.js';
import { MEDAL_GAP, mmrToCheck, normalizeRoles, parseAccountId, parseMmrInput, parseNotes, parsePlayerName, ROLES_MAX, starsApart, TOO_MANY_ROLES } from '../domain/pool.js';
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
  accountId: number;
  mmr: number;
  region: string | null;
  notes: string | null;
  roles: number[];
}

/** What a form starts with: the MMR is the latest the player said, for the admin to corroborate or correct. */
export const valuesOf = (player: PoolPlayer): RecordValues => ({
  name: player.name,
  accountId: player.accountId === null ? '' : String(player.accountId),
  mmr: String(mmrToCheck(player) ?? ''),
  region: player.region ?? '',
  notes: player.notes ?? '',
  roles: player.roles.map(String),
});

/** The roles and region a form was drawn with, sent along with it as `was`. */
export const choicesOf = ({ region, roles }: Pick<PoolPlayer, 'region' | 'roles'>): string => `${region ?? ''}|${roles.join(',')}`;

/** The player may choose theirs while an admin has the form open: whatever the admin left as it was drawn stays as the player has it now. */
export function keepChoices<T extends Pick<RecordValues, 'region' | 'roles'>>(typed: T, was: string, player: PoolPlayer): T {
  if (was === '') return typed;
  const [region, roles] = was.split('|');
  return {
    ...typed,
    region: typed.region === region ? (player.region ?? typed.region) : typed.region,
    roles: normalizeRoles(typed.roles).join(',') === roles ? player.roles.map(String) : typed.roles,
  };
}

/**
 * The MMR of a form that is shown again without saving. `asked` is the `recheckAt` it was drawn with: a number typed about
 * that registration gives way to the one the player gave in a later one.
 */
export const keepMmr = (typed: string, asked: string | undefined, player: PoolPlayer): string =>
  asked === undefined || asked === (player.recheckAt ?? '') ? typed : String(mmrToCheck(player) ?? '');

/** Why these roles cannot be saved, or undefined. Whoever marked more before there was a limit keeps them until somebody changes them. */
export const rolesProblem = (roles: number[], player: PoolPlayer | undefined): string | undefined =>
  roles.length > ROLES_MAX && roles.join() !== player?.roles.join() ? TOO_MANY_ROLES : undefined;

/** `ownId`: the player the record is about. `dotaRequired`: the message for an empty Dota ID. */
export function parseRecord(
  repo: Repository,
  values: RecordValues,
  { ownId, dotaRequired }: { ownId: number; dotaRequired: string },
): { ok: true; value: RecordInput } | { ok: false; errors: RecordErrors } {
  const errors: RecordErrors = {};
  const name = values.name.trim() === '' ? fail('Escribe el nombre.') : parsePlayerName(values.name);
  if (!name.ok) errors.name = name.error;
  const account = parseAccountId(values.accountId);
  if (!account.ok) errors.accountId = account.error;
  else if (account.value === null) errors.accountId = dotaRequired;
  else {
    const owner = repo.findPoolPlayerByAccount(account.value);
    if (owner && owner.id !== ownId) errors.accountId = `Ese ID de Dota ya es de ${owner.name}.`;
  }
  const mmr = parseMmrInput(values.mmr);
  if (!mmr.ok) errors.mmr = mmr.error;
  else if (mmr.value === null) errors.mmr = 'Escribe el MMR. Si no tiene, pon 0.';
  if (values.region !== '' && !repo.listPoolRegions().some((region) => region.code === values.region)) errors.region = 'Elige una región de la lista.';
  const notes = parseNotes(values.notes);
  if (!notes.ok) errors.notes = notes.error;
  const roles = normalizeRoles(values.roles);
  const wrongRoles = rolesProblem(roles, repo.getPoolPlayer(ownId));
  if (wrongRoles) errors.roles = wrongRoles;
  if (Object.keys(errors).length > 0 || !name.ok || !account.ok || account.value === null || !mmr.ok || mmr.value === null || !notes.ok) return { ok: false, errors };
  return {
    ok: true,
    value: { name: name.value, accountId: account.value, mmr: mmr.value, region: values.region || null, notes: notes.value, roles },
  };
}

export type Lookup = { summary: PlayerSummary } | { error: string };

/** Asking saves nothing about somebody else's ID: only the player's own is brought up to date. */
export function rememberAnswer(repo: Repository, playerId: number, accountId: number, summary: PlayerSummary, now: Date): void {
  // Read only now: the player may have changed their record while Dota answered.
  const player = repo.getPoolPlayer(playerId);
  if (player?.accountId !== accountId) return;
  repo.syncPoolPlayer(playerId, {
    dotaNick: summary.nick ?? player.dotaNick,
    apiRankTier: summary.rankTier,
    apiLeaderboardRank: summary.leaderboardRank,
    apiSyncedAt: now.toISOString(),
  });
}

/** What Dota says about the ID as typed; nothing that was typed is saved. */
export async function lookupDota(repo: Repository, source: PlayerSource, raw: string, ownId: number, now: () => Date): Promise<Lookup> {
  const id = parseAccountId(raw);
  if (!id.ok) return { error: id.error };
  if (id.value === null) return { error: 'Escribe el ID de Dota para consultarlo: es el número de «amigo» del juego.' };
  const owner = repo.findPoolPlayerByAccount(id.value);
  if (owner && owner.id !== ownId) return { error: `Ese ID de Dota ya es de ${owner.name}.` };
  const answer = await askDota(source, id.value);
  if (answer.ok) {
    rememberAnswer(repo, ownId, id.value, answer.summary, now());
    return { summary: answer.summary };
  }
  return { error: answer.reason === 'missing' ? 'Dota no encuentra ese ID.' : 'No se pudo consultar Dota ahora. Inténtalo de nuevo.' };
}

/**
 * Corroborated players whose medal in Dota has moved away from their MMR. Whoever an admin reviewed after the last
 * consultation («Corroborar», «Guardar MMR», «Dejar igual») waits for the next one, and whoever registered again is
 * decided in «Por corroborar».
 */
export const driftedPlayers = (players: PoolPlayer[], cuts: MedalCutRow[]): PoolPlayer[] =>
  players.filter(
    (player) =>
      player.checkedAt !== null &&
      player.recheckAt === null &&
      player.apiSyncedAt !== null &&
      player.checkedAt < player.apiSyncedAt &&
      Math.abs(starsApart(player.mmr, player.apiRankTier, cuts) ?? 0) >= MEDAL_GAP,
  );

export function checkNewEmail(repo: Repository, playerId: number, email: string): Checked<string> {
  const owner = repo.getPlayerAccountByEmail(email);
  if (!owner) return ok(email);
  if (owner.playerId === playerId) return fail('Ese ya es su correo.');
  return fail(`Ese correo ya lo usa la cuenta de ${repo.getPoolPlayer(owner.playerId)!.name}.`);
}

/**
 * Writes what the admin typed; `check` also marks the Dota ID and the MMR as corroborated by them, `asked` being the
 * `recheckAt` their form was drawn with. Gives the player back as they are now.
 */
export function saveRecord(
  repo: Repository,
  player: PoolPlayer,
  input: Omit<RecordInput, 'accountId' | 'mmr'> & Pick<PoolPlayer, 'accountId' | 'mmr'>,
  admin: string,
  check?: { asked: string | null },
): PoolPlayer {
  return repo.transaction(() => {
    const { name, accountId, mmr, region, notes, roles } = input;
    repo.updatePoolPlayer(player.id, { name, accountId, mmr, region, notes, roles }, { author: admin });
    if (check) repo.setPlayerChecked(player.id, admin, check.asked);
    return repo.getPoolPlayer(player.id)!;
  });
}

/** Who corroborated with a form older than another registration has to know that the newer MMR still waits. */
export function newerClaim({ name, mmr, mmrStated }: PoolPlayer): string {
  // The other registration may be an admin's, by hand: then the last number the player said is an older one.
  const last = mmrStated !== null && mmrStated !== mmr ? ` Lo último que indicó: ${mmrStated.toLocaleString('es-PE')}.` : '';
  return `Guardaste ${(mmr ?? 0).toLocaleString('es-PE')} MMR, pero ${name} tiene otra inscripción desde que abriste la página: falta corroborar su MMR.${last}`;
}

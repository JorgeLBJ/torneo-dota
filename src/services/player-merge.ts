import { fail, ok, type Checked } from '../checked.js';
import type { MergedPlayer, PoolPlayer, Repository } from '../db/repository.js';
import { NOTES_MAX } from '../domain/pool.js';
import { listText } from '../format/human.js';

// Joining the account somebody just created with the record that was already in the list.

/** The values the admin picks between: 0 is the existing record, 1 the new account. */
export type Side = 0 | 1;
export const CHOICES = ['name', 'region', 'mmr', 'dota', 'roles'] as const;
export type Choice = (typeof CHOICES)[number];
export type Sides = Record<Choice, Side>;

const VALUES: Record<Choice, (player: PoolPlayer) => unknown> = {
  name: (player) => player.name,
  region: (player) => player.region,
  mmr: (player) => player.mmr,
  dota: (player) => player.accountId,
  roles: (player) => (player.roles.length ? player.roles.join() : null),
};

export const valueOf = (choice: Choice, player: PoolPlayer): unknown => VALUES[choice](player);

/** What the admin asked for, or the preselection; a side without the value never wins. */
export function pickSides(old: PoolPlayer, fresh: PoolPlayer, asked: (choice: Choice) => string | undefined): Sides {
  return Object.fromEntries(
    CHOICES.map((choice) => {
      if (valueOf(choice, fresh) === null) return [choice, 0];
      if (valueOf(choice, old) === null) return [choice, 1];
      const raw = asked(choice);
      // The Dota ID of the account is what the person says about themselves today.
      return [choice, raw === '0' ? 0 : raw === '1' ? 1 : choice === 'dota' ? 1 : 0];
    }),
  ) as Sides;
}

const joinedNotes = (old: PoolPlayer, fresh: PoolPlayer): string => [old.notes, fresh.notes].filter(Boolean).join('\n');

/** The record as it will be. It stays corroborated only if what an admin checked, the ID and the MMR, does not change. */
export function mergedPlayer(old: PoolPlayer, fresh: PoolPlayer, sides: Sides): MergedPlayer {
  const from = (choice: Choice) => (sides[choice] === 1 ? fresh : old);
  const accountId = from('dota').accountId;
  const mmr = from('mmr').mmr;
  const checked = [old, fresh].find((player) => player.checkedAt !== null && player.accountId === accountId && player.mmr === mmr);
  const dota = [from('dota'), old, fresh].find((player) => player.accountId === accountId && player.apiSyncedAt !== null) ?? from('dota');
  return {
    name: from('name').name,
    region: from('region').region,
    mmr,
    mmrDeclared: !checked && from('mmr').mmrDeclared,
    accountId,
    dotaNick: dota.dotaNick,
    apiRankTier: dota.apiRankTier,
    apiLeaderboardRank: dota.apiLeaderboardRank,
    apiSyncedAt: dota.apiSyncedAt,
    checkedAt: checked?.checkedAt ?? null,
    checkedBy: checked?.checkedBy ?? null,
    notes: joinedNotes(old, fresh) || null,
    roles: from('roles').roles,
  };
}

/** The pair an address names: `fresh` has an account and `old` is the record that stays. */
export function mergePair(repo: Repository, freshId: number | null, oldId: number | null): Checked<{ fresh: PoolPlayer; old: PoolPlayer }> {
  const fresh = freshId === null ? undefined : repo.getPoolPlayer(freshId);
  const old = oldId === null ? undefined : repo.getPoolPlayer(oldId);
  return fresh && old && fresh.id !== old.id && fresh.account === 'con'
    ? ok({ fresh, old })
    : fail('Esa unión ya no se puede hacer. Revisa la lista de jugadores.');
}

/** Why joining would lose something, or null. */
export function mergeRefusal(repo: Repository, fresh: PoolPlayer, old: PoolPlayer): string | null {
  if (old.account === 'con') return 'Las dos fichas tienen cuenta: no se pueden unir sin perder un acceso. Bloquea la que sobre.';
  const conflicts = repo.listMergeConflicts(fresh.id, old.id);
  const named = (names: string[]) => listText(names.map((name) => `«${name}»`));
  const reasons = [
    conflicts.registrations.length ? `los dos tienen una inscripción en ${named(conflicts.registrations)} (anula una primero)` : '',
    conflicts.previas.length ? `los dos están en la previa de ${named(conflicts.previas)} (quita a uno primero)` : '',
    conflicts.teams.length ? `los dos tienen equipo en ${named(conflicts.teams)} (quita a uno primero)` : '',
    joinedNotes(old, fresh).length > NOTES_MAX ? `sus notas juntas pasan de ${NOTES_MAX} caracteres (acorta una primero)` : '',
  ].filter(Boolean);
  return reasons.length ? `No se pueden unir: ${listText(reasons)}.` : null;
}

/** Checks and joins in one transaction. Returns the tournaments whose players changed. */
export function joinPlayers(
  repo: Repository,
  freshId: number | null,
  oldId: number | null,
  asked: (choice: Choice) => string | undefined,
  admin: string,
): Checked<{ keptId: number; tournaments: number[] }> {
  return repo.transaction(() => {
    const pair = mergePair(repo, freshId, oldId);
    if (!pair.ok) return pair;
    const { fresh, old } = pair.value;
    const refusal = mergeRefusal(repo, fresh, old);
    if (refusal) return fail(refusal);
    const player = mergedPlayer(old, fresh, pickSides(old, fresh, asked));
    return ok({ keptId: old.id, tournaments: repo.mergePlayers(fresh.id, old.id, player, admin) });
  });
}

import type { NewAccount, PoolPlayer, PoolPlayerInput, Repository } from '../../src/db/repository.js';

let count = 0;

/**
 * A registered player with an address of their own, without going through the forms. `mmrDeclared: false`, the usual,
 * leaves the MMR as an admin does when correcting it: no longer the one given at sign-up, and still to corroborate.
 */
export function newPlayer(
  repo: Repository,
  { mmrDeclared = false, ...record }: Partial<PoolPlayerInput> & { name: string; mmrDeclared?: boolean },
  account: Partial<NewAccount> = {},
): PoolPlayer {
  const player = repo.createPoolPlayer(
    { region: 'PE', mmr: 4000, accountId: null, status: 'confirmado', notes: null, roles: [], ...record },
    { email: `jugador-${++count}@correo.example`, passwordHash: 'x', ...account },
  );
  if (mmrDeclared) return player;
  repo.setPlayerChecked(player.id, 'admin');
  return repo.setPlayerChecked(player.id, null);
}

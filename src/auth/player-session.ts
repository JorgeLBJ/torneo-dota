import { createHash, randomBytes } from 'node:crypto';
import type { PoolPlayer, Repository } from '../db/repository.js';

export const PLAYER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** What is stored of any secret handed to a visitor (session cookie, code cookie, activation link): never the secret. */
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
export const newToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** Signs the player in and returns the cookie token of a new session. */
export function createPlayerSession(repo: Repository, playerId: number, now: Date): string {
  const token = newToken();
  repo.createPlayerSession(tokenHash(token), playerId, new Date(now.getTime() + PLAYER_SESSION_TTL_MS).toISOString());
  repo.touchPlayerLogin(playerId);
  return token;
}

/** The signed-in player, or undefined when the session ended or the account is blocked. */
export function resolvePlayerSession(repo: Repository, token: string): PoolPlayer | undefined {
  const playerId = repo.getPlayerOfSession(tokenHash(token));
  return playerId === undefined ? undefined : repo.getPoolPlayer(playerId);
}

export function destroyPlayerSession(repo: Repository, token: string): void {
  repo.deletePlayerSession(tokenHash(token));
}

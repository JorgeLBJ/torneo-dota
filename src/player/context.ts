import type { LoginRateLimiter } from '../auth/rate-limit.js';
import type { Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import type { PoolPlayer, Repository } from '../db/repository.js';
import type { PlayerSource } from '../dota/players.js';
import type { Events } from '../events.js';
import type { Mailer } from '../mail/mailer.js';

export interface PlayerDeps {
  repo: Repository;
  events: Events;
  config: AppConfig;
  now: Clock;
  /** Looks up a Dota profile (server side only). */
  dota: PlayerSource;
  /** Null: emails are switched off, so no account can be created or recovered. */
  mailer: Mailer | null;
  limits: PlayerLimits;
}

/** Attempts allowed per visitor address (`loginEmail`: per account), so nobody can guess, spam or drain the mailbox. */
export interface PlayerLimits {
  login: LoginRateLimiter;
  loginEmail: LoginRateLimiter;
  /** Codes one visitor gets for one email in a day: half of what the email may receive, so its owner always has some left. */
  codesPerEmail: LoginRateLimiter;
  /** Codes one visitor gets in a day, for any email. */
  codesPerVisitor: LoginRateLimiter;
  /** Sign-ups, activations and every request of a code. */
  codes: LoginRateLimiter;
  /** «Dota dice…» while the ID is being typed. */
  lookup: LoginRateLimiter;
  /** Screenshots, per player. */
  uploads: LoginRateLimiter;
}

/** `player` is only set on the routes behind requirePlayer. */
export type PlayerEnv = { Variables: { player: PoolPlayer } };

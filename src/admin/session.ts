import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { hashPassword, verifyPassword } from '../auth/password.js';
import type { LoginRateLimiter } from '../auth/rate-limit.js';
import { createSession, resolveSession, SESSION_TTL_MS } from '../auth/session.js';
import type { Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import type { Admin, Repository } from '../db/repository.js';
import { clientKey } from '../security.js';

export const SESSION_COOKIE = 'sid';

interface SessionDeps {
  repo: Repository;
  config: AppConfig;
  now: Clock;
}

// Verified against when the username is unknown, so both failure paths cost the same.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password'));

/** Signs the admin in: creates a session and sets its cookie. */
export function startSession(c: Context, deps: SessionDeps, adminId: number): void {
  const token = createSession(deps.repo, adminId, deps.now());
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: deps.config.secureCookies,
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function currentAdmin(c: Context, deps: SessionDeps): Admin | undefined {
  const token = getCookie(c, SESSION_COOKIE);
  return token ? resolveSession(deps.repo, token, deps.now()) : undefined;
}

/**
 * Checks a username and a password and signs the admin in. Both doors, /admin/login and /cuenta/entrar, come through
 * here with the same `limiter`, so the second one gives nobody more guesses.
 */
export async function signInAdmin(c: Context, deps: SessionDeps, limiter: LoginRateLimiter, typed: string, password: string): Promise<'ok' | 'wait' | 'wrong'> {
  const key = clientKey(c, deps.config.trustProxy);
  // Counted up front (before the slow hash check) so parallel guesses cannot all slip past the limit.
  if (!limiter.consume(key)) return 'wait';
  const admin = deps.repo.getAdminByUsername(typed.trim().toLowerCase());
  const valid = await verifyPassword(password, admin?.passwordHash ?? (await getDummyHash()));
  if (!admin || !valid) return 'wrong';
  limiter.reset(key);
  startSession(c, deps, admin.id);
  return 'ok';
}

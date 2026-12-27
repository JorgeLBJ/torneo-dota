import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { currentAdmin } from '../admin/session.js';
import { pendingCode } from '../auth/email-code.js';
import { createPlayerSession, destroyPlayerSession, PLAYER_SESSION_TTL_MS, resolvePlayerSession } from '../auth/player-session.js';
import type { EmailCode, PoolPlayer } from '../db/repository.js';
import type { PlayerDeps, PlayerEnv } from './context.js';

export const PLAYER_COOKIE = 'psid';
/** Holds the secret of the verification in progress (see auth/email-code.ts). */
export const CODE_COOKIE = 'pcode';
const CODE_COOKIE_SECONDS = 2 * 60 * 60;

const options = (deps: PlayerDeps) => ({ path: '/cuenta', httpOnly: true, sameSite: 'Lax', secure: deps.config.secureCookies }) as const;

export function startPlayerSession(c: Context, deps: PlayerDeps, playerId: number): void {
  setCookie(c, PLAYER_COOKIE, createPlayerSession(deps.repo, playerId, deps.now()), { ...options(deps), maxAge: PLAYER_SESSION_TTL_MS / 1000 });
}

export function endPlayerSession(c: Context, deps: PlayerDeps): void {
  const token = getCookie(c, PLAYER_COOKIE);
  if (token) destroyPlayerSession(deps.repo, token);
  deleteCookie(c, PLAYER_COOKIE, { path: '/cuenta' });
}

export function currentPlayer(c: Context, deps: PlayerDeps): PoolPlayer | undefined {
  const token = getCookie(c, PLAYER_COOKIE);
  return token ? resolvePlayerSession(deps.repo, token) : undefined;
}

const codeToken = (c: Context): string | undefined => getCookie(c, CODE_COOKIE);
export function rememberCode(c: Context, deps: PlayerDeps, token: string): void {
  setCookie(c, CODE_COOKIE, token, { ...options(deps), maxAge: CODE_COOKIE_SECONDS });
}
export const forgetCode = (c: Context): void => void deleteCookie(c, CODE_COOKIE, { path: '/cuenta' });

/** `token` is the secret of the browser that started it. */
export interface Verification {
  token: string;
  pending: EmailCode;
}

/**
 * The verification this browser has in progress. A change of email is only its player's while they are signed in:
 * the cookie may outlive the session on a shared computer.
 */
export function verificationOf(c: Context, deps: PlayerDeps): Verification | undefined {
  const token = codeToken(c);
  const pending = pendingCode(deps.repo, token);
  if (!token || !pending) return undefined;
  return pending.purpose !== 'email' || currentPlayer(c, deps)?.id === pending.playerId ? { token, pending } : undefined;
}

/** Drops the verification in progress, for whoever uses this browser next. */
export function cancelVerification(c: Context, deps: PlayerDeps): void {
  const pending = pendingCode(deps.repo, codeToken(c));
  if (pending) deps.repo.deleteEmailCode(pending.id);
  forgetCode(c);
}

/** Slug of a tournament, as it travels in `?torneo=` and hidden fields; anything else is dropped. */
export const tournamentSlug = (raw: string | undefined): string => (raw && /^[a-z0-9-]{1,80}$/.test(raw) ? raw : '');

/** Id of a registration, as it travels in `?inscripcion=` and hidden fields; anything else is dropped. */
export const registrationId = (raw: string | undefined): string => (raw && /^\d{1,12}$/.test(raw) ? raw : '');

/**
 * Only signed-in players go on. The rest sign in first and come back to the tournament or registration they came for;
 * whoever wants to register is asked before whether they have an account. /cuenta itself is «Mi cuenta», the door of the
 * admins too: with only their session open it leads to the administration.
 */
export function requirePlayer(deps: PlayerDeps) {
  return createMiddleware<PlayerEnv>(async (c, next) => {
    const player = currentPlayer(c, deps);
    if (!player) {
      if (/^\/cuenta\/?$/.test(c.req.path) && currentAdmin(c, deps)) return c.redirect('/admin', 303);
      const slug = tournamentSlug(/^\/cuenta\/torneos\/([^/]+)/.exec(c.req.path)?.[1]);
      const registration = registrationId(/^\/cuenta\/inscripciones\/([^/]+)$/.exec(c.req.path)?.[1]);
      if (slug && c.req.method === 'GET') return c.redirect(`/cuenta/tienes-cuenta?torneo=${slug}`, 303);
      const back = slug ? `?torneo=${slug}` : registration ? `?inscripcion=${registration}` : '';
      return c.redirect(`/cuenta/entrar${back}`, 303);
    }
    c.set('player', { ...player, alsoAdmin: currentAdmin(c, deps) !== undefined });
    return next();
  });
}

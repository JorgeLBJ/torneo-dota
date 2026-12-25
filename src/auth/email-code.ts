import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { CodePurpose, EmailCode, Repository } from '../db/repository.js';
import { fail, ok, type Checked } from '../checked.js';
import { CODES_PER_DAY, CODES_PER_EMAIL, CODE_TRIES, CODE_TTL_MS, resendWait } from '../domain/accounts.js';
import { newToken, tokenHash } from './player-session.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Keyed with the visitor's own token, which is not stored: the six digits cannot be guessed from the database. */
const hashCode = (token: string, code: string): string => createHmac('sha256', token).update(code).digest('hex');
const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

export interface CodeRequest {
  purpose: CodePurpose;
  email: string;
  playerId: number | null;
  /** What was typed so far; it comes back when the code is right. */
  payload?: Record<string, unknown>;
}

export interface IssuedCode {
  /** For the visitor's cookie. */
  token: string;
  /** For the email. */
  code: string;
}

const dayBefore = (now: Date): string => new Date(now.getTime() - DAY_MS).toISOString();

/**
 * Counts one more code for this address, or refuses when it (or the whole mailbox) reached the day's limit. `mailed` is false for a code nobody receives: the answers are the same, the mailbox is not spent.
 */
function allowSend(repo: Repository, email: string, mailed: boolean, now: Date): Checked<true> {
  const since = dayBefore(now);
  if (repo.countCodeSends(since, email) >= CODES_PER_EMAIL) {
    return fail('Ya se pidieron muchos códigos para este correo. Vuelve a intentarlo mañana o escribe al organizador.');
  }
  if (repo.countCodeSends(since) >= CODES_PER_DAY) return fail('Hoy ya no podemos enviar más códigos. Vuelve a intentarlo mañana.');
  repo.logCodeSend(email, since, mailed);
  return ok(true);
}

/** A recovery without a player goes through every step, except that nothing is sent. */
const isMailed = ({ purpose, playerId }: Pick<CodeRequest, 'purpose' | 'playerId'>): boolean => purpose !== 'reset' || playerId !== null;

const lifetime = (now: Date) => ({ sentAt: now.toISOString(), expiresAt: new Date(now.getTime() + CODE_TTL_MS).toISOString() });

/** Starts a verification. The caller sends `code` to the address and keeps `token` in the visitor's cookie. */
export function issueCode(repo: Repository, request: CodeRequest, now: Date): Checked<IssuedCode> {
  return repo.transaction(() => {
    const allowed = allowSend(repo, request.email, isMailed(request), now);
    if (!allowed.ok) return allowed;
    const issued = { token: newToken(), code: newCode() };
    repo.createEmailCode({
      id: tokenHash(issued.token),
      purpose: request.purpose,
      email: request.email,
      playerId: request.playerId,
      payload: JSON.stringify(request.payload ?? {}),
      codeHash: hashCode(issued.token, issued.code),
      ...lifetime(now),
    });
    return ok(issued);
  });
}

/** Another code for the same verification, or for a corrected address: the previous one stops working. */
export function reissueCode(repo: Repository, token: string, now: Date, email?: string): Checked<IssuedCode & { email: string; previous: EmailCode }> {
  return repo.transaction(() => {
    const pending = repo.getEmailCode(tokenHash(token));
    // One from the day before is about to be purged: renewing it would send a code that opens nothing.
    if (!pending || pending.sentAt <= dayBefore(now)) return fail('Esta verificación ya no sirve. Empieza otra vez.');
    // Correcting a mistyped address does not wait: nothing reached its owner yet.
    const wait = email === undefined || email === pending.email ? resendWait(pending.sentAt, now) : 0;
    if (wait > 0) return fail(`Podrás pedir otro código en ${wait} ${wait === 1 ? 'segundo' : 'segundos'}.`);
    const address = email ?? pending.email;
    const allowed = allowSend(repo, address, isMailed(pending), now);
    if (!allowed.ok) return allowed;
    const code = newCode();
    repo.renewEmailCode({ id: pending.id, email: address, codeHash: hashCode(token, code), ...lifetime(now) });
    return ok({ token, code, email: address, previous: pending });
  });
}

/** The new code could not be sent: the one the visitor may already have works again. */
export const undoReissue = (repo: Repository, { token, code, previous }: IssuedCode & { previous: EmailCode }): void =>
  repo.restoreEmailCode(previous, hashCode(token, code));

export const pendingCode = (repo: Repository, token: string | undefined): EmailCode | undefined =>
  token ? repo.getEmailCode(tokenHash(token)) : undefined;

/** Triggered by a wrong, spent or expired code; `left` is how many tries this code still takes. */
export type CodeCheck = { ok: true; pending: EmailCode } | { ok: false; error: string; left: number };

/**
 * Checks the code written back. A try is counted before comparing, so parallel guesses cannot share one. A right code
 * is used up: the caller finishes what was pending inside the same transaction.
 */
export function redeemCode(repo: Repository, token: string, code: string, now: Date): CodeCheck {
  return repo.transaction(() => {
    const pending = repo.getEmailCode(tokenHash(token));
    if (!pending) return { ok: false, error: 'Esta verificación ya no sirve. Empieza otra vez.', left: 0 };
    if (pending.attempts >= CODE_TRIES || pending.expiresAt <= now.toISOString()) {
      return { ok: false, error: 'Ese código ya venció. Pide otro.', left: 0 };
    }
    repo.countCodeAttempt(pending.id);
    const right = timingSafeEqual(Buffer.from(hashCode(token, code), 'hex'), Buffer.from(pending.codeHash, 'hex'));
    if (!right) {
      const left = CODE_TRIES - pending.attempts - 1;
      const tries = left === 0 ? 'Pide otro.' : left === 1 ? 'Te queda 1 intento.' : `Te quedan ${left} intentos.`;
      return { ok: false, error: `Ese código no es correcto o ya venció. ${tries}`, left };
    }
    repo.deleteEmailCode(pending.id);
    return { ok: true, pending };
  });
}

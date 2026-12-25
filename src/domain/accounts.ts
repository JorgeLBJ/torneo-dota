import { fail, ok, type Checked } from '../checked.js';

const MINUTE = 60_000;

/** The 6-digit email code: how long it lives, when another may be asked for and how many wrong tries it takes. */
export const CODE_TTL_MS = 10 * MINUTE;
export const CODE_RESEND_MS = MINUTE;
export const CODE_TRIES = 5;
/** Codes one address may receive in a day, and all addresses together: Gmail blocks the mailbox after 500 emails. */
export const CODES_PER_EMAIL = 10;
export const CODES_PER_DAY = 300;
/** From one connection: a third of the day, so nobody alone leaves the others without codes. */
export const CODES_PER_VISITOR = 100;
export const INVITE_TTL_MS = 48 * 60 * MINUTE;
export const EMAIL_MAX = 254;

/** Whether the player of the registry can sign in: has an account, only an activation link, or nothing yet. */
export type AccountState = 'con' | 'invitado' | 'sin';

export const ACCOUNT_LABELS: Record<AccountState, string> = { con: 'Con cuenta', invitado: 'Invitado', sin: 'Sin cuenta' };

/** The login address, in the only form it is stored and compared: trimmed and lower case. */
export function parseEmail(raw: string): Checked<string> {
  const value = raw.trim().toLowerCase();
  return value.length <= EMAIL_MAX && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;.]+$/.test(value) ? ok(value) : fail('Escribe un correo válido.');
}

/** `n•••a@correo.example`: enough for its owner to recognize it, not enough for anybody else. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const user = email.slice(0, at);
  return `${user.slice(0, 1)}•••${user.length > 1 ? user.slice(-1) : ''}${email.slice(at)}`;
}

export function parseCode(raw: string): Checked<string> {
  const value = raw.replace(/\s+/g, '');
  return /^\d{6}$/.test(value) ? ok(value) : fail('Escribe los 6 dígitos del código.');
}

export function parseNewPassword(raw: string): Checked<string> {
  if (raw.length < 8) return fail('Escribe una contraseña de 8 caracteres o más.');
  return raw.length <= 200 ? ok(raw) : fail('La contraseña admite hasta 200 caracteres.');
}

/** Seconds left before another code may be asked for (0: now). */
export const resendWait = (sentAt: string, now: Date): number =>
  Math.max(0, Math.ceil((Date.parse(sentAt) + CODE_RESEND_MS - now.getTime()) / 1000));

import { fail, ok, type Checked } from '../checked.js';

export type Currency = 'PEN' | 'EUR';
export const PAY_METHODS = ['yape', 'bcp', 'bizum', 'iban'] as const;
/** The accounts a player can pay to from the web. */
export type PayMethod = (typeof PAY_METHODS)[number];
/** Also what an admin writes by hand (cash, exempt) and the request of a tournament without cost. */
export type RegistrationMethod = PayMethod | 'efectivo' | 'exonerado' | 'gratis';
export type RegistrationState = 'revision' | 'observado' | 'confirmado' | 'anulado';
export type Refund = 'no' | 'pendiente' | 'hecha';
/** Whether a tournament takes registrations: never did, open, or closed by the admin. */
export type RegistrationMode = 'sin' | 'abierta' | 'cerrada';

export const isPayMethod = (value: string): value is PayMethod => (PAY_METHODS as readonly string[]).includes(value);

export const METHOD_NAMES: Record<RegistrationMethod, string> = {
  yape: 'Yape',
  bcp: 'BCP',
  bizum: 'Bizum',
  iban: 'IBAN',
  efectivo: 'Efectivo',
  exonerado: 'Exonerado',
  gratis: 'Sin costo',
};

/** Bizum and the transfers from Europe are paid in euros; everything else, cash included, in soles. */
export const currencyOf = (method: RegistrationMethod): Currency => (method === 'bizum' || method === 'iban' ? 'EUR' : 'PEN');

export const STATE_LABELS: Record<RegistrationState, string> = {
  revision: 'Por revisar',
  observado: 'Observado',
  confirmado: 'Inscrito',
  anulado: 'Anulado',
};

export const SEATS_MAX = 500;
export const PAY_MESSAGE_MAX = 200;
export const MESSAGE_MAX = 500;
/** Highest price or payment the forms take, in cents: a slip of the keyboard, not a real registration. */
const MONEY_MAX = 1_000_000;

/** `S/ 30.00` or `8.00 €`. */
export function formatMoney(cents: number, currency: Currency): string {
  const amount = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'EUR' ? `${amount} €` : `S/ ${amount}`;
}

/** The number alone, as an amount field shows it: `30.00`. */
export const moneyInput = (cents: number): string => (cents / 100).toFixed(2);

function parseCents(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(text)) return null;
  const [whole, decimals = ''] = text.split(/[.,]/);
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  return cents <= MONEY_MAX ? cents : null;
}

/** A price of the tournament: 0 means it is free. */
export function parsePrice(raw: string): Checked<number> {
  const cents = parseCents(raw);
  return cents === null ? fail('Escribe el costo en números. Con 0 la inscripción es gratis.') : ok(cents);
}

export function parsePaidAmount(raw: string, error = 'Escribe el monto que pagaste, en números.'): Checked<number> {
  const cents = parseCents(raw);
  return cents === null || cents === 0 ? fail(error) : ok(cents);
}

/** Longest operation number, in the field and when it is checked. */
export const OPERATION_MAX = 40;

/**
 * The operation number of the receipt. Banks in Europe may print letters in it, or print none at all, so there it is
 * optional; in Peru it is digits and always present.
 */
export function parseOperation(method: PayMethod, raw: string): Checked<string | null> {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (currencyOf(method) === 'EUR') {
    if (text === '') return ok(null);
    return text.length <= OPERATION_MAX && /^(?=.*\d)[\w\s./-]+$/.test(text) ? ok(text) : fail('Copia el número como sale en tu comprobante, o deja el campo vacío.');
  }
  return text.length <= OPERATION_MAX && /^\d+$/.test(text) ? ok(text) : fail('Escribe el número de operación de tu comprobante. Solo lleva números.');
}

export interface RegistrationTerms {
  registration: RegistrationMode;
  registrationClosesAt: string | null;
  feePen: number;
  feeEur: number;
  seats: number;
}

export const feeOf = (terms: Pick<RegistrationTerms, 'feePen' | 'feeEur'>, currency: Currency): number =>
  currency === 'EUR' ? terms.feeEur : terms.feePen;

export function amountText({ method, amount, currency }: { method: RegistrationMethod; amount: number; currency: Currency }): string {
  if (method === 'exonerado') return 'Exonerado';
  return method === 'gratis' ? 'Sin costo' : formatMoney(amount, currency);
}

/** «Queda 1 cupo», «Quedan 12 cupos». */
export const seatsLeftText = (left: number): string => (left === 1 ? 'Queda 1 cupo' : `Quedan ${Math.max(0, left)} cupos`);
export const isFree = (terms: Pick<RegistrationTerms, 'feePen' | 'feeEur'>): boolean => terms.feePen === 0 && terms.feeEur === 0;

/** `sin`: it never took registrations, so the public pages do not mention them. */
export type Availability = 'sin' | 'abierta' | 'completa' | 'cerrada';

/**
 * What the settings let a player do right now. Closed wins over full: a free place would not reopen it. Screens ask
 * `signupStatus`, which also knows whether the tournament is over.
 */
export function availability(terms: RegistrationTerms, confirmed: number, now: Date): Availability {
  if (terms.registration !== 'abierta') return terms.registration;
  if (terms.registrationClosesAt !== null && terms.registrationClosesAt <= now.toISOString()) return 'cerrada';
  return confirmed >= terms.seats ? 'completa' : 'abierta';
}

/** States each decision starts from. */
export const DECIDES_FROM = {
  confirmar: ['revision', 'observado'],
  observar: ['revision'],
  rechazar: ['revision', 'observado'],
  anular: ['confirmado'],
  deshacer: ['confirmado'],
  reenviar: ['revision', 'observado'],
} as const satisfies Record<string, readonly RegistrationState[]>;

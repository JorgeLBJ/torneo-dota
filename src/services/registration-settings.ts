import { isDate } from '../admin/form.js';
import { fail, ok, type Checked } from '../checked.js';
import type { PaymentMethod, Repository, Tournament } from '../db/repository.js';
import { isValidTime } from '../domain/fixture.js';
import { isConfigured } from '../domain/payment-methods.js';
import { formatMoney, isFree, isPayMethod, parsePrice, PAY_MESSAGE_MAX, SEATS_MAX, type Currency } from '../domain/registrations.js';
import { zonedToUtc } from '../format/timezone.js';
import { methodsFor } from './payment-methods.js';

// How a tournament takes registrations: read the same way when it is created and when it is configured.

/** The registration fields as typed. */
export interface RegistrationForm {
  open: boolean;
  feePen: string;
  feeEur: string;
  seats: string;
  /** YYYY-MM-DD and HH:MM on the tournament's clock; no date: it never closes by itself. */
  closesDate: string;
  closesTime: string;
  methods: string[];
  message: string;
}

export type RegistrationSettings = Pick<Tournament, 'registration' | 'feePen' | 'feeEur' | 'seats' | 'registrationClosesAt' | 'payMethods' | 'payMessage'>;

type Terms = Pick<Tournament, 'registration' | 'feePen' | 'feeEur' | 'payMethods'>;

export const NO_USABLE_METHOD =
  'No se pueden abrir las inscripciones: ningún medio de pago marcado está listo para cobrar. Complétalo en Medios de pago.';

/** A tournament with a price where no accepted method can charge it: nobody could pay. */
export const nobodyCanPay = (repo: Repository, terms: Omit<Terms, 'registration'>): boolean => !isFree(terms) && methodsFor(repo, terms).length === 0;

export function readRegistrationSettings(repo: Repository, current: Terms, timeZone: string, form: RegistrationForm): Checked<RegistrationSettings> {
  const feePen = parsePrice(form.feePen);
  if (!feePen.ok) return feePen;
  const feeEur = parsePrice(form.feeEur);
  if (!feeEur.ok) return feeEur;
  const seats = Number(form.seats);
  if (!/^\d+$/.test(form.seats) || seats < 1 || seats > SEATS_MAX) return fail(`Los cupos van de 1 a ${SEATS_MAX}.`);

  let registrationClosesAt: string | null = null;
  if (form.closesDate !== '') {
    const time = form.closesTime || '23:59';
    if (!isDate(form.closesDate)) return fail('La fecha de cierre no es válida.');
    if (!isValidTime(time)) return fail('La hora de cierre no es válida (usa HH:MM).');
    registrationClosesAt = zonedToUtc(form.closesDate, time, timeZone);
  }

  const payMessage = form.message.trim();
  if (payMessage.length > PAY_MESSAGE_MAX) return fail(`El mensaje para los jugadores admite hasta ${PAY_MESSAGE_MAX} caracteres.`);

  // Switched off, a tournament that never opened stays unannounced; one that did says it is closed.
  const registration = form.open ? 'abierta' : current.registration === 'sin' ? 'sin' : 'cerrada';
  const settings: RegistrationSettings = {
    registration,
    feePen: feePen.value,
    feeEur: feeEur.value,
    seats,
    registrationClosesAt,
    payMethods: form.methods.filter(isPayMethod),
    payMessage,
  };
  // Refused only when this save would create the problem: methods hidden later must not block renaming.
  const worked = current.registration === 'abierta' && nobodyCanPay(repo, current);
  if (registration === 'abierta' && !worked && nobodyCanPay(repo, settings)) return fail(NO_USABLE_METHOD);
  return ok(settings);
}

/** What the admin should know about settings that were saved anyway, or null. */
export function settingsWarning(settings: RegistrationSettings, confirmed: number, now: Date): string | null {
  if (settings.seats < confirmed) {
    const places = settings.seats === 1 ? '1 cupo' : `${settings.seats} cupos`;
    return `Hay ${confirmed} inscritos y dejaste ${places}: nadie se anula, pero nadie más puede inscribirse.`;
  }
  if (settings.registration === 'abierta' && settings.registrationClosesAt !== null && settings.registrationClosesAt <= now.toISOString()) {
    return 'La fecha de cierre ya pasó: nadie nuevo puede inscribirse.';
  }
  return null;
}

/** Why players would not see a method in this tournament, or null. */
export function methodProblem(account: PaymentMethod, currency: Currency, fee: number): string | null {
  if (!isConfigured(account)) return 'Sin datos en Medios de pago: no se muestra.';
  if (!account.visible) return 'Oculto en Medios de pago: no se muestra.';
  return fee > 0 ? null : noPrice(currency);
}

export const noPrice = (currency: Currency): string => `Sin precio en ${currency === 'EUR' ? 'euros' : 'soles'}: no se muestra.`;
export const chargeText = (currency: Currency, fee: number): string => (fee > 0 ? `Cobra ${formatMoney(fee, currency)}` : noPrice(currency));

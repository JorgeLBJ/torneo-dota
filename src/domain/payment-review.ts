import { formatMoney, type Currency, type RegistrationMethod, type RegistrationState } from './registrations.js';

// What does not add up in a payment. The list and the review read these same rules.

export type ReviewWarning = 'full' | 'reused' | 'low' | 'stale' | 'unchecked';

export interface ReviewedPayment {
  state: RegistrationState;
  method: RegistrationMethod;
  /** Cents paid and cents it costs. */
  amount: number;
  fee: number;
  /** An admin corroborated the player's Dota ID and MMR. */
  checked: boolean;
}

export interface ReviewContext {
  /** Another confirmed payment has the same operation number. */
  reused: boolean;
  /** Places taken and places there are. */
  confirmed: number;
  seats: number;
}

/** A payment still waiting for the admin. */
export const isPending = (state: RegistrationState): boolean => state === 'revision' || state === 'observado';

export function warningsOf(payment: ReviewedPayment, { reused, confirmed, seats }: ReviewContext): ReviewWarning[] {
  if (!isPending(payment.state)) return [];
  const found: [ReviewWarning, boolean][] = [
    ['full', confirmed >= seats],
    ['reused', reused],
    ['low', payment.method !== 'gratis' && payment.amount < payment.fee],
    ['stale', payment.state === 'observado'],
    ['unchecked', !payment.checked],
  ];
  return found.filter(([, on]) => on).map(([warning]) => warning);
}

/** The warnings that make confirming ask first. Corroborating is the organizer's duty, but it never stops anything. */
export const askingWarnings = (warnings: readonly ReviewWarning[]): ReviewWarning[] => warnings.filter((warning) => warning !== 'unchecked');

/** The short line under a payment in the queue, or ''. */
export function queueWarning(warnings: readonly ReviewWarning[]): string {
  const unchecked = warnings.includes('unchecked');
  if (warnings.includes('reused')) return 'Operación repetida';
  if (warnings.includes('low')) return unchecked ? 'Monto menor, por corroborar' : 'Monto menor';
  return unchecked ? 'Por corroborar' : '';
}

export interface CorrectionReason {
  label: string;
  message: string;
}

/** The five reasons of «Pedir corrección», each with the message it suggests. */
export function correctionReasons(payment: { amount: number; fee: number; currency: Currency; operation: string | null }): CorrectionReason[] {
  const { amount, fee, currency, operation } = payment;
  const money = (cents: number) => formatMoney(cents, currency);
  return [
    { label: 'La captura no se lee', message: 'No podemos leer tu captura. Envía una imagen completa donde se vean el monto, la fecha y el número de operación.' },
    {
      label: 'El monto no coincide',
      message:
        amount < fee
          ? `Tu pago es de ${money(amount)} y la inscripción cuesta ${money(fee)}. Paga los ${money(fee - amount)} que faltan y envía la captura. En «Monto que pagaste» escribe el total: ${money(fee)}.`
          : `El monto de tu captura no coincide con la inscripción de ${money(fee)}. Revisa el pago y envía la captura correcta.`,
    },
    { label: 'No encuentro el abono', message: 'No encontramos tu pago en la cuenta. Revisa que el envío se haya completado y vuelve a enviar la captura.' },
    {
      label: 'La operación ya fue usada',
      message: `${operation ? `El número de operación ${operation}` : 'Ese pago'} ya se usó en otra inscripción. Envía la captura de tu propio pago.`,
    },
    { label: 'Otro motivo', message: '' },
  ];
}

export const suggestedReason = (warnings: readonly ReviewWarning[]): number => (warnings.includes('reused') ? 3 : warnings.includes('low') ? 1 : 0);

/**
 * What the player will read. Without JavaScript the box keeps the text suggested when the page opened, so when it was
 * not touched the message of the chosen reason is the one meant.
 */
export function correctionMessage(reasons: readonly CorrectionReason[], chosen: number, suggested: number, typed: string): string {
  const untouched = typed.trim() === reasons[suggested]?.message;
  return untouched ? (reasons[chosen]?.message ?? typed) : typed;
}

/** Whether a message says the money never arrived: the question comes answered so until the admin chooses. */
export const NOT_ARRIVED = /no (?:encuentro|encontramos|recibí|recibimos|hemos recibido|llegó|ha llegado)/i;

import { fail, ok, type Checked } from '../checked.js';
import type { PayMethod } from './registrations.js';

/** What the admin writes of an account; `cci` only exists in BCP. */
export interface PaymentAccount {
  account: string;
  cci: string;
  holder: string;
}
export type AccountField = keyof PaymentAccount;

interface FieldInfo {
  id: AccountField;
  label: string;
  /** Name in the history. */
  short: string;
  hint: string;
  /** Which player needs it, when there is more than one way to pay. */
  when?: string;
}

interface MethodInfo {
  place: string;
  fields: FieldInfo[];
}

const holderField = (hint: string): FieldInfo => ({ id: 'holder', label: 'Titular', short: 'Titular', hint });

export const METHOD_INFO: Record<PayMethod, MethodInfo> = {
  yape: {
    place: 'Perú, en soles',
    fields: [
      { id: 'account', label: 'Número de Yape', short: 'Número', hint: '9 dígitos, sin el +51.' },
      holderField('El nombre que sale al pagar con Yape. El jugador lo ve antes de pagar.'),
    ],
  },
  bcp: {
    place: 'Perú, en soles',
    fields: [
      { id: 'account', label: 'Número de cuenta BCP', short: 'Cuenta', hint: 'Para quien paga desde BCP.', when: 'Si pagas desde BCP' },
      { id: 'cci', label: 'CCI', short: 'CCI', hint: 'Para quien transfiere desde otro banco. 20 dígitos.', when: 'Si pagas desde otro banco' },
      holderField('El nombre que sale al pagar con BCP. El jugador lo ve antes de pagar.'),
    ],
  },
  bizum: {
    place: 'España, en euros',
    fields: [
      { id: 'account', label: 'Número de Bizum', short: 'Número', hint: '9 dígitos, sin el +34.' },
      holderField('El nombre que sale al pagar con Bizum. El jugador lo ve antes de pagar.'),
    ],
  },
  iban: {
    place: 'Italia, Alemania y el resto de Europa, en euros',
    fields: [
      { id: 'account', label: 'IBAN', short: 'IBAN', hint: 'Empieza con dos letras de país. El de España tiene 24 caracteres.', when: 'Si pagas desde un banco de Europa' },
      holderField('El titular de la cuenta. El banco del jugador compara este nombre con el IBAN.'),
    ],
  },
};

const HOLDER_MAX = 80;
/** Without the separators people type: how two versions of a number are compared, and what a player copies. */
export const bare = (value: string): string => value.replace(/[\s-]/g, '').toUpperCase();

/** Exact lengths of the countries the players pay from; the rest only pass the check digits. */
const IBAN_LENGTHS: Record<string, number> = { ES: 24, IT: 27, DE: 22 };

/** Format, length and check digits (ISO 7064: the rearranged number leaves a remainder of 1 when divided by 97). */
export function isIban(raw: string): boolean {
  const iban = bare(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if ((IBAN_LENGTHS[iban.slice(0, 2)] ?? iban.length) !== iban.length) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return [...digits].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;
}

const RULES: Record<PayMethod, { account: RegExp | ((value: string) => boolean); bad: string }> = {
  yape: { account: /^9\d{8}$/, bad: 'El número de Yape tiene 9 dígitos y empieza en 9.' },
  bizum: { account: /^[67]\d{8}$/, bad: 'El número de Bizum tiene 9 dígitos y empieza en 6 o 7.' },
  // Its length depends on the kind of account.
  bcp: { account: /^\d{1,30}$/, bad: 'El número de cuenta solo lleva dígitos y guiones.' },
  iban: { account: isIban, bad: 'Ese IBAN no es válido. Revisa que esté completo y sin errores.' },
};

const group = (value: string, size: number) => value.replace(new RegExp(`(.{${size}})(?=.)`, 'g'), '$1 ');

/** The account as it will be stored and shown, or the message of each wrong field. */
export function parsePaymentAccount(
  method: PayMethod,
  form: PaymentAccount,
): { ok: true; value: PaymentAccount } | { ok: false; errors: Partial<Record<AccountField, string>> } {
  const tidy = (value: string) => value.trim().replace(/\s+/g, ' ');
  const typed = { account: tidy(form.account), cci: method === 'bcp' ? tidy(form.cci) : '', holder: tidy(form.holder) };
  const errors: Partial<Record<AccountField, string>> = {};
  const { account: rule, bad } = RULES[method];
  const valid = typeof rule === 'function' ? rule(typed.account) : rule.test(bare(typed.account));
  if (method === 'bcp') {
    if (typed.account === '' && typed.cci === '') errors.account = 'Escribe el número de cuenta, el CCI o los dos.';
    else if (typed.account !== '' && !valid) errors.account = bad;
    if (typed.cci !== '' && !/^\d{20}$/.test(bare(typed.cci))) errors.cci = 'El CCI tiene 20 dígitos.';
  } else if (!valid) errors.account = bad;
  const name = method === 'iban' ? 'del titular de la cuenta' : `que sale al pagar con ${method === 'bcp' ? 'BCP' : method === 'yape' ? 'Yape' : 'Bizum'}`;
  if (typed.holder === '') errors.holder = `Escribe el nombre ${name}.`;
  else if (typed.holder.length > HOLDER_MAX) errors.holder = `El titular admite hasta ${HOLDER_MAX} caracteres.`;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  // Shown the way each one is read aloud: phones in threes, an IBAN in fours as banks print it.
  if (method === 'iban') typed.account = group(bare(typed.account), 4);
  else if (method !== 'bcp') typed.account = group(bare(typed.account), 3);
  return { ok: true, value: typed };
}

/** Players can only pay to an account with a number and a holder. */
export const isConfigured = (method: PaymentAccount): boolean => method.holder !== '' && (method.account !== '' || method.cci !== '');

/** The organizer's number behind «Escribir por WhatsApp»; empty hides the button. */
export function parseHelpWhatsapp(raw: string): Checked<string> {
  const phone = raw.trim().replace(/\s+/g, ' ');
  if (phone === '') return ok('');
  const digits = phone.replace(/\D/g, '').length;
  return /^\+?[\d\s()-]+$/.test(phone) && digits >= 8 && digits <= 15
    ? ok(phone)
    : fail('Escribe un número válido, con el código del país. Por ejemplo: +51 900 000 001.');
}

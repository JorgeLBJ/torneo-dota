import type { Repository } from '../db/repository.js';
import type { RegistrationRow } from '../db/registrations.js';
import { formatMoney, METHOD_NAMES } from '../domain/registrations.js';
import type { Letter } from '../mail/layout.js';
import type { Mailer } from '../mail/mailer.js';
import { compose } from '../mail/messages.js';
import { sendQuietly } from '../mail/send.js';
import { checkCanRemind } from './registrations.js';
import { fail, ok, type Checked } from '../checked.js';

// What the player is told by email about their registration. Sending never undoes the decision it tells about.

export type Notice = 'confirmado' | 'observado' | 'recordatorio' | 'rechazado' | 'anulado' | 'reabierto';
/** `none`: the player has no verified email to write to. */
export type Delivery = 'sent' | 'failed' | 'none';

export interface NoticeDeps {
  repo: Repository;
  mailer: Mailer | null;
}

const UNVERIFIED = 'no tiene un correo verificado';

/** Why the player gets no email, as the screens say it, or null when they do. */
export const unreachable = (repo: Repository, playerId: number): string | null => (repo.getPlayerAccount(playerId)?.emailVerifiedAt ? null : UNVERIFIED);

/** What the admin reads about the email: whether it left, and if not, what to do. */
export function deliveryText(registration: RegistrationRow, delivery: Delivery): string {
  if (delivery === 'sent') return 'Le avisamos por correo.';
  if (delivery === 'failed') return 'No pudimos enviar el correo: avísale tú.';
  return `${registration.playerName} ${UNVERIFIED}: avísale tú.`;
}

function refundLine(registration: RegistrationRow): string[] {
  const amount = formatMoney(registration.amount, registration.currency);
  if (registration.refund === 'hecha') return [`Ya te devolvimos ${amount}.`];
  return registration.refund === 'pendiente' ? [`Te devolveremos ${amount}.`] : [];
}

const AGAIN = 'Puedes inscribirte otra vez mientras queden cupos y las inscripciones sigan abiertas.';

/** The payment as the player remembers it. */
function paymentFacts({ method, amount, currency, operation }: RegistrationRow): [string, string][] {
  if (method === 'exonerado') return [['Inscripción', 'Exonerado del pago']];
  // Also what an admin writes by hand in a tournament without cost.
  if (amount === 0) return [['Inscripción', METHOD_NAMES.gratis]];
  const how = method === 'efectivo' ? 'en efectivo' : `con ${METHOD_NAMES[method]}`;
  return [['Pago', `${formatMoney(amount, currency)} ${how}`], ...(operation ? [['Operación', operation] as [string, string]] : [])];
}

/** The stamps read as the states of the player's panel. */
const STAMPS = {
  confirmado: { label: 'Inscrito', tone: 'ok' },
  observado: { label: 'Necesita corrección', tone: 'bad' },
  recordatorio: { label: 'Necesita corrección', tone: 'bad' },
  rechazado: { label: 'Rechazado', tone: 'bad' },
  anulado: { label: 'Anulada', tone: 'bad' },
  reabierto: { label: 'En revisión', tone: 'wait' },
} as const satisfies Record<Notice, Letter['stamp']>;

function write(notice: Notice, registration: RegistrationRow): { subject: string } & Pick<Letter, 'lines' | 'quote' | 'after'> {
  const { tournamentName: tournament, message } = registration;
  const free = registration.method === 'gratis';
  const what = free ? 'solicitud' : 'pago';
  const reason = message ?? '';
  switch (notice) {
    case 'confirmado':
      return { subject: `Estás inscrito en ${tournament}`, lines: [`Confirmamos tu ${free ? 'solicitud' : 'inscripción'}: ya estás inscrito en ${tournament}.`] };
    case 'observado':
      return { subject: `Corrige tu pago de ${tournament}`, lines: ['El organizador revisó tu pago y pide una corrección.'], quote: { label: 'Qué corregir', text: reason } };
    case 'recordatorio':
      return { subject: `Recordatorio: falta corregir tu pago de ${tournament}`, lines: ['Todavía esperamos tu captura nueva.'], quote: { label: 'Qué corregir', text: reason } };
    case 'rechazado':
      return { subject: `No aceptamos tu ${what} de ${tournament}`, lines: [`No aceptamos tu ${what}.`], quote: { label: 'Motivo', text: reason }, after: [...refundLine(registration), AGAIN] };
    case 'anulado':
      return { subject: `Anulamos tu inscripción en ${tournament}`, lines: ['Anulamos tu inscripción.'], quote: { label: 'Motivo', text: reason }, after: [...refundLine(registration), AGAIN] };
    case 'reabierto':
      return { subject: `Tu ${what} de ${tournament} volvió a revisión`, lines: ['Todavía no está confirmada tu inscripción. Te avisaremos cuando la revisemos.'] };
  }
}

/** `url` is the player's page of this registration. */
export async function notify({ repo, mailer }: NoticeDeps, registration: RegistrationRow, notice: Notice, url: string): Promise<Delivery> {
  if (unreachable(repo, registration.playerId)) return 'none';
  const to = repo.getPlayerAccount(registration.playerId)!.email;
  const { subject, lines, ...rest } = write(notice, registration);
  const message = compose(to, subject, {
    ...rest,
    title: registration.tournamentName,
    stamp: STAMPS[notice],
    greeting: `Hola, ${registration.playerName}.`,
    lines,
    facts: paymentFacts(registration),
    action: { label: 'Ver mi inscripción', url },
  });
  return (await sendQuietly(mailer, message)) ? 'sent' : 'failed';
}

/** Reminders being sent right now: a double click must not send two. */
const reminding = new Set<number>();

/** Sends the reminder of an observed payment; it is logged only when it left, so a failed one can be tried again. */
export async function sendReminder(deps: NoticeDeps, id: number, url: string, admin: string, now: Date): Promise<Checked<string>> {
  const found = checkCanRemind(deps.repo, id, now);
  if (!found.ok) return found;
  if (reminding.has(id)) return fail('El recordatorio se está enviando.');
  reminding.add(id);
  try {
    const delivery = await notify(deps, found.value, 'recordatorio', url);
    const told = deliveryText(found.value, delivery);
    if (delivery !== 'sent') return fail(told);
    deps.repo.logRegistrationEvent(id, 'recordatorio', { author: admin });
    return ok(`Recordatorio enviado a ${found.value.playerName}.`);
  } finally {
    reminding.delete(id);
  }
}

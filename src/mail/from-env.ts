import { parseEmail } from '../domain/accounts.js';
import { ConsoleMailer, FROM_NAME, ResendMailer, TestMailer, type Mailer } from './mailer.js';

export type MailerChoice =
  | { kind: 'resend'; mailer: Mailer; message: string }
  | { kind: 'test'; mailer: Mailer; message: string }
  | { kind: 'console'; mailer: Mailer; message: string }
  | { kind: 'disabled'; mailer: null; message: string };

/** The sender as `Name <address>`, from an address alone or already written that way; null when it is neither. */
function senderFrom(text: string): string | null {
  const parts = /^(?:"([^"]*)"\s*|([^"<>]*))<([^<>]*)>$/.exec(text);
  const name = (parts?.[1] ?? parts?.[2] ?? '').trim() || FROM_NAME;
  const address = (parts?.[3] ?? text).trim();
  // Those characters would need quotes or start another header.
  return parseEmail(address).ok && !/[<>"@,;:\\\r\n]/.test(name) ? `${name} <${address}>` : null;
}

/**
 * A test mailbox first, so trying the app never writes to real people. Then Resend when both variables are set; without
 * them, the console in development and nothing in production.
 */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): MailerChoice {
  const test = env.MAIL_TEST_SMTP?.trim();
  if (test) {
    if (env.NODE_ENV === 'production') throw new Error('MAIL_TEST_SMTP es solo para pruebas: en producción nadie recibiría los correos. Quítala.');
    if (!/^smtp:\/\/[^/\s]+$/.test(test)) throw new Error('MAIL_TEST_SMTP debe ser una dirección como smtp://127.0.0.1:1025.');
    return { kind: 'test', mailer: new TestMailer(test), message: `Mail: test mailbox at ${test}, nothing reaches real addresses` };
  }
  const key = env.RESEND_API_KEY?.trim();
  const from = env.MAIL_FROM?.trim();
  if (key && from) {
    // Said here and not by the first email: a key with a line break would even end in the log.
    if (!/^re_[\w-]+$/.test(key)) throw new Error('RESEND_API_KEY no parece una clave de Resend: empieza por «re_» y no lleva espacios.');
    const sender = senderFrom(from);
    if (!sender) throw new Error('MAIL_FROM debe ser una dirección, como torneos@tu-dominio.com, o con nombre: Torneos Dota <torneos@tu-dominio.com>.');
    return { kind: 'resend', mailer: new ResendMailer(key, sender), message: 'Mail: Resend (RESEND_API_KEY)' };
  }
  // All or nothing: a half-filled configuration is a mistake to fix, never to guess around.
  if (key || from) {
    throw new Error(`Configuración de correo incompleta: falta ${key ? 'MAIL_FROM' : 'RESEND_API_KEY'}. Define RESEND_API_KEY y MAIL_FROM, o deja ambas vacías.`);
  }
  if (env.NODE_ENV !== 'production') return { kind: 'console', mailer: new ConsoleMailer(), message: 'Mail: printed here, nothing is sent (set RESEND_API_KEY and MAIL_FROM to send)' };
  return { kind: 'disabled', mailer: null, message: 'Mail disabled: players cannot create accounts until RESEND_API_KEY and MAIL_FROM are set' };
}

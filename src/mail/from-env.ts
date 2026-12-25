import { ConsoleMailer, GmailMailer, TestMailer, type Mailer } from './mailer.js';

export type MailerChoice =
  | { kind: 'gmail'; mailer: Mailer; message: string }
  | { kind: 'test'; mailer: Mailer; message: string }
  | { kind: 'console'; mailer: Mailer; message: string }
  | { kind: 'disabled'; mailer: null; message: string };

/**
 * A test mailbox first, so trying the app never writes to real people. Then Gmail when both variables are set; without
 * them, the console in development and nothing in production.
 */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): MailerChoice {
  const test = env.MAIL_TEST_SMTP?.trim();
  if (test) {
    if (env.NODE_ENV === 'production') throw new Error('MAIL_TEST_SMTP es solo para pruebas: en producción nadie recibiría los correos. Quítala.');
    if (!/^smtp:\/\/[^/\s]+$/.test(test)) throw new Error('MAIL_TEST_SMTP debe ser una dirección como smtp://127.0.0.1:1025.');
    return { kind: 'test', mailer: new TestMailer(test), message: `Mail: test mailbox at ${test}, nothing reaches real addresses` };
  }
  const user = env.MAIL_USER?.trim();
  const password = env.MAIL_APP_PASSWORD?.trim();
  if (user && password) return { kind: 'gmail', mailer: new GmailMailer(user, password), message: 'Mail: Gmail (MAIL_USER)' };
  // All or nothing: a half-filled configuration is a mistake to fix, never to guess around.
  if (user || password) {
    throw new Error(`Configuración de correo incompleta: falta ${user ? 'MAIL_APP_PASSWORD' : 'MAIL_USER'}. Define las dos variables MAIL_* o deja ambas vacías.`);
  }
  if (env.NODE_ENV !== 'production') return { kind: 'console', mailer: new ConsoleMailer(), message: 'Mail: printed here, nothing is sent (set MAIL_USER and MAIL_APP_PASSWORD to send)' };
  return { kind: 'disabled', mailer: null, message: 'Mail disabled: players cannot create accounts until MAIL_USER and MAIL_APP_PASSWORD are set' };
}

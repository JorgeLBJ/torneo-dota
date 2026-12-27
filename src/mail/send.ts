import { maskEmail } from '../domain/accounts.js';
import type { Mailer, MailMessage } from './mailer.js';

/** Sends without ever throwing: a notice that cannot leave must not undo what it tells about. The reason goes to the log. */
export async function sendQuietly(mailer: Mailer | null, message: MailMessage): Promise<boolean> {
  if (!mailer) return false;
  try {
    await mailer.send(message);
    return true;
  } catch (error) {
    console.error(`Could not send an email to ${maskEmail(message.to)}: ${(error as Error).message}`);
    return false;
  }
}

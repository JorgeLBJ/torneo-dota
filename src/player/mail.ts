import { fail, ok, type Checked } from '../checked.js';
import { issueCode, reissueCode, type CodeRequest } from '../auth/email-code.js';
import { codeMessage } from '../mail/messages.js';
import { maskEmail } from '../domain/accounts.js';
import type { PlayerDeps } from './context.js';

const NOT_SENT = 'No pudimos enviar el correo. Revisa que esté bien escrito y vuelve a intentarlo en unos minutos.';

/** Issues a code and sends it; the token goes to the visitor's cookie. */
export async function sendNewCode(deps: PlayerDeps, request: CodeRequest): Promise<Checked<string>> {
  if (!deps.mailer) return fail('Ahora mismo no podemos enviar correos. Vuelve a intentarlo más tarde.');
  const issued = issueCode(deps.repo, request, deps.now());
  if (!issued.ok) return issued;
  return (await deliver(deps, request.email, request.purpose, issued.value.code)) ? ok(issued.value.token) : fail(NOT_SENT);
}

/** Another code for the verification in progress, or for a corrected address. */
export async function sendAnotherCode(deps: PlayerDeps, token: string, purpose: CodeRequest['purpose'], email?: string): Promise<Checked<string>> {
  if (!deps.mailer) return fail('Ahora mismo no podemos enviar correos. Vuelve a intentarlo más tarde.');
  const issued = reissueCode(deps.repo, token, deps.now(), email);
  if (!issued.ok) return issued;
  return (await deliver(deps, issued.value.email, purpose, issued.value.code)) ? ok(issued.value.email) : fail(NOT_SENT);
}

/** False when it could not be sent; the reason stays in the log, without the code or the whole address. */
export async function deliver(deps: PlayerDeps, email: string, purpose: CodeRequest['purpose'], code: string): Promise<boolean> {
  try {
    await deps.mailer!.send(codeMessage(email, purpose, code));
    return true;
  } catch (error) {
    console.error(`Could not send a ${purpose} code to ${maskEmail(email)}: ${(error as Error).message}`);
    return false;
  }
}

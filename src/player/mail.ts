import { fail, ok, type Checked } from '../checked.js';
import { issueCode, reissueCode, type CodeRequest, undoReissue } from '../auth/email-code.js';
import { codeMessage } from '../mail/messages.js';
import { sendQuietly } from '../mail/send.js';
import type { PlayerDeps } from './context.js';
import type { Verification } from './session.js';

const NOT_SENT = 'No pudimos enviar el correo. Revisa que esté bien escrito y vuelve a intentarlo en unos minutos.';

const NO_MAIL = 'Ahora mismo no podemos enviar correos. Vuelve a intentarlo más tarde.';

/**
 * Gives a code to a visitor within their part of what the email, and the whole mailbox, may use in a day. Only a code
 * really issued counts: insisting too soon must not shut anybody out.
 */
function forVisitor<T>(deps: PlayerDeps, visitor: string, email: string, issue: () => Checked<T>): Checked<T> {
  const { codesPerEmail, codesPerVisitor } = deps.limits;
  const key = `${visitor} ${email}`;
  if (codesPerVisitor.isFull(visitor)) return fail('Ya se pidieron muchos códigos desde tu conexión. Vuelve a intentarlo mañana o escribe al organizador.');
  if (codesPerEmail.isFull(key)) return fail('Ya pediste muchos códigos para este correo. Vuelve a intentarlo mañana o escribe al organizador.');
  const issued = issue();
  if (issued.ok) {
    codesPerEmail.consume(key);
    codesPerVisitor.consume(visitor);
  }
  return issued;
}

/** A code that could not be sent costs nothing: a mailbox that fails for a while must not use up anybody's day. */
function giveBack(deps: PlayerDeps, visitor: string, email: string): void {
  deps.repo.unlogCodeSend(email);
  deps.limits.codesPerEmail.refund(`${visitor} ${email}`);
  deps.limits.codesPerVisitor.refund(visitor);
}

/** A new code, not sent yet. `visitor` is the address of who asks (see `clientKey`). */
export const newCodeFor = (deps: PlayerDeps, visitor: string, request: CodeRequest) =>
  forVisitor(deps, visitor, request.email, () => issueCode(deps.repo, request, deps.now()));

/** Another code for the verification in progress, or for a corrected address; not sent yet. */
export const anotherCodeFor = (deps: PlayerDeps, visitor: string, { token, pending }: Verification, email = pending.email) =>
  forVisitor(deps, visitor, email, () => reissueCode(deps.repo, token, deps.now(), email));

/** Issues a code and sends it; the token goes to the visitor's cookie. */
export async function sendNewCode(deps: PlayerDeps, visitor: string, request: CodeRequest): Promise<Checked<string>> {
  if (!deps.mailer) return fail(NO_MAIL);
  const issued = newCodeFor(deps, visitor, request);
  if (!issued.ok) return issued;
  if (await deliver(deps, request.email, request.purpose, issued.value.code)) return ok(issued.value.token);
  giveBack(deps, visitor, request.email);
  return fail(NOT_SENT);
}

/** Returns the address the new code went to. */
export async function sendAnotherCode(deps: PlayerDeps, visitor: string, verification: Verification, email?: string): Promise<Checked<string>> {
  if (!deps.mailer) return fail(NO_MAIL);
  const issued = anotherCodeFor(deps, visitor, verification, email);
  if (!issued.ok) return issued;
  if (await deliver(deps, issued.value.email, verification.pending.purpose, issued.value.code)) return ok(issued.value.email);
  undoReissue(deps.repo, issued.value);
  giveBack(deps, visitor, issued.value.email);
  return fail(NOT_SENT);
}

/** False when it could not be sent. */
export const deliver = (deps: PlayerDeps, email: string, purpose: CodeRequest['purpose'], code: string): Promise<boolean> =>
  sendQuietly(deps.mailer, codeMessage(email, purpose, code));

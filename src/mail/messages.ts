import type { CodePurpose } from '../db/repository.js';
import type { MailMessage } from './mailer.js';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One paragraph per item; the plain text and the HTML always say the same. */
export function compose(to: string, subject: string, paragraphs: string[], action?: { label: string; url: string }): MailMessage {
  const text = [...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : []), 'Torneos Dota'].join('\n\n');
  const body = paragraphs.map((line) => `<p style="margin:0 0 16px">${escape(line).replace(/\n/g, '<br>')}</p>`).join('');
  const button = action ? `<p style="margin:0 0 24px"><a href="${escape(action.url)}" style="display:inline-block;padding:12px 22px;background:#c8aa6e;color:#171207;font-weight:700;text-decoration:none">${escape(action.label)}</a></p>` : '';
  const html = `<div style="max-width:520px;margin:0 auto;padding:24px;font:16px/1.5 Arial,sans-serif;color:#1b1c20">${body}${button}<p style="margin:0;color:#6b6964;font-size:14px">Torneos Dota</p></div>`;
  return { to, subject, text, html };
}

const WHY: Record<CodePurpose, string> = {
  signup: 'Escríbelo en la página para crear tu cuenta.',
  activate: 'Escríbelo en la página para activar tu cuenta.',
  login: 'Escríbelo en la página para verificar tu correo y entrar.',
  reset: 'Escríbelo en la página para crear una contraseña nueva.',
  email: 'Escríbelo en la página para cambiar el correo de tu cuenta.',
};

export const codeMessage = (to: string, purpose: CodePurpose, code: string): MailMessage =>
  compose(to, `${code} es tu código de Torneos Dota`, [
    `Tu código es ${code}. Vale por 10 minutos.`,
    WHY[purpose],
    'Si no lo pediste, ignora este correo: nadie puede usar el código sin él. Nunca te lo pediremos por mensaje ni por llamada.',
  ]);

import type { CodePurpose } from '../db/repository.js';
import { HEADER, type Letter, renderHtml, renderText } from './layout.js';
import type { MailMessage } from './mailer.js';

export function compose(to: string, subject: string, letter: Letter): MailMessage {
  return { to, subject, text: renderText(letter), html: renderHtml(subject, letter), attachments: [HEADER] };
}

const CODE: Record<CodePurpose, { title: string; use: string }> = {
  signup: { title: 'Tu código para crear tu cuenta', use: 'Escríbelo en la página para crear tu cuenta.' },
  login: { title: 'Tu código para verificar tu correo', use: 'Escríbelo en la página para verificar tu correo y entrar.' },
  reset: { title: 'Tu código para cambiar tu contraseña', use: 'Escríbelo en la página para crear una contraseña nueva.' },
  email: { title: 'Tu código para cambiar tu correo', use: 'Escríbelo en la página para cambiar el correo de tu cuenta.' },
};

const NOT_YOURS = 'Si no lo pediste, ignora este correo y no compartas el código: nunca te lo pediremos por mensaje ni por llamada.';

export function codeMessage(to: string, purpose: CodePurpose, code: string): MailMessage {
  const { title, use } = CODE[purpose];
  return compose(to, `${code} es tu código de Torneos Dota`, { title, code, lines: [`${use} Vale por 10 minutos.`], small: NOT_YOURS });
}

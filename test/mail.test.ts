import { describe, expect, it } from 'vitest';
import { mailerFromEnv } from '../src/mail/from-env.js';
import { codeMessage, compose } from '../src/mail/messages.js';

describe('mail', () => {
  it('picks the mailbox from the environment, all or nothing', () => {
    expect(mailerFromEnv({ MAIL_USER: 'a@gmail.com', MAIL_APP_PASSWORD: 'abcd efgh' }).kind).toBe('gmail');
    expect(mailerFromEnv({}).kind).toBe('console');
    expect(mailerFromEnv({ NODE_ENV: 'production' })).toMatchObject({ kind: 'disabled', mailer: null });
    expect(() => mailerFromEnv({ MAIL_USER: 'a@gmail.com' })).toThrow('MAIL_APP_PASSWORD');
    expect(() => mailerFromEnv({ MAIL_APP_PASSWORD: 'abcd' })).toThrow('MAIL_USER');
  });

  it('writes the code in the subject and the same text in both versions', () => {
    const message = codeMessage('nayra@correo.example', 'signup', '482910');
    expect(message.subject).toBe('482910 es tu código de Torneos Dota');
    for (const version of [message.text, message.html]) expect(version).toContain('Tu código es 482910. Vale por 10 minutos.');
  });

  it('never lets a name or a reason become markup', () => {
    const { html } = compose('a@b.example', 'Hola', ['<img src=x> "Nay"'], { label: 'Ver', url: 'https://x.example/?a=1&b="2"' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x&gt; &quot;Nay&quot;');
    expect(html).toContain('?a=1&amp;b=&quot;2&quot;');
  });
});

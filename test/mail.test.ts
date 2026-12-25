import { createServer, type AddressInfo } from 'node:net';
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

  it('uses the test mailbox when there is one, before any real account, and never in production', () => {
    const test = { MAIL_TEST_SMTP: 'smtp://127.0.0.1:1025' };
    expect(mailerFromEnv(test).kind).toBe('test');
    expect(mailerFromEnv({ ...test, MAIL_USER: 'a@gmail.com', MAIL_APP_PASSWORD: 'abcd' }).kind).toBe('test');
    expect(() => mailerFromEnv({ ...test, NODE_ENV: 'production' })).toThrow('MAIL_TEST_SMTP');
    expect(() => mailerFromEnv({ MAIL_TEST_SMTP: 'localhost' })).toThrow('MAIL_TEST_SMTP');
  });

  it('hands the message over by SMTP', async () => {
    const received: string[] = [];
    const server = createServer((socket) => {
      let inBody = false;
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        const text = chunk.toString();
        received.push(text);
        if (inBody && !text.endsWith('\r\n.\r\n')) return;
        const reply = inBody ? '250 ok' : /^DATA/.test(text) ? '354 go' : /^QUIT/.test(text) ? '221 bye' : '250 ok';
        inBody = !inBody && /^DATA/.test(text);
        socket.write(`${reply}\r\n`);
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { mailer } = mailerFromEnv({ MAIL_TEST_SMTP: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}` });
      await mailer!.send(codeMessage('nayra@correo.example', 'signup', '482910'));
    } finally {
      server.close();
    }
    expect(received.join('')).toContain('RCPT TO:<nayra@correo.example>');
    expect(received.join('')).toContain('482910');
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

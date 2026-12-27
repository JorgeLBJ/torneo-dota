import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mailerFromEnv } from '../src/mail/from-env.js';
import { codeMessage, compose } from '../src/mail/messages.js';

/** What a person reads of the page, without its hidden preview line. */
const seen = (html: string): string => html.replace(/<head>[\s\S]*?<\/head>|<div data-preview[\s\S]*?<\/div>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const RESEND = { RESEND_API_KEY: 're_test_123', MAIL_FROM: 'torneos@correo.example' };
afterEach(() => vi.unstubAllGlobals());

describe('mail', () => {
  it('picks the mailbox from the environment, all or nothing', () => {
    expect(mailerFromEnv(RESEND).kind).toBe('resend');
    expect(mailerFromEnv({}).kind).toBe('console');
    expect(mailerFromEnv({ NODE_ENV: 'production' })).toMatchObject({ kind: 'disabled', mailer: null });
    expect(() => mailerFromEnv({ RESEND_API_KEY: RESEND.RESEND_API_KEY })).toThrow('falta MAIL_FROM');
    expect(() => mailerFromEnv({ MAIL_FROM: RESEND.MAIL_FROM })).toThrow('falta RESEND_API_KEY');
  });

  it('stops at a key or an address that cannot work, without showing the key', () => {
    for (const key of ['abcd efgh', 're_uno\nre_dos']) {
      const start = () => mailerFromEnv({ ...RESEND, RESEND_API_KEY: key });
      expect(start).toThrow('RESEND_API_KEY no parece una clave de Resend');
      expect(start).not.toThrow(key);
    }
    for (const from of ['torneos', 'Torneos <torneos>', 'Torneos torneos@correo.example', 'Uno <uno@correo.example>, Dos <dos@correo.example>', 'Uno\nBcc: x <uno@correo.example>']) {
      expect(() => mailerFromEnv({ ...RESEND, MAIL_FROM: from }), from).toThrow('MAIL_FROM debe ser una dirección');
    }
  });

  it('takes the sender with or without a name, the way Resend shows it', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"id":"1"}'));
    vi.stubGlobal('fetch', fetch);
    const senders = {
      'torneos@correo.example': 'Torneos Dota <torneos@correo.example>',
      '<torneos@correo.example>': 'Torneos Dota <torneos@correo.example>',
      'Copa Perú <torneos@correo.example>': 'Copa Perú <torneos@correo.example>',
      '"Copa Perú" <torneos@correo.example>': 'Copa Perú <torneos@correo.example>',
    };
    for (const [from, sent] of Object.entries(senders)) {
      await mailerFromEnv({ ...RESEND, MAIL_FROM: from }).mailer!.send(codeMessage('nayra@correo.example', 'signup', '482910'));
      expect(JSON.parse(fetch.mock.lastCall![1].body as string).from).toBe(sent);
    }
  });

  it('hands the message over to Resend, picture included', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"id":"1"}'));
    vi.stubGlobal('fetch', fetch);
    const message = codeMessage('nayra@correo.example', 'signup', '482910');
    await mailerFromEnv(RESEND).mailer!.send(message);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer re_test_123');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    const [picture] = message.attachments;
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Torneos Dota <torneos@correo.example>',
      to: ['nayra@correo.example'],
      subject: '482910 es tu código de Torneos Dota',
      text: message.text,
      html: message.html,
      attachments: [{ filename: picture!.filename, content: picture!.content.toString('base64'), content_type: 'image/jpeg', content_id: picture!.cid }],
    });
  });

  it('says why Resend refused a message, without addresses, or that it did not answer', async () => {
    const send = () => mailerFromEnv(RESEND).mailer!.send(codeMessage('nayra@correo.example', 'signup', '482910'));
    vi.stubGlobal('fetch', async () => Response.json({ name: 'validation_error', message: 'You can only send testing emails to your own email address (duenio@correo.example).' }, { status: 403 }));
    await expect(send()).rejects.toThrow('Resend 403 validation_error: You can only send testing emails to your own email address (…).');
    vi.stubGlobal('fetch', async () => new Response('<html>', { status: 502 }));
    await expect(send()).rejects.toThrow('Resend 502');
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) }); });
    await expect(send()).rejects.toThrow('Resend did not answer: ENOTFOUND');
  });

  it('uses the test mailbox when there is one, before any real account, and never in production', () => {
    const test = { MAIL_TEST_SMTP: 'smtp://127.0.0.1:1025' };
    expect(mailerFromEnv(test).kind).toBe('test');
    expect(mailerFromEnv({ ...test, ...RESEND }).kind).toBe('test');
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
    const mail = received.join('');
    expect(mail).toContain('482910');
    // Text and page as alternatives, and the picture beside the page that shows it.
    for (const part of ['multipart/alternative', 'multipart/related', 'text/plain', 'text/html', 'Content-Type: image/jpeg', 'Content-Disposition: inline', 'Content-ID: <']) expect(mail).toContain(part);
  });

  it('writes the code in the subject, and once and whole in the page, so it can be copied', () => {
    const message = codeMessage('nayra@correo.example', 'signup', '482910');
    expect(message.subject).toBe('482910 es tu código de Torneos Dota');
    expect(message.text).toBe(
      [
        'Tu código es 482910. Escríbelo en la página para crear tu cuenta. Vale por 10 minutos.',
        'Si no lo pediste, ignora este correo y no compartas el código: nunca te lo pediremos por mensaje ni por llamada.',
        'Torneos Dota',
      ].join('\n\n'),
    );
    expect(seen(message.html).match(/482910/g)).toHaveLength(1);
    expect(seen(message.html)).toContain('Vale por 10 minutos.');
    expect(seen(message.html)).toContain('nunca te lo pediremos por mensaje ni por llamada.');
  });

  it('says what each code is for', () => {
    const titles = (['signup', 'login', 'reset', 'email'] as const).map((purpose) => /<h1[^>]*>([^<]*)</.exec(codeMessage('a@b.example', purpose, '482910').html)![1]);
    expect(titles).toEqual(['Tu código para crear tu cuenta', 'Tu código para verificar tu correo', 'Tu código para cambiar tu contraseña', 'Tu código para cambiar tu correo']);
  });

  it('carries its picture inside, with a text for whoever does not see it', () => {
    const { html, attachments } = codeMessage('nayra@correo.example', 'signup', '482910');
    const [image] = [...html.matchAll(/<img[^>]*>/g)];
    expect(image![0]).toContain('alt="Torneos Dota"');
    expect(attachments).toHaveLength(1);
    expect(image![0]).toContain(`src="cid:${attachments[0]!.cid}"`);
    expect(attachments[0]).toMatchObject({ contentType: 'image/jpeg', contentDisposition: 'inline' });
    expect(attachments[0]!.content.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(attachments[0]!.content.length).toBeLessThan(80_000);
    // Nothing else is fetched from anywhere when the message is opened.
    expect(html).not.toMatch(/src="http|url\(|<link|<script/);
  });

  it('says the same in the page and in the plain text', () => {
    const { text, html } = compose('a@b.example', 'Asunto', {
      title: 'Copa Aurora',
      stamp: { label: 'Rechazado', tone: 'bad' },
      greeting: 'Hola, Nayra.',
      lines: ['No aceptamos tu pago.'],
      quote: { label: 'Motivo', text: 'No llegó.\nRevisa el número.' },
      after: ['Te devolveremos S/ 30.00.'],
      facts: [['Pago', 'S/ 30.00 con Yape']],
      action: { label: 'Ver mi inscripción', url: 'https://x.example/cuenta/inscripciones/1' },
    });
    expect(text).toBe('Hola, Nayra.\n\nNo aceptamos tu pago.\n\nMotivo: No llegó.\nRevisa el número.\n\nTe devolveremos S/ 30.00.\n\nPago: S/ 30.00 con Yape\n\nVer mi inscripción: https://x.example/cuenta/inscripciones/1\n\nTorneos Dota');
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('No llegó.<br>Revisa el número.');
    expect(html).toContain('href="https://x.example/cuenta/inscripciones/1"');
    for (const part of ['Copa Aurora', 'Rechazado', 'Hola, Nayra.', 'Motivo', 'Te devolveremos S/ 30.00.', 'Pago', 'S/ 30.00 con Yape', 'Ver mi inscripción']) expect(seen(html)).toContain(part);
  });

  it('never lets a name or a reason become markup', () => {
    const nasty = '<img src=x> "Nay"';
    const { html } = compose('a@b.example', nasty, {
      title: nasty,
      stamp: { label: nasty, tone: 'ok' },
      greeting: nasty,
      lines: [nasty],
      quote: { label: nasty, text: nasty },
      facts: [[nasty, nasty]],
      after: [nasty],
      small: nasty,
      action: { label: nasty, url: 'https://x.example/?a=1&b="2"' },
    });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('"Nay"');
    // Subject, preview (quote: 2), title, stamp, greeting, line, quote (2), fact (2), after, small print and button.
    expect(html.match(/&lt;img src=x&gt; &quot;Nay&quot;/g)).toHaveLength(14);
    expect(html).toContain('?a=1&amp;b=&quot;2&quot;');
  });
});

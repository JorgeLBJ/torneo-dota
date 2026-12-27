import { createTransport, type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

/** A file inside a message; the page shows it as `cid:<cid>`. */
export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  contentDisposition: 'inline';
  cid: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text; `html` says the same with the look of the site. */
  text: string;
  html: string;
  /** What `html` shows. */
  attachments: MailAttachment[];
}

/** Port: how a message leaves the application. `send` rejects when it could not be handed over. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const TIMEOUT_MS = 10_000;

/** Who the messages come from when the settings give no name. */
export const FROM_NAME = 'Torneos Dota';

/** Resend over HTTPS. `from` is `Name <address>`, the address of a domain verified there: that signature is what keeps the messages out of spam. */
export class ResendMailer implements Mailer {
  constructor(private readonly apiKey: string, private readonly from: string) {}

  async send({ to, subject, text, html, attachments }: MailMessage): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // Resend turns away requests that do not say what sends them.
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'node' },
      body: JSON.stringify({
        from: this.from,
        to: [to],
        subject,
        text,
        html,
        attachments: attachments.map(({ filename, content, contentType, cid }) => ({ filename, content: content.toString('base64'), content_type: contentType, content_id: cid })),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: Error & { cause?: { code?: string } }) => {
      throw new Error(`Resend did not answer: ${error.cause?.code ?? error.message}`);
    });
    const answer = (await response.json().catch(() => ({}))) as { name?: string; message?: string };
    if (response.ok) return;
    // Its messages may name an address, and this one ends in the log.
    const reason = [answer.name, answer.message?.replace(/[^\s(<`]+@[^\s)>`]+/g, '…')].filter(Boolean).join(': ');
    throw new Error(`Resend ${response.status} ${reason}`.trim());
  }
}

/** A local mailbox such as Mailpit or MailHog: it keeps every message to look at, and nothing reaches anybody. */
export class TestMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(url: string) {
    this.transport = createTransport({ url, connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS } satisfies SMTPTransport.Options);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: { name: FROM_NAME, address: 'torneos@correo.example' }, ...message });
  }
}

/** Development: the message is printed instead of sent, code included. Never used in production. */
export class ConsoleMailer implements Mailer {
  async send({ to, subject, text }: MailMessage): Promise<void> {
    console.log(`\n--- Correo para ${to}\n${subject}\n\n${text}\n---\n`);
  }
}

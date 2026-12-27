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

abstract class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(private readonly from: string, server: SMTPTransport.Options) {
    this.transport = createTransport({ ...server, connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: { name: 'Torneos Dota', address: this.from }, ...message });
  }
}

/** Gmail over SMTP with an app password: the account's own password is never used here. */
export class GmailMailer extends SmtpMailer {
  constructor(user: string, appPassword: string) {
    // Google shows it in groups of four; the spaces are not part of it.
    super(user, { host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass: appPassword.replace(/\s+/g, '') } });
  }
}

/** A local mailbox such as Mailpit or MailHog: it keeps every message to look at, and nothing reaches anybody. */
export class TestMailer extends SmtpMailer {
  constructor(url: string) {
    super('torneos@correo.example', { url });
  }
}

/** Development: the message is printed instead of sent, code included. Never used in production. */
export class ConsoleMailer implements Mailer {
  async send({ to, subject, text }: MailMessage): Promise<void> {
    console.log(`\n--- Correo para ${to}\n${subject}\n\n${text}\n---\n`);
  }
}

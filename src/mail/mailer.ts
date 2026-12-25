import { createTransport, type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text; `html` says the same with a little format. */
  text: string;
  html: string;
}

/** Port: how a message leaves the application. `send` rejects when it could not be handed over. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const TIMEOUT_MS = 10_000;

/** Gmail over SMTP with an app password: the account's own password is never used here. */
export class GmailMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(private readonly user: string, appPassword: string) {
    this.transport = createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      // Google shows it in groups of four; the spaces are not part of it.
      auth: { user, pass: appPassword.replace(/\s+/g, '') },
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: { name: 'Torneos Dota', address: this.user }, ...message });
  }
}

/** Development: the message is printed instead of sent, code included. Never used in production. */
export class ConsoleMailer implements Mailer {
  async send({ to, subject, text }: MailMessage): Promise<void> {
    console.log(`\n--- Correo para ${to}\n${subject}\n\n${text}\n---\n`);
  }
}

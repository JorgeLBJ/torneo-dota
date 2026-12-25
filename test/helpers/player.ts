import type { AppConfig } from '../../src/app.js';
import type { PlayerSource, PlayerSummary } from '../../src/dota/players.js';
import { DotaLookupError } from '../../src/dota/source.js';
import type { Mailer, MailMessage } from '../../src/mail/mailer.js';
import { hashPassword } from '../../src/auth/password.js';
import { makeApp, type TestApp } from './app.js';

/** Keeps every message instead of sending it. `fail` makes the next ones bounce. */
export class MemoryMailer implements Mailer {
  sent: MailMessage[] = [];
  fail = false;
  async send(message: MailMessage): Promise<void> {
    if (this.fail) throw new Error('smtp down');
    this.sent.push(message);
  }
  /** The six digits of the latest message to an address. */
  codeFor(email: string): string {
    const message = this.sent.filter((item) => item.to === email).at(-1);
    const code = message && /\b\d{6}\b/.exec(message.subject)?.[0];
    if (!code) throw new Error(`No code was sent to ${email}`);
    return code;
  }
}

/** Dota as the tests want it: a nickname per ID, or an error. */
export class StubDota implements PlayerSource {
  answers = new Map<number, Partial<PlayerSummary> | 'not_found' | 'unavailable'>();
  asked: number[] = [];
  async fetch(accountId: number): Promise<PlayerSummary> {
    this.asked.push(accountId);
    const answer = this.answers.get(accountId) ?? 'not_found';
    if (typeof answer === 'string') throw new DotaLookupError(answer, answer);
    return { accountId, nick: null, rankTier: null, leaderboardRank: null, ...answer };
  }
}

export const PLAYER_PASSWORD = 'radiant2027';
let passwordHash: Promise<string> | undefined;

export interface PlayerApp extends TestApp {
  mail: MemoryMailer;
  dota: StubDota;
  clock: { now: Date };
  wait(ms: number): void;
  /** A player with a verified account, without going through the forms. */
  addPlayer(over?: { name?: string; email?: string; mmr?: number | null; accountId?: number | null; region?: string }): Promise<{ id: number; email: string }>;
  /** Signs a player in and returns the Cookie header value. */
  enter(email: string, password?: string): Promise<string>;
}

/** The app with a mailbox and a Dota of its own, and a clock the test moves. */
export async function makePlayerApp(config: Partial<AppConfig> = {}): Promise<PlayerApp> {
  const mail = new MemoryMailer();
  const dota = new StubDota();
  const clock = { now: new Date('2026-12-25T15:00:00.000Z') };
  const t = await makeApp({ mailer: mail, playerSource: dota, now: () => clock.now, ...config });
  return {
    ...t,
    mail,
    dota,
    clock,
    wait: (ms) => void (clock.now = new Date(clock.now.getTime() + ms)),
    async addPlayer({ name = 'Nayra', email = `${name.toLowerCase()}@correo.example`, mmr = 4310, accountId = null, region = 'PE' } = {}) {
      const player = t.repo.createPoolPlayer({ name, region, mmr, accountId, status: 'confirmado', notes: null, roles: [] }, { declared: true });
      t.repo.createPlayerAccount({ playerId: player.id, email, passwordHash: await (passwordHash ??= hashPassword(PLAYER_PASSWORD)) });
      return { id: player.id, email };
    },
    async enter(email, password = PLAYER_PASSWORD) {
      const res = await t.post('/cuenta/entrar', { email, pass: password });
      return cookiesOf(res);
    },
  };
}

/** The cookies a response sets, as the next request sends them; `before` keeps the ones already held. */
export function cookiesOf(res: Response, before = ''): string {
  const jar = new Map(before.split('; ').filter(Boolean).map((pair) => [pair.slice(0, pair.indexOf('=')), pair] as const));
  for (const raw of res.headers.getSetCookie()) {
    const pair = raw.split(';')[0]!;
    const name = pair.slice(0, pair.indexOf('='));
    if (/max-age=0/i.test(raw)) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
}

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { issueCode, redeemCode, reissueCode } from '../src/auth/email-code.js';
import { createPlayerSession, destroyPlayerSession, PLAYER_SESSION_TTL_MS, resolvePlayerSession, tokenHash } from '../src/auth/player-session.js';
import { CODES_PER_DAY, CODES_PER_EMAIL, CODES_PER_VISITOR, maskEmail, parseCode, parseEmail, parseNewPassword } from '../src/domain/accounts.js';
import { openDatabase } from '../src/db/open.js';
import { createRepository, type PoolPlayerInput, type Repository } from '../src/db/repository.js';
import { migrationsUpTo } from './helpers/schema.js';

let db: Database.Database;
let repo: Repository;
let clock: Date;
const now = () => clock;
const wait = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const input = (over: Partial<PoolPlayerInput> = {}): PoolPlayerInput => ({
  name: 'Nayra',
  region: 'PE',
  mmr: 4310,
  accountId: 123456789,
  notes: null,
  roles: [],
  ...over,
});
const withAccount = (email = 'nayra@correo.example', over: Partial<PoolPlayerInput> = {}) => {
  return repo.createPoolPlayer(input(over), { email, passwordHash: 'hash-1' }).id;
};

beforeEach(() => {
  clock = new Date('2026-12-25T15:00:00.000Z');
  db = openDatabase(':memory:');
  repo = createRepository(db, now);
});

describe('what the player types', () => {
  it('keeps one form of each email and refuses what is not one', () => {
    expect(parseEmail('  Nayra.Q@Correo.Example ')).toEqual({ ok: true, value: 'nayra.q@correo.example' });
    for (const bad of ['', 'nayra', 'nayra@correo', 'na yra@correo.example', 'a@b@c.example', '"x"@correo.example', `${'a'.repeat(250)}@x.example`]) {
      expect(parseEmail(bad)).toEqual({ ok: false, error: 'Escribe un correo válido.' });
    }
  });

  it('hides the middle of an address', () => {
    expect(maskEmail('nayra@correo.example')).toBe('n•••a@correo.example');
    expect(maskEmail('n@correo.example')).toBe('n•••@correo.example');
  });

  it('takes a code pasted with spaces, and passwords from 8 characters', () => {
    expect(parseCode(' 482 910 ')).toEqual({ ok: true, value: '482910' });
    expect(parseCode('48291')).toEqual({ ok: false, error: 'Escribe los 6 dígitos del código.' });
    expect(parseNewPassword('12345678').ok).toBe(true);
    expect(parseNewPassword('1234567')).toEqual({ ok: false, error: 'Escribe una contraseña de 8 caracteres o más.' });
  });
});

describe('player accounts', () => {
  it('puts somebody in the registry together with their account', () => {
    const id = withAccount();
    expect(repo.getPoolPlayer(id)).toMatchObject({ email: 'nayra@correo.example', emailVerified: true, blocked: false, mmrDeclared: true, checkedAt: null });
    expect(repo.getPlayerAccount(id)).toMatchObject({ email: 'nayra@correo.example', passwordHash: 'hash-1', emailVerifiedAt: '2026-12-25T15:00:00.000Z' });
  });

  it('never gives one email or one Dota ID to two players', () => {
    withAccount();
    expect(() => withAccount('nayra@correo.example', { name: 'Otra', accountId: 5 })).toThrow(/UNIQUE/);
    expect(() => withAccount('otra@correo.example', { name: 'Copia' })).toThrow(/UNIQUE/);
    // Neither attempt leaves half a player behind.
    expect(db.prepare('SELECT name FROM pool_players').pluck().all()).toEqual(['Nayra']);
  });

  it('keeps a session until it ends, is closed or the account is blocked', () => {
    const id = withAccount();
    const token = createPlayerSession(repo, id, now());
    expect(resolvePlayerSession(repo, token)?.name).toBe('Nayra');
    expect(db.prepare('SELECT id FROM player_sessions').pluck().all()).toEqual([tokenHash(token)]);
    expect(resolvePlayerSession(repo, 'otro')).toBeUndefined();
    destroyPlayerSession(repo, token);
    expect(resolvePlayerSession(repo, token)).toBeUndefined();

    const blocked = createPlayerSession(repo, id, now());
    repo.setPlayerBlocked(id, true);
    expect(resolvePlayerSession(repo, blocked)).toBeUndefined();
    repo.setPlayerBlocked(id, false);
    expect(resolvePlayerSession(repo, blocked)).toBeUndefined();

    const old = createPlayerSession(repo, id, now());
    wait(PLAYER_SESSION_TTL_MS);
    expect(resolvePlayerSession(repo, old)).toBeUndefined();
  });

  it('signs every device out, and drops pending codes, when the password or an admin changes the access', () => {
    const id = withAccount();
    for (const change of [() => repo.setPlayerPassword(id, 'hash-2'), () => repo.setPlayerEmail(id, 'nueva@correo.example', false)]) {
      const token = createPlayerSession(repo, id, now());
      const pending = issueCode(repo, { purpose: 'reset', email: 'nayra@correo.example', playerId: id }, now());
      change();
      expect(resolvePlayerSession(repo, token)).toBeUndefined();
      expect(pending.ok && redeemCode(repo, pending.value.token, pending.value.code, now()).ok).toBe(false);
    }
    expect(repo.getPlayerAccount(id)).toMatchObject({ email: 'nueva@correo.example', emailVerifiedAt: null, passwordHash: 'hash-2' });
  });
});

describe('MMR history and corroborating', () => {
  it('marks the MMR given at sign-up until an admin changes it', () => {
    const id = withAccount();
    expect(repo.getPoolPlayer(id)).toMatchObject({ mmrDeclared: true, checkedAt: null });
    repo.updatePoolPlayer(id, input({ name: 'Nayra Q' }), { author: 'admin' });
    expect(repo.getPoolPlayer(id)!.mmrDeclared).toBe(true);
    wait(60_000);
    repo.updatePoolPlayer(id, input({ mmr: 4500 }), { author: 'organizador' });
    expect(repo.getPoolPlayer(id)!.mmrDeclared).toBe(false);
    expect(repo.listMmrHistory(id)).toEqual([
      { mmr: 4500, origin: 'admin', author: 'organizador', createdAt: '2026-12-25T15:01:00.000Z' },
      { mmr: 4310, origin: 'player', author: null, createdAt: '2026-12-25T15:00:00.000Z' },
    ]);
  });

  it('corroborates with author and date, and asks again when the Dota ID is another', () => {
    const id = withAccount();
    repo.setPlayerChecked(id, 'admin');
    expect(repo.getPoolPlayer(id)).toMatchObject({ checkedAt: '2026-12-25T15:00:00.000Z', checkedBy: 'admin', mmrDeclared: false });
    repo.updatePoolPlayer(id, input({ mmr: 4400 }), { author: 'admin' });
    expect(repo.getPoolPlayer(id)!.checkedBy).toBe('admin');
    repo.updatePoolPlayer(id, input({ mmr: 4400, accountId: 7 }), { author: 'admin' });
    expect(repo.getPoolPlayer(id)).toMatchObject({ checkedAt: null, checkedBy: null, dotaNick: null });
  });
});

describe('email codes', () => {
  const ask = (email = 'nayra@correo.example') => {
    const issued = issueCode(repo, { purpose: 'signup', email, playerId: null, payload: { mmr: 0 } }, now());
    if (!issued.ok) throw new Error(issued.error);
    return issued.value;
  };
  const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

  it('gives back what was typed when the code is right, only once', () => {
    const { token, code } = ask();
    expect(code).toMatch(/^\d{6}$/);
    const done = redeemCode(repo, token, code, now());
    expect(done.ok && JSON.parse(done.pending.payload)).toEqual({ mmr: 0 });
    expect(redeemCode(repo, token, code, now()).ok).toBe(false);
  });

  it('stores neither the code nor the token', () => {
    const { token, code } = ask();
    const row = JSON.stringify(db.prepare('SELECT * FROM email_codes').get());
    expect(row).not.toContain(token);
    expect(row).not.toContain(`"${code}"`);
  });

  it('takes 5 tries, then not even the right code', () => {
    const { token, code } = ask();
    const errors = [1, 2, 3, 4, 5].map(() => redeemCode(repo, token, wrong(code), now()));
    expect(errors.map((e) => !e.ok && e.left)).toEqual([4, 3, 2, 1, 0]);
    expect(errors[0]).toMatchObject({ error: 'Ese código no es correcto o ya venció. Te quedan 4 intentos.' });
    expect(errors[3]).toMatchObject({ error: 'Ese código no es correcto o ya venció. Te queda 1 intento.' });
    expect(redeemCode(repo, token, code, now())).toMatchObject({ ok: false, error: 'Ese código ya venció. Pide otro.' });
  });

  it('lasts 10 minutes', () => {
    const fresh = ask();
    wait(10 * 60_000 - 1);
    expect(redeemCode(repo, fresh.token, fresh.code, now()).ok).toBe(true);
    const late = ask();
    wait(10 * 60_000);
    expect(redeemCode(repo, late.token, late.code, now()).ok).toBe(false);
  });

  it('sends another after a minute, which replaces the first and may go to a corrected address', () => {
    const first = ask('nayra@corre.example');
    wait(15_000);
    expect(reissueCode(repo, first.token, now())).toEqual({ ok: false, error: 'Podrás pedir otro código en 45 segundos.' });
    wait(45_000);
    const again = reissueCode(repo, first.token, now(), 'nayra@correo.example');
    if (!again.ok) throw new Error(again.error);
    if (again.value.code !== first.code) expect(redeemCode(repo, first.token, first.code, now()).ok).toBe(false);
    const done = redeemCode(repo, first.token, again.value.code, now());
    expect(done.ok && done.pending.email).toBe('nayra@correo.example');
  });

  it('caps the codes one address gets in a day, whoever asks', () => {
    for (let i = 0; i < CODES_PER_EMAIL; i += 1) ask();
    expect(issueCode(repo, { purpose: 'reset', email: 'nayra@correo.example', playerId: null }, now()).ok).toBe(false);
    expect(ask('otra@correo.example').code).toBeTruthy();
    wait(24 * 60 * 60_000);
    expect(ask().code).toBeTruthy();
  });

  it('caps the codes the mailbox sends in a day', () => {
    // Resend's free plan: 100 emails a day, codes and notices together.
    expect(CODES_PER_DAY).toBeLessThanOrEqual(75);
    expect(CODES_PER_VISITOR * 3).toBeLessThanOrEqual(CODES_PER_DAY);
    for (let i = 0; i < CODES_PER_DAY; i += 1) ask(`jugador${i}@correo.example`);
    const more = () => issueCode(repo, { purpose: 'signup', email: 'otra@correo.example', playerId: null }, now());
    expect(more()).toEqual({ ok: false, error: 'Hoy ya no podemos enviar más códigos. Vuelve a intentarlo mañana.' });
    wait(24 * 60 * 60_000);
    expect(more().ok).toBe(true);
  });

  it('never renews a verification from the day before, nor counts a code for it', () => {
    const old = ask();
    wait(24 * 60 * 60_000);
    expect(reissueCode(repo, old.token, now())).toEqual({ ok: false, error: 'Esta verificación ya no sirve. Empieza otra vez.' });
    expect(repo.countCodeSends(new Date(now().getTime() - 60_000).toISOString())).toBe(0);
  });
});

describe('migration 027', () => {
  it('keeps every player, previa and pick, and starts the MMR history with the value they had', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db026-')), 'x.db');
    let old = openDatabase(file, migrationsUpTo(26));
    old.exec(`
      INSERT INTO pool_players (name, region, mmr, account_id, status, created_at, updated_at) VALUES
        ('Vonn', 'EU', 5260, 86745912, 'confirmado', '2026-10-05T00:00:00.000Z', '2026-10-06T00:00:00.000Z'),
        ('Sin MMR', NULL, NULL, NULL, 'por_contactar', '2026-10-05T00:00:00.000Z', '2026-10-05T00:00:00.000Z');
      INSERT INTO pool_roles VALUES (1, 2);
      INSERT INTO tournaments (name, slug, format) VALUES ('Previa', 'previa', 'draft_league');
      INSERT INTO draft_settings (tournament_id, teams, mmr_cap, status) VALUES (1, 2, 24200, 'open');
      INSERT INTO draft_participants VALUES (1, 1);
      INSERT INTO draft_captains VALUES (1, 1, 1);
    `);
    old.close();
    old = openDatabase(file, migrationsUpTo(27));
    expect(old.prepare('SELECT name, mmr, mmr_declared, checked_at, account_id FROM pool_players ORDER BY id').all()).toEqual([
      { name: 'Vonn', mmr: 5260, mmr_declared: 0, checked_at: null, account_id: 86745912 },
      { name: 'Sin MMR', mmr: null, mmr_declared: 0, checked_at: null, account_id: null },
    ]);
    expect(old.prepare('SELECT player_id FROM draft_participants').pluck().all()).toEqual([1]);
    expect(old.prepare('SELECT player_id FROM draft_captains').pluck().all()).toEqual([1]);
    expect(old.prepare('SELECT player_id, mmr, origin, author, created_at FROM mmr_history').all()).toEqual([
      { player_id: 1, mmr: 5260, origin: 'admin', author: null, created_at: '2026-10-06T00:00:00.000Z' },
    ]);
    old.close();
  });
});

import type Database from 'better-sqlite3';

// SQL of the player accounts: access, sessions, email codes, activation links and MMR history.

export interface PlayerAccount {
  playerId: number;
  /** Lower case; it is the login. */
  email: string;
  /** Null after an admin changed the address and until the player proves it with a code. */
  emailVerifiedAt: string | null;
  passwordHash: string;
  blockedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export type CodePurpose = 'signup' | 'activate' | 'login' | 'reset' | 'email';

export interface EmailCode {
  /** SHA-256 of the token kept in the visitor's cookie. */
  id: string;
  purpose: CodePurpose;
  email: string;
  playerId: number | null;
  /** What was typed before the code was asked for, as JSON. */
  payload: string;
  codeHash: string;
  attempts: number;
  sentAt: string;
  expiresAt: string;
}

export interface PlayerInvite {
  playerId: number;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
}

export interface MmrEntry {
  mmr: number;
  origin: 'admin' | 'player';
  /** Admin username; null for the player and for values older than the history. */
  author: string | null;
  createdAt: string;
}

const ACCOUNT_COLS = `player_id AS playerId, email, email_verified_at AS emailVerifiedAt, password_hash AS passwordHash,
  blocked_at AS blockedAt, last_login_at AS lastLoginAt, created_at AS createdAt`;
const CODE_COLS = `id, purpose, email, player_id AS playerId, payload, code_hash AS codeHash, attempts,
  sent_at AS sentAt, expires_at AS expiresAt`;
const INVITE_COLS = 'player_id AS playerId, created_by AS createdBy, created_at AS createdAt, expires_at AS expiresAt';

export function createAccountStore(db: Database.Database, now: () => Date) {
  const q = {
    insertAccount: db.prepare(
      `INSERT INTO player_accounts (player_id, email, email_verified_at, password_hash, last_login_at, created_at)
       VALUES (@playerId, @email, @stamp, @passwordHash, @stamp, @stamp)`,
    ),
    accountByPlayer: db.prepare(`SELECT ${ACCOUNT_COLS} FROM player_accounts WHERE player_id = ?`),
    accountByEmail: db.prepare(`SELECT ${ACCOUNT_COLS} FROM player_accounts WHERE email = ?`),
    setPassword: db.prepare('UPDATE player_accounts SET password_hash = ? WHERE player_id = ?'),
    setEmail: db.prepare('UPDATE player_accounts SET email = @email, email_verified_at = @verifiedAt WHERE player_id = @playerId'),
    setBlocked: db.prepare('UPDATE player_accounts SET blocked_at = ? WHERE player_id = ?'),
    setLastLogin: db.prepare('UPDATE player_accounts SET last_login_at = ? WHERE player_id = ?'),

    insertSession: db.prepare('INSERT INTO player_sessions (id, player_id, expires_at) VALUES (?, ?, ?)'),
    // A blocked account has no session, whatever its cookie says.
    sessionPlayer: db
      .prepare(
        `SELECT s.player_id FROM player_sessions s JOIN player_accounts a ON a.player_id = s.player_id
          WHERE s.id = ? AND s.expires_at > ? AND a.blocked_at IS NULL`,
      )
      .pluck(),
    deleteSession: db.prepare('DELETE FROM player_sessions WHERE id = ?'),
    deleteSessionsOf: db.prepare("DELETE FROM player_sessions WHERE player_id = ? AND id <> COALESCE(?, '')"),
    purgeSessions: db.prepare('DELETE FROM player_sessions WHERE expires_at <= ?'),

    insertCode: db.prepare(
      `INSERT INTO email_codes (id, purpose, email, player_id, payload, code_hash, sent_at, expires_at)
       VALUES (@id, @purpose, @email, @playerId, @payload, @codeHash, @sentAt, @expiresAt)`,
    ),
    codeById: db.prepare(`SELECT ${CODE_COLS} FROM email_codes WHERE id = ?`),
    renewCode: db.prepare(
      'UPDATE email_codes SET email = @email, code_hash = @codeHash, attempts = 0, sent_at = @sentAt, expires_at = @expiresAt WHERE id = @id',
    ),
    restoreCode: db.prepare(
      `UPDATE email_codes SET email = @email, code_hash = @codeHash, attempts = @attempts, sent_at = @sentAt, expires_at = @expiresAt
       WHERE id = @id AND code_hash = @replacedBy`,
    ),
    countAttempt: db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?'),
    deleteCode: db.prepare('DELETE FROM email_codes WHERE id = ?'),
    deleteCodesOf: db.prepare('DELETE FROM email_codes WHERE player_id = ?'),
    purgeCodes: db.prepare('DELETE FROM email_codes WHERE sent_at <= ?'),
    logSend: db.prepare('INSERT INTO email_code_sends (email, sent_at, mailed) VALUES (?, ?, ?)'),
    unlogSend: db.prepare('DELETE FROM email_code_sends WHERE rowid = (SELECT MAX(rowid) FROM email_code_sends WHERE email = ?)'),
    purgeSends: db.prepare('DELETE FROM email_code_sends WHERE sent_at <= ?'),
    countSends: db.prepare('SELECT COUNT(*) FROM email_code_sends WHERE sent_at > ? AND mailed = 1').pluck(),
    countSendsTo: db.prepare('SELECT COUNT(*) FROM email_code_sends WHERE email = ? AND sent_at > ?').pluck(),

    saveInvite: db.prepare(
      `INSERT INTO player_invites (player_id, token_hash, created_by, created_at, expires_at)
       VALUES (@playerId, @tokenHash, @createdBy, @createdAt, @expiresAt)
       ON CONFLICT(player_id) DO UPDATE SET token_hash = excluded.token_hash, created_by = excluded.created_by,
         created_at = excluded.created_at, expires_at = excluded.expires_at`,
    ),
    inviteByToken: db.prepare(`SELECT ${INVITE_COLS} FROM player_invites WHERE token_hash = ? AND expires_at > ?`),
    inviteOfPlayer: db.prepare(`SELECT ${INVITE_COLS} FROM player_invites WHERE player_id = ?`),
    deleteInvite: db.prepare('DELETE FROM player_invites WHERE player_id = ?'),

    insertMmr: db.prepare('INSERT INTO mmr_history (player_id, mmr, origin, author, created_at) VALUES (?, ?, ?, ?, ?)'),
    listMmr: db.prepare('SELECT mmr, origin, author, created_at AS createdAt FROM mmr_history WHERE player_id = ? ORDER BY id DESC'),
  };

  const accountOf = (playerId: number) => q.accountByPlayer.get(playerId) as PlayerAccount | undefined;
  /** Ends every session of the player and forgets their pending codes: whoever held them has to sign in again. */
  const signOutEverywhere = (playerId: number): void => {
    q.deleteSessionsOf.run(playerId, null);
    q.deleteCodesOf.run(playerId);
  };

  return {
    /** Adds one line to the player's MMR history. */
    logMmr(playerId: number, entry: Omit<MmrEntry, 'createdAt'>): void {
      q.insertMmr.run(playerId, entry.mmr, entry.origin, entry.author, now().toISOString());
    },

    api: {
      /** Gives an existing player their account, with the email already proven; an activation link stops working. */
      createPlayerAccount(input: { playerId: number; email: string; passwordHash: string }): PlayerAccount {
        return db.transaction(() => {
          q.insertAccount.run({ ...input, stamp: now().toISOString() });
          q.deleteInvite.run(input.playerId);
          return accountOf(input.playerId)!;
        })();
      },
      getPlayerAccount: accountOf,
      getPlayerAccountByEmail: (email: string) => q.accountByEmail.get(email) as PlayerAccount | undefined,
      /** A new password signs every device out. */
      setPlayerPassword(playerId: number, passwordHash: string): void {
        db.transaction(() => {
          q.setPassword.run(passwordHash, playerId);
          signOutEverywhere(playerId);
        })();
      },
      /** `verified: false` is an admin's change: it signs the player out, who proves the address when they come back. */
      setPlayerEmail(playerId: number, email: string, verified: boolean): void {
        db.transaction(() => {
          q.setEmail.run({ playerId, email, verifiedAt: verified ? now().toISOString() : null });
          if (verified) q.deleteCodesOf.run(playerId);
          else signOutEverywhere(playerId);
        })();
      },
      setPlayerBlocked(playerId: number, blocked: boolean): void {
        db.transaction(() => {
          q.setBlocked.run(blocked ? now().toISOString() : null, playerId);
          if (blocked) signOutEverywhere(playerId);
        })();
      },
      touchPlayerLogin(playerId: number): void {
        q.setLastLogin.run(now().toISOString(), playerId);
      },

      createPlayerSession(id: string, playerId: number, expiresAt: string): void {
        q.purgeSessions.run(now().toISOString());
        q.insertSession.run(id, playerId, expiresAt);
      },
      /** The signed-in player's id, or undefined when the session ended or the account is blocked. */
      getPlayerOfSession: (id: string) => q.sessionPlayer.get(id, now().toISOString()) as number | undefined,
      deletePlayerSession(id: string): void {
        q.deleteSession.run(id);
      },

      createEmailCode(input: Omit<EmailCode, 'attempts'>): void {
        q.insertCode.run(input);
      },
      getEmailCode: (id: string) => q.codeById.get(id) as EmailCode | undefined,
      renewEmailCode(input: Pick<EmailCode, 'id' | 'email' | 'codeHash' | 'sentAt' | 'expiresAt'>): void {
        q.renewCode.run(input);
      },
      /** Brings back a code as it was, unless the one that replaced it (`replacedBy`, its hash) was itself replaced since. */
      restoreEmailCode({ id, email, codeHash, attempts, sentAt, expiresAt }: EmailCode, replacedBy: string): void {
        q.restoreCode.run({ id, email, codeHash, attempts, sentAt, expiresAt, replacedBy });
      },
      countCodeAttempt(id: string): void {
        q.countAttempt.run(id);
      },
      deleteEmailCode(id: string): void {
        q.deleteCode.run(id);
      },
      /** Counts a code about to be sent, and drops what is older than `since`. */
      logCodeSend(email: string, since: string, mailed = true): void {
        q.purgeSends.run(since);
        q.purgeCodes.run(since);
        q.logSend.run(email, now().toISOString(), mailed ? 1 : 0);
      },
      /** The last code for this address never left. */
      unlogCodeSend(email: string): void {
        q.unlogSend.run(email);
      },
      countCodeSends: (since: string, email?: string) =>
        (email === undefined ? q.countSends.get(since) : q.countSendsTo.get(email, since)) as number,

      savePlayerInvite(input: { playerId: number; tokenHash: string; createdBy: string; expiresAt: string }): void {
        q.saveInvite.run({ ...input, createdAt: now().toISOString() });
      },
      getPlayerInvite: (playerId: number) => q.inviteOfPlayer.get(playerId) as PlayerInvite | undefined,
      /** Cancels the activation link. */
      deletePlayerInvite(playerId: number): void {
        q.deleteInvite.run(playerId);
      },
      /** The invite behind a link, only while it is still valid. */
      findPlayerInvite: (tokenHash: string) => q.inviteByToken.get(tokenHash, now().toISOString()) as PlayerInvite | undefined,

      /** Newest first. */
      listMmrHistory: (playerId: number) => q.listMmr.all(playerId) as MmrEntry[],
    },
  };
}

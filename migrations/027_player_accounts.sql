-- Player accounts. A player of the registry (pool_players) may sign in once they have an account; the email is the login.
-- pool_players is only extended, never rebuilt: roles, previas, captains and picks cascade from it.

-- When and who corroborated the Dota ID and the MMR. NULL: still to be corroborated, which never blocks anything.
ALTER TABLE pool_players ADD COLUMN checked_at TEXT;
ALTER TABLE pool_players ADD COLUMN checked_by TEXT;
-- 1 while the current MMR is the one the player gave when creating the account; an admin's value or check clears it.
ALTER TABLE pool_players ADD COLUMN mmr_declared INTEGER NOT NULL DEFAULT 0 CHECK (mmr_declared IN (0, 1));

CREATE TABLE player_accounts (
  player_id INTEGER PRIMARY KEY REFERENCES pool_players(id) ON DELETE CASCADE,
  -- Always lower case, so one address is one account.
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  -- NULL after an admin changes the address: the player proves the new one with a code the next time they sign in.
  email_verified_at TEXT,
  password_hash TEXT NOT NULL,
  blocked_at TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);

-- Apart from the admin sessions: the id is the SHA-256 of the cookie token.
CREATE TABLE player_sessions (
  id TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES player_accounts(player_id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX player_sessions_player ON player_sessions(player_id);

-- One pending verification per browser: what was typed waits here until the code sent by email is written back.
CREATE TABLE email_codes (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup', 'activate', 'login', 'reset', 'email')),
  email TEXT NOT NULL,
  -- NULL for a sign-up (there is no player yet) and for a recovery asked with an address nobody has.
  player_id INTEGER REFERENCES pool_players(id) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX email_codes_player ON email_codes(player_id);

-- Every code sent in the last day, to cap how many one address (and the whole mailbox) can ask for.
CREATE TABLE email_code_sends (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE INDEX email_code_sends_email ON email_code_sends(email, sent_at);

-- The activation link of a player added by an admin. Only its hash is kept; a new link replaces the previous one.
CREATE TABLE player_invites (
  player_id INTEGER PRIMARY KEY REFERENCES pool_players(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE mmr_history (
  id INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  mmr INTEGER NOT NULL CHECK (mmr BETWEEN 0 AND 20000),
  -- 'player': given when creating the account; 'admin': written by the admin named in author (NULL: before this history).
  origin TEXT NOT NULL CHECK (origin IN ('admin', 'player')),
  author TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX mmr_history_player ON mmr_history(player_id, id);

-- The value each player already had, dated on their last change; who wrote it was not recorded.
INSERT INTO mmr_history (player_id, mmr, origin, author, created_at)
  SELECT id, mmr, 'admin', NULL, updated_at FROM pool_players WHERE mmr IS NOT NULL;

-- Paid registrations, one per player and tournament, checked by hand from a screenshot.
-- Money is always whole cents of its currency. Nothing here rebuilds tournaments or pool_players.

-- 'sin': the tournament never took registrations (every tournament older than this migration).
ALTER TABLE tournaments ADD COLUMN registration TEXT NOT NULL DEFAULT 'sin' CHECK (registration IN ('sin', 'abierta', 'cerrada'));
ALTER TABLE tournaments ADD COLUMN fee_pen INTEGER NOT NULL DEFAULT 0 CHECK (fee_pen >= 0);
ALTER TABLE tournaments ADD COLUMN fee_eur INTEGER NOT NULL DEFAULT 0 CHECK (fee_eur >= 0);
ALTER TABLE tournaments ADD COLUMN seats INTEGER NOT NULL DEFAULT 30 CHECK (seats BETWEEN 1 AND 500);
-- ISO UTC instant; NULL: no closing date.
ALTER TABLE tournaments ADD COLUMN registration_closes_at TEXT;
-- What the organizer tells the players in the payment step.
ALTER TABLE tournaments ADD COLUMN pay_message TEXT NOT NULL DEFAULT '';
-- Accepted methods, as a list: yape,bcp,bizum,iban.
ALTER TABLE tournaments ADD COLUMN pay_methods TEXT NOT NULL DEFAULT 'yape,bcp,bizum,iban';

CREATE TABLE registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  -- No cascade: a player with payments cannot be deleted, only blocked.
  player_id INTEGER NOT NULL REFERENCES pool_players(id),
  state TEXT NOT NULL CHECK (state IN ('revision', 'observado', 'confirmado', 'anulado')),
  -- How an 'anulado' ended: a payment never accepted, or an accepted one cancelled later.
  outcome TEXT CHECK (outcome IN ('rechazado', 'anulado')),
  source TEXT NOT NULL CHECK (source IN ('web', 'manual')),
  method TEXT NOT NULL CHECK (method IN ('yape', 'bcp', 'bizum', 'iban', 'efectivo', 'exonerado', 'gratis')),
  currency TEXT NOT NULL CHECK (currency IN ('PEN', 'EUR')),
  -- What was paid, and what the tournament cost when it was sent.
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  operation TEXT,
  -- Day of a payment made outside the web (YYYY-MM-DD).
  paid_on TEXT,
  -- The admin's own note, or why the player is exempt.
  note TEXT,
  -- Last message for the player: the correction asked for, or why it was rejected or cancelled.
  message TEXT,
  refund TEXT NOT NULL DEFAULT 'no' CHECK (refund IN ('no', 'pendiente', 'hecha')),
  sent_at TEXT,
  decided_at TEXT,
  decided_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((state = 'anulado') = (outcome IS NOT NULL))
);
-- One live registration per player and tournament; cancelled ones stay as history.
CREATE UNIQUE INDEX registrations_live ON registrations(tournament_id, player_id) WHERE state <> 'anulado';
CREATE INDEX registrations_player ON registrations(player_id);
CREATE INDEX registrations_state ON registrations(state, sent_at);

-- Payment screenshots. They live here, not in the image store, because every file of that store is public.
CREATE TABLE registration_proofs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
  image BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX registration_proofs_registration ON registration_proofs(registration_id, id);

-- What happened with each registration, in order.
CREATE TABLE registration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('enviado', 'reenviado', 'observado', 'recordatorio', 'confirmado', 'reabierto', 'rechazado', 'anulado', 'devuelto', 'por_devolver')),
  message TEXT,
  -- Admin username; NULL when it was the player.
  author TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX registration_events_registration ON registration_events(registration_id, id);

-- Players of a team in Liga and Doble eliminación (the previa keeps its own rosters). teams.captain stays as the name shown.
CREATE TABLE team_players (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES pool_players(id),
  captain INTEGER NOT NULL DEFAULT 0 CHECK (captain IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, player_id)
);
CREATE UNIQUE INDEX team_players_captain ON team_players(team_id) WHERE captain = 1;
CREATE INDEX team_players_team ON team_players(team_id);

-- Whoever already plays a previa is registered in it; nothing was charged through the web.
INSERT INTO registrations (tournament_id, player_id, state, source, method, currency, note, decided_at, created_at, updated_at)
  SELECT tournament_id, player_id, 'confirmado', 'manual', 'exonerado', 'PEN', 'Ya estaba en la previa',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM draft_participants;

-- The wheel is always pure chance among the teams that still have room (S5): the wheel mode and the draft
-- round are gone. SQLite cannot drop a column that carries a CHECK, so both tables are rebuilt and their rows
-- copied. Nothing references draft_settings or draft_picks, so dropping them is safe with foreign keys on.

CREATE TABLE draft_settings_new (
  tournament_id INTEGER PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
  teams INTEGER NOT NULL CHECK (teams BETWEEN 2 AND 16),
  mmr_cap INTEGER NOT NULL CHECK (mmr_cap > 0),
  status TEXT NOT NULL CHECK (status IN ('open', 'confirmed')),
  -- The team that must pick now (1..teams), or NULL when the wheel has to spin.
  pending_slot INTEGER,
  confirmed_at TEXT
);

INSERT INTO draft_settings_new (tournament_id, teams, mmr_cap, status, pending_slot, confirmed_at)
  SELECT tournament_id, teams, mmr_cap, status, pending_slot, confirmed_at FROM draft_settings;

DROP TABLE draft_settings;
ALTER TABLE draft_settings_new RENAME TO draft_settings;

CREATE TABLE draft_picks_new (
  id INTEGER PRIMARY KEY,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  pick_number INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tournament_id, player_id)
);

INSERT INTO draft_picks_new (id, tournament_id, slot, player_id, pick_number, created_at)
  SELECT id, tournament_id, slot, player_id, pick_number, created_at FROM draft_picks;

DROP TABLE draft_picks;
ALTER TABLE draft_picks_new RENAME TO draft_picks;

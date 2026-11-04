-- Previa (draft) phase for draft_league tournaments: participants from the player pool, one captain per team,
-- a live wheel that assigns the remaining players, and the MMR cap checked on every pick.

CREATE TABLE draft_settings (
  tournament_id INTEGER PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
  teams INTEGER NOT NULL CHECK (teams BETWEEN 2 AND 16),
  mmr_cap INTEGER NOT NULL CHECK (mmr_cap > 0),
  wheel_mode TEXT NOT NULL CHECK (wheel_mode IN ('repeat', 'round', 'serpentine')),
  status TEXT NOT NULL CHECK (status IN ('open', 'confirmed')),
  -- Draft round in `round` mode; a pick records the round it belongs to.
  round INTEGER NOT NULL DEFAULT 1,
  -- The team that must pick now (1..teams), or NULL when the wheel has to spin.
  pending_slot INTEGER,
  confirmed_at TEXT
);

CREATE TABLE draft_participants (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  PRIMARY KEY (tournament_id, player_id)
);

CREATE TABLE draft_captains (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  PRIMARY KEY (tournament_id, slot),
  UNIQUE (tournament_id, player_id)
);

CREATE TABLE draft_picks (
  id INTEGER PRIMARY KEY,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  pick_number INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tournament_id, player_id)
);

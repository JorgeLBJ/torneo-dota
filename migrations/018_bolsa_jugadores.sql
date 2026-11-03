-- Bolsa de jugadores: a registry of people who may join a tournament, kept apart from the tournaments themselves.
-- The medal is never stored: it is derived from the MMR with medal_thresholds (editable from the panel).

CREATE TABLE pool_regions (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

INSERT INTO pool_regions (code, label) VALUES ('PE', 'Perú'), ('EU', 'Europa');

CREATE TABLE pool_players (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  -- A region code from pool_regions; NULL means "not set yet".
  region TEXT REFERENCES pool_regions(code),
  -- Nullable on purpose: a player without MMR shows "Sin medalla" instead of guessing.
  mmr INTEGER CHECK (mmr IS NULL OR (mmr >= 0 AND mmr <= 20000)),
  -- Dota's 32-bit friend id (not the 64-bit SteamID64). One player per account.
  account_id INTEGER UNIQUE CHECK (account_id IS NULL OR (account_id > 0 AND account_id <= 4294967295)),
  -- Nickname reported by the Dota API, kept as an alias: the admin's name is never overwritten.
  dota_nick TEXT,
  status TEXT NOT NULL CHECK (status IN ('por_contactar', 'confirmado', 'en_duda', 'descartado')),
  notes TEXT,
  -- Last on-demand lookup (medal of the player's latest matches), never an MMR.
  api_rank_tier INTEGER,
  api_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE pool_roles (
  player_id INTEGER NOT NULL REFERENCES pool_players(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 5),
  PRIMARY KEY (player_id, position)
);

CREATE TABLE medal_thresholds (
  medal TEXT NOT NULL CHECK (medal IN ('herald', 'guardian', 'crusader', 'archon', 'legend', 'ancient', 'divine', 'immortal')),
  star INTEGER NOT NULL CHECK (star BETWEEN 0 AND 5),
  min_mmr INTEGER NOT NULL CHECK (min_mmr >= 0 AND min_mmr <= 20000),
  PRIMARY KEY (medal, star)
);

-- Defaults: 154 per star from Heraldo to Ancestral V, 161 in Divino so its last star ends at 5424,
-- and Inmortal from 5425 (the leaderboard has no fixed ceiling).
INSERT INTO medal_thresholds (medal, star, min_mmr) VALUES
  ('herald', 1, 0), ('herald', 2, 154), ('herald', 3, 308), ('herald', 4, 462), ('herald', 5, 616),
  ('guardian', 1, 770), ('guardian', 2, 924), ('guardian', 3, 1078), ('guardian', 4, 1232), ('guardian', 5, 1386),
  ('crusader', 1, 1540), ('crusader', 2, 1694), ('crusader', 3, 1848), ('crusader', 4, 2002), ('crusader', 5, 2156),
  ('archon', 1, 2310), ('archon', 2, 2464), ('archon', 3, 2618), ('archon', 4, 2772), ('archon', 5, 2926),
  ('legend', 1, 3080), ('legend', 2, 3234), ('legend', 3, 3388), ('legend', 4, 3542), ('legend', 5, 3696),
  ('ancient', 1, 3850), ('ancient', 2, 4004), ('ancient', 3, 4158), ('ancient', 4, 4312), ('ancient', 5, 4466),
  ('divine', 1, 4620), ('divine', 2, 4781), ('divine', 3, 4942), ('divine', 4, 5103), ('divine', 5, 5264),
  ('immortal', 0, 5425);

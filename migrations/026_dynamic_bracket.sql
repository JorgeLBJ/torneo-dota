-- Dynamic double elimination (S14): a bracket is built for 2–16 teams. The size is stored on the tournament because
-- it decides what every stored series means (semifinal 5 is the upper final with six teams, upper round 2 with
-- eight). Every existing tournament was stored with the six-team bracket, so the default keeps it.
ALTER TABLE tournaments ADD COLUMN bracket_teams INTEGER NOT NULL DEFAULT 6 CHECK (bracket_teams BETWEEN 2 AND 16);

-- The seeding letters go up to P (sixteen teams). SQLite cannot change a CHECK in place, so draft_seeds is rebuilt
-- and its rows copied as they are. Nothing references draft_seeds, so dropping it is safe with foreign keys on.
CREATE TABLE draft_seeds_new (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  letter TEXT NOT NULL CHECK (letter IN ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P')),
  slot INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, letter),
  UNIQUE (tournament_id, slot)
);

INSERT INTO draft_seeds_new (tournament_id, letter, slot, created_at)
  SELECT tournament_id, letter, slot, created_at FROM draft_seeds;

DROP TABLE draft_seeds;
ALTER TABLE draft_seeds_new RENAME TO draft_seeds;

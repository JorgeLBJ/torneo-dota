-- Rounds (S5): odd rounds spin the wheel, even rounds follow the previous wheel round reversed. The round of a
-- pick is derived from the team's pick order, so the only new fact to store is the SALTAR contingency: in a
-- reverse round the current team was sent to the end of that round's queue. Rows are kept in insertion order
-- (id) because several moves in one round apply in the order they happened.

CREATE TABLE draft_round_skips (
  id INTEGER PRIMARY KEY,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX draft_round_skips_tournament ON draft_round_skips (tournament_id, id);

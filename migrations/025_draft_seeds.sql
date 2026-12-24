-- Seeding of the playoff after the previa (S13): each team of the confirmed draft gets one letter of the six-team
-- double-elimination bracket (A–F), one at a time, by wheel or by hand. `slot` is the draft team slot, so the
-- teams are told apart by captain while they are still «Team ?». A letter holds one team and a team one letter.
-- The rows stay after the seeding is confirmed (the tournament becomes a double elimination); reopening the
-- previa deletes them together with the teams.

CREATE TABLE draft_seeds (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  letter TEXT NOT NULL CHECK (letter IN ('A', 'B', 'C', 'D', 'E', 'F')),
  slot INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, letter),
  UNIQUE (tournament_id, slot)
);

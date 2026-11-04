-- Round kinds chosen per round (L42): round 1 is always the wheel; before round 2, 3… the organizer chooses
-- «ruleta» or «inversa» for that round. Only the choice is stored; the round of each pick is still derived
-- from the team's pick order. Round 1 is never stored, and a row is deleted when its round loses every pick
-- (undo, invalidated round), so the question comes back for that round.

CREATE TABLE draft_round_kinds (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('wheel', 'reverse')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tournament_id, round)
);

-- Drafts already in progress were played with the old alternation (odd rounds wheel, even rounds reverse). The
-- rounds that already have picks keep the kind they were played with, so their grid and their reverse order do
-- not change; the next round without picks asks like any new round. The round of a pick is the k-th pick of
-- its team by pick number, exactly as src/domain/draft.ts derives it.
INSERT INTO draft_round_kinds (tournament_id, round, kind, created_at)
  SELECT DISTINCT tournament_id, round, CASE round % 2 WHEN 0 THEN 'reverse' ELSE 'wheel' END, datetime('now')
  FROM (
    SELECT tournament_id, ROW_NUMBER() OVER (PARTITION BY tournament_id, slot ORDER BY pick_number) AS round
    FROM draft_picks
  )
  WHERE round >= 2;

-- Only registered players: somebody is in the registry because they created their account. The players an admin had
-- loaded by hand go, with what hangs from them. The teams, matches and results of played tournaments stay.

CREATE TEMP TABLE old_players AS
  SELECT id FROM pool_players WHERE id NOT IN (SELECT player_id FROM player_accounts);
-- The previas that lose somebody, looked up before the rows go.
CREATE TEMP TABLE old_previas AS
  SELECT tournament_id FROM draft_participants WHERE player_id IN (SELECT id FROM old_players)
  UNION SELECT tournament_id FROM draft_captains WHERE player_id IN (SELECT id FROM old_players)
  UNION SELECT tournament_id FROM draft_picks WHERE player_id IN (SELECT id FROM old_players);

-- These two have no cascade from the player. Screenshots and events go with their registration.
DELETE FROM registrations WHERE player_id IN (SELECT id FROM old_players);
DELETE FROM team_players WHERE player_id IN (SELECT id FROM old_players);
-- Roles, MMR history, codes, participants, captains and picks cascade.
DELETE FROM pool_players WHERE id IN (SELECT id FROM old_players);

-- Confirmed but never seeded nor played: its teams were those players, so the previa opens again.
CREATE TEMP TABLE reopened AS
  SELECT s.tournament_id FROM draft_settings s JOIN tournaments t ON t.id = s.tournament_id
   WHERE s.tournament_id IN (SELECT tournament_id FROM old_previas) AND s.status = 'confirmed' AND t.format = 'draft_league'
     AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.tournament_id = s.tournament_id);
DELETE FROM draft_seeds WHERE tournament_id IN (SELECT tournament_id FROM reopened);
DELETE FROM teams WHERE tournament_id IN (SELECT tournament_id FROM reopened);
UPDATE draft_settings SET status = 'open', confirmed_at = NULL WHERE tournament_id IN (SELECT tournament_id FROM reopened);

-- An open previa that lost somebody has no turn pending, and forgets the rounds left without picks.
UPDATE draft_settings SET pending_slot = NULL WHERE status = 'open' AND tournament_id IN (SELECT tournament_id FROM old_previas);
DELETE FROM draft_round_skips
 WHERE tournament_id IN (SELECT s.tournament_id FROM draft_settings s JOIN old_previas o ON o.tournament_id = s.tournament_id WHERE s.status = 'open');
DELETE FROM draft_round_kinds
 WHERE tournament_id IN (SELECT s.tournament_id FROM draft_settings s JOIN old_previas o ON o.tournament_id = s.tournament_id WHERE s.status = 'open')
   AND round > COALESCE((SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM draft_picks p WHERE p.tournament_id = draft_round_kinds.tournament_id GROUP BY p.slot)), 0);

-- Seeded or played, and nobody left in its draw: the draw goes whole, its teams and results stay.
CREATE TEMP TABLE emptied AS
  SELECT s.tournament_id FROM draft_settings s
   WHERE s.status = 'confirmed' AND s.tournament_id IN (SELECT tournament_id FROM old_previas)
     AND NOT EXISTS (SELECT 1 FROM draft_captains c WHERE c.tournament_id = s.tournament_id)
     AND NOT EXISTS (SELECT 1 FROM draft_picks p WHERE p.tournament_id = s.tournament_id);
DELETE FROM draft_participants WHERE tournament_id IN (SELECT tournament_id FROM emptied);
DELETE FROM draft_seeds WHERE tournament_id IN (SELECT tournament_id FROM emptied);
DELETE FROM draft_round_kinds WHERE tournament_id IN (SELECT tournament_id FROM emptied);
DELETE FROM draft_round_skips WHERE tournament_id IN (SELECT tournament_id FROM emptied);
DELETE FROM draft_settings WHERE tournament_id IN (SELECT tournament_id FROM emptied);
-- Confirmed before the seeding existed: it plays a league, which is what it is from now on.
UPDATE tournaments SET format = 'league_playoffs' WHERE format = 'draft_league' AND id IN (SELECT tournament_id FROM emptied);

DROP TABLE emptied;
DROP TABLE reopened;
DROP TABLE old_previas;
DROP TABLE old_players;

-- Nobody is invited any more. A code left from an activation must not be redeemed as something else.
DELETE FROM email_codes WHERE purpose = 'activate';
DROP TABLE player_invites;

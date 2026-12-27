import type Database from 'better-sqlite3';

/** What a team's captain text holds (same limit as the field where it is typed). */
export const CAPTAIN_TEXT = 40;

/**
 * A team keeps its captain as text, because it may be somebody outside the registry. When the captain is known to be
 * a player (marked in the team, or drawn as captain in the previa that built it) the text follows the player's name.
 */
export function captainRenamer(db: Database.Database) {
  const rename = db.prepare(
    `UPDATE teams SET captain = @name
      WHERE id IN (SELECT team_id FROM team_players WHERE player_id = @playerId AND captain = 1)
         OR (captain = @before AND tournament_id IN (SELECT tournament_id FROM draft_captains WHERE player_id = @playerId))`,
  );
  return (playerId: number, before: string, name: string): void => {
    rename.run({ playerId, before: before.slice(0, CAPTAIN_TEXT), name: name.slice(0, CAPTAIN_TEXT) });
  };
}

import type Database from 'better-sqlite3';
import { captainRenamer } from './captain-names.js';

// SQL that joins two records of the same person: everything of the duplicate moves to the one that stays.

/**
 * Every column that points at a player or their account. The merge handles each one, and a test compares this list with
 * the schema, so a new reference cannot be forgotten.
 */
export const PLAYER_REFERENCES = [
  'draft_captains.player_id',
  'draft_participants.player_id',
  'draft_picks.player_id',
  'email_codes.player_id',
  'mmr_history.player_id',
  'player_accounts.player_id',
  'player_invites.player_id',
  'player_sessions.player_id',
  'pool_roles.player_id',
  'registrations.player_id',
  'team_players.player_id',
] as const;

// Proofs and events hang from the registration, so they follow it. Roles are chosen and invites die (see below).
const MOVED = ['draft_captains', 'draft_participants', 'draft_picks', 'email_codes', 'mmr_history', 'player_accounts', 'player_sessions', 'registrations', 'team_players'] as const;

/** Tournament names where both records hold something only one person can hold. */
export interface MergeConflicts {
  registrations: string[];
  previas: string[];
  teams: string[];
}

/** What the record that stays ends up with in its own row. */
export interface MergedPlayer {
  name: string;
  region: string | null;
  mmr: number | null;
  mmrDeclared: boolean;
  accountId: number | null;
  dotaNick: string | null;
  apiRankTier: number | null;
  apiLeaderboardRank: number | null;
  apiSyncedAt: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
  notes: string | null;
  roles: number[];
}

export function createMergeStore(db: Database.Database, now: () => Date) {
  const inPrevia = (player: string) => `SELECT tournament_id FROM draft_participants WHERE player_id = ${player}
    UNION SELECT tournament_id FROM draft_captains WHERE player_id = ${player}
    UNION SELECT tournament_id FROM draft_picks WHERE player_id = ${player}`;
  const shared = (of: (player: string) => string) =>
    db
      .prepare(`SELECT t.name FROM tournaments t WHERE t.id IN (${of('@from')}) AND t.id IN (${of('@into')}) ORDER BY t.name COLLATE NOCASE`)
      .pluck();

  const q = {
    registrations: shared((player) => `SELECT tournament_id FROM registrations WHERE player_id = ${player} AND state <> 'anulado'`),
    previas: shared(inPrevia),
    teams: shared((player) => `SELECT tournament_id FROM team_players WHERE player_id = ${player}`),
    tournamentsOf: db
      .prepare(`SELECT tournament_id FROM registrations WHERE player_id = @from UNION SELECT tournament_id FROM team_players WHERE player_id = @from UNION ${inPrevia('@from')}`)
      .pluck(),
    move: MOVED.map((table) => db.prepare(`UPDATE ${table} SET player_id = @into WHERE player_id = @from`)),
    // The record ends up with an account, so no activation link may stay alive.
    dropInvites: db.prepare('DELETE FROM player_invites WHERE player_id IN (@from, @into)'),
    deletePlayer: db.prepare('DELETE FROM pool_players WHERE id = ?'),
    updatePlayer: db.prepare(
      `UPDATE pool_players SET name = @name, region = @region, mmr = @mmr, mmr_declared = @mmrDeclared, account_id = @accountId,
         dota_nick = @dotaNick, api_rank_tier = @apiRankTier, api_leaderboard_rank = @apiLeaderboardRank, api_synced_at = @apiSyncedAt,
         checked_at = @checkedAt, checked_by = @checkedBy, notes = @notes, updated_at = @stamp
       WHERE id = @id`,
    ),
    deleteRoles: db.prepare('DELETE FROM pool_roles WHERE player_id = ?'),
    insertRole: db.prepare('INSERT INTO pool_roles (player_id, position) VALUES (?, ?)'),
    lastMmr: db.prepare('SELECT mmr FROM mmr_history WHERE player_id = ? ORDER BY id DESC LIMIT 1').pluck(),
    insertMmr: db.prepare("INSERT INTO mmr_history (player_id, mmr, origin, author, created_at) VALUES (?, ?, 'admin', ?, ?)"),
  };

  const renameCaptain = captainRenamer(db);
  const nameOf = db.prepare('SELECT name FROM pool_players WHERE id = ?').pluck();

  return {
    listMergeConflicts(fromId: number, intoId: number): MergeConflicts {
      const ids = { from: fromId, into: intoId };
      return {
        registrations: q.registrations.all(ids) as string[],
        previas: q.previas.all(ids) as string[],
        teams: q.teams.all(ids) as string[],
      };
    },
    /**
     * Moves everything of `fromId` to `intoId`, deletes `fromId` and writes the chosen values. The caller has checked
     * that there is no conflict. Returns the tournaments whose players changed.
     */
    mergePlayers(fromId: number, intoId: number, player: MergedPlayer, admin: string): number[] {
      return db.transaction(() => {
        const ids = { from: fromId, into: intoId };
        const tournaments = q.tournamentsOf.all(ids) as number[];
        const names = [fromId, intoId].map((id) => nameOf.get(id) as string);
        // Sessions point at the account, whose key is the player: both move before the references are checked.
        db.pragma('defer_foreign_keys = ON');
        for (const statement of q.move) statement.run(ids);
        q.dropInvites.run(ids);
        // Deleting first frees the Dota ID, which is unique.
        q.deletePlayer.run(fromId);
        const { roles, mmrDeclared, ...row } = player;
        const stamp = now().toISOString();
        q.updatePlayer.run({ ...row, mmrDeclared: mmrDeclared ? 1 : 0, stamp, id: intoId });
        for (const before of names) renameCaptain(intoId, before, player.name);
        q.deleteRoles.run(intoId);
        for (const position of roles) q.insertRole.run(intoId, position);
        // Both histories are kept; if the value the admin kept is not the newest line, it becomes one.
        if (player.mmr !== null && q.lastMmr.get(intoId) !== player.mmr) q.insertMmr.run(intoId, player.mmr, admin, stamp);
        return tournaments;
      })();
    },
  };
}

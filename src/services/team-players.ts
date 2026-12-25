import { CAPTAIN_TEXT } from '../db/captain-names.js';
import type { TeamPlayer } from '../db/registrations.js';
import type { Repository, Team, Tournament } from '../db/repository.js';
import type { BatchRow } from '../domain/team-batch.js';
import { fail, ok, type Checked } from '../checked.js';

export const TEAM_SIZE = 5;

/** A draft tournament, or one that came out of a confirmed previa: its teams are not built from the bench. */
export const builtByPrevia = (repo: Repository, tournament: Tournament): boolean =>
  tournament.format === 'draft_league' || repo.getDraftSettings(tournament.id)?.status === 'confirmed';

/** Who is where right now. A page sends it back, so a save made on top of somebody else's is refused. */
export const boardVersion = (members: readonly TeamPlayer[]): string =>
  members
    .map((m) => `${m.teamId}.${m.playerId}.${m.captain ? 1 : 0}`)
    .sort()
    .join('-') || 'empty';

/** Only what changes: players missing from `teamOf` stay where they are, teams missing from `captainOf` keep theirs. */
export interface BoardChange {
  version: string;
  /** Player → team, or null for the bench. */
  teamOf: ReadonlyMap<number, number | null>;
  captainOf: ReadonlyMap<number, number>;
}

/** Saves the whole board in one transaction, or nothing. Answers whether anything changed. */
export function saveTeamPlayers(repo: Repository, tournament: Tournament, change: BoardChange): Checked<boolean> {
  return repo.transaction(() => {
    if (builtByPrevia(repo, tournament)) return fail('Los equipos de este torneo se arman en la previa.');
    const members = repo.listTeamPlayers(tournament.id);
    if (change.version !== boardVersion(members)) {
      return fail('Los equipos cambiaron mientras los editabas. Revisa cómo están ahora y repite tu cambio.');
    }
    const teams = repo.listTeams(tournament.id);
    const confirmed = new Map(repo.listRegistrations({ tournamentId: tournament.id, state: 'confirmado' }).map((r) => [r.playerId, r.playerName]));
    const before = new Map(members.map((m) => [m.playerId, m.teamId]));
    const teamIds = new Set(teams.map((team) => team.id));

    const after = new Map(before);
    for (const [playerId, teamId] of change.teamOf) {
      if ((before.get(playerId) ?? null) === teamId) continue;
      if (teamId === null) after.delete(playerId);
      else if (!teamIds.has(teamId)) return fail('Ese equipo ya no existe.');
      else if (!confirmed.has(playerId)) return fail('Solo entran los inscritos confirmados de este torneo.');
      else after.set(playerId, teamId);
    }
    if ([...change.captainOf.keys()].some((teamId) => !teamIds.has(teamId))) return fail('Ese equipo ya no existe.');

    const writes: { team: Team; players: number[]; captain: number | null; had: number | null }[] = [];
    for (const team of teams) {
      const old = members.filter((m) => m.teamId === team.id);
      const players = [...after].filter(([, teamId]) => teamId === team.id).map(([playerId]) => playerId);
      const had = old.find((m) => m.captain)?.playerId ?? null;
      let captain = change.captainOf.get(team.id) ?? had;
      // The captain who just left is still marked in the form: the team simply has none.
      if (captain !== null && !players.includes(captain)) {
        if (captain !== had) return fail('El capitán tiene que ser un jugador del equipo.');
        captain = null;
      }
      const same = captain === had && players.length === old.length && old.every((m) => players.includes(m.playerId));
      if (same) continue;
      // Only a team that grows can exceed the limit.
      if (players.length > TEAM_SIZE && players.length > old.length) return fail(`${team.name} admite hasta ${TEAM_SIZE} jugadores.`);
      writes.push({ team, players, captain, had });
    }

    const names = new Map([...confirmed, ...members.map((m) => [m.playerId, m.name] as const)]);
    for (const { team, players, captain, had } of writes) {
      repo.setTeamPlayers(team.id, tournament.id, players, captain);
      // A captain text typed by hand survives until a player is marked.
      if (captain !== had) repo.updateTeam(team.id, { captain: captain === null ? null : names.get(captain)!.slice(0, CAPTAIN_TEXT) });
    }
    return ok(writes.length > 0);
  });
}

/** For the team editors: a marked captain owns the captain text, whatever the form sent. */
export function keepMarkedCaptains(repo: Repository, tournamentId: number, rows: readonly BatchRow[]): BatchRow[] {
  const marked = new Set(repo.listTeamPlayers(tournamentId).filter((m) => m.captain).map((m) => m.teamId));
  return rows.map((row) => (marked.has(row.id) ? { ...row, captain: repo.getTeam(row.id)?.captain ?? '' } : row));
}

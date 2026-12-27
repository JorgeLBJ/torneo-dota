import { Hono } from 'hono';
import type { Repository, Tournament } from '../../db/repository.js';
import { unmarked } from '../../domain/pool.js';
import { isOver } from '../../services/state.js';
import { boardVersion, builtByPrevia, saveTeamPlayers } from '../../services/team-players.js';
import type { AdminEnv, Deps } from '../context.js';
import { setFlash } from '../flash.js';
import { positiveInt, readBody, str, type Body } from '../form.js';
import type { Board } from '../views/team-players.js';

/** Everything the bench and the team cards show. */
export function teamBoard(repo: Repository, tournament: Tournament): Board {
  const shown = isOver(repo, tournament) ? unmarked : <T,>(player: T): T => player;
  const members = repo.listTeamPlayers(tournament.id).map(shown);
  let free: Board['free'] = null;
  if (!builtByPrevia(repo, tournament)) {
    const placed = new Set(members.map((member) => member.playerId));
    const confirmed = new Set(repo.listRegistrations({ tournamentId: tournament.id, state: 'confirmado' }).map((r) => r.playerId));
    free = repo
      .listPoolPlayers()
      .filter((player) => confirmed.has(player.id) && !placed.has(player.id))
      .sort((a, b) => (b.mmr ?? 0) - (a.mmr ?? 0))
      .map(shown);
  }
  return { tournament, teams: repo.listTeams(tournament.id), members, free, version: boardVersion(members), medalCuts: repo.listMedalCuts() };
}

/** `team:<player>` (empty: the bench) and `captain:<team>`; null when any of them is not what the page sends. */
function parseBoard(body: Body) {
  const teamOf = new Map<number, number | null>();
  const captainOf = new Map<number, number>();
  for (const key of Object.keys(body)) {
    const [kind, rawId = ''] = key.split(':');
    if (kind !== 'team' && kind !== 'captain') continue;
    const id = positiveInt(rawId);
    const raw = str(body, key);
    const value = positiveInt(raw);
    if (id === null) return null;
    if (kind === 'team' && raw === '') teamOf.set(id, null);
    else if (value === null) return null;
    else (kind === 'team' ? teamOf : captainOf).set(id, value);
  }
  return { version: str(body, 'version'), teamOf, captainOf };
}

export function teamPlayerRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();

  app.post('/equipos/jugadores', async (c) => {
    const tournament = c.get('tournament');
    const back = `/admin/t/${tournament.id}/equipos`;
    const change = parseBoard(await readBody(c));
    const saved = change ? saveTeamPlayers(deps.repo, tournament, change) : { ok: false as const, error: 'Solicitud no válida.' };
    if (!saved.ok) setFlash(c, 'error', saved.error);
    else {
      if (saved.value) deps.events.tournamentChanged(tournament.id);
      setFlash(c, 'ok', saved.value ? 'Cambios guardados.' : 'No había cambios que guardar.');
    }
    return c.redirect(back, 303);
  });

  return app;
}

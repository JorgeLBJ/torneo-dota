import { Hono, type Context } from 'hono';
import { joinPlayers, mergePair, mergeRefusal, pickSides } from '../../services/player-merge.js';
import { lookupDota } from '../../services/player-admin.js';
import type { AdminEnv, Deps } from '../context.js';
import { positiveInt, readBody, str } from '../form.js';
import { setFlash } from '../flash.js';
import { renderPage, workingTournament } from '../render.js';
import { CompareView, JoinedView } from '../views/player-merge.js';

export function playerMergeRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;
  const assets = ['players.css', 'players.js'];

  /** The tournament whose registration the screens compare: the one being worked on, when it takes them. */
  const compared = (c: Context<AdminEnv>) => {
    const working = workingTournament(c, deps);
    return working && working.registration !== 'sin' ? working : undefined;
  };
  const registrationOf = (tournamentId: number, playerId: number) => repo.listRegistrations({ tournamentId, playerId })[0];

  const toList = (c: Context<AdminEnv>, error: string) => {
    setFlash(c, 'error', error);
    return c.redirect('/admin/jugadores', 303);
  };

  app.get('/jugadores/unir', async (c) => {
    const tournament = compared(c);
    const done = c.req.query('hecho');
    if (done !== undefined) {
      const player = repo.getPoolPlayer(Number(done));
      if (!player || player.account !== 'con') return toList(c, 'Ese jugador no existe.');
      return renderPage(
        c,
        deps,
        { title: 'Jugadores unidos', active: 'jugadores', assets },
        <JoinedView player={player} cuts={repo.listMedalCuts()} tournament={tournament} registration={tournament && registrationOf(tournament.id, player.id)} />,
      );
    }
    const pair = mergePair(repo, positiveInt(c.req.query('cuenta') ?? ''), positiveInt(c.req.query('con') ?? ''));
    if (!pair.ok) return toList(c, pair.error);
    const { fresh, old } = pair.value;
    const sides = pickSides(old, fresh, (choice) => c.req.query(choice));
    const lookup =
      c.req.query('consultar') && fresh.accountId !== null ? await lookupDota(repo, deps.player, String(fresh.accountId), fresh.id) : undefined;
    return renderPage(
      c,
      deps,
      { title: 'Unir jugadores', active: 'jugadores', assets },
      <CompareView
        old={old}
        fresh={fresh}
        sides={sides}
        cuts={repo.listMedalCuts()}
        tournament={tournament}
        registrations={tournament ? [registrationOf(tournament.id, old.id), registrationOf(tournament.id, fresh.id)] : [undefined, undefined]}
        refusal={mergeRefusal(repo, fresh, old)}
        lookup={lookup}
      />,
    );
  });

  app.post('/jugadores/unir', async (c) => {
    const body = await readBody(c);
    const freshId = positiveInt(str(body, 'cuenta'));
    const oldId = positiveInt(str(body, 'con'));
    const joined = joinPlayers(repo, freshId, oldId, (choice) => str(body, choice), c.get('admin').username);
    if (!joined.ok) {
      setFlash(c, 'error', joined.error);
      // With the two still there, their comparison says what is in the way.
      return c.redirect(mergePair(repo, freshId, oldId).ok ? `/admin/jugadores/unir?cuenta=${freshId}&con=${oldId}` : '/admin/jugadores', 303);
    }
    for (const tournamentId of joined.value.tournaments) deps.events.tournamentChanged(tournamentId);
    deps.events.registrationsChanged();
    return c.redirect(`/admin/jugadores/unir?hecho=${joined.value.keptId}`, 303);
  });

  return app;
}

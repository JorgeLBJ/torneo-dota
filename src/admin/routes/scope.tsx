import { setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { AdminEnv, Deps } from '../context.js';
import { renderPage, WORKING_TOURNAMENT_COOKIE } from '../render.js';

/** Resolves `/t/:tid/...` to a tournament (404 page when it does not exist). */
export function tournamentScope(deps: Deps) {
  return createMiddleware<AdminEnv>(async (c, next) => {
    const id = Number(c.req.param('tid'));
    const tournament = Number.isInteger(id) ? deps.repo.getTournamentById(id) : undefined;
    if (!tournament) {
      return renderPage(
        c,
        deps,
        { title: 'No encontrado', active: 'torneos', status: 404 },
        <div class="card">
          <h1>Torneo no encontrado</h1>
          <p class="sub">
            <a href="/admin/torneos">Volver a Torneos</a>
          </p>
        </div>,
      );
    }
    c.set('tournament', tournament);
    // Remember the tournament being worked on, so global pages (Jugadores, Pagos…) keep it in the selector
    // instead of jumping to the one the public site shows.
    setCookie(c, WORKING_TOURNAMENT_COOKIE, String(tournament.id), {
      path: '/admin',
      httpOnly: true,
      sameSite: 'Lax',
      secure: deps.config.secureCookies,
      maxAge: 60 * 60 * 24 * 30,
    });
    return next();
  });
}

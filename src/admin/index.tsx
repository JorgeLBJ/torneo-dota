import { Hono } from 'hono';
import { sameOriginGuard } from '../security.js';
import type { AdminEnv, Deps } from './context.js';
import { loginRoutes, logoutRoutes, requireAdmin } from './routes/auth.js';
import { bannerRoutes } from './routes/banners.js';
import { captureRoutes } from './routes/captures.js';
import { configRoutes } from './routes/config.js';
import { dotaRoutes } from './routes/dota.js';
import { fixtureRoutes } from './routes/fixture.js';
import { observerRoutes } from './routes/observers.js';
import { playerMergeRoutes } from './routes/player-merge.js';
import { playerRecordRoutes } from './routes/player-record.js';
import { poolRoutes } from './routes/pool.js';
import { previaRoutes } from './routes/previa.js';
import { errorPage } from '../http-errors.js';
import { setFlash } from './flash.js';
import { playoffRoutes } from './routes/playoffs.js';
import { resultRoutes } from './routes/results.js';
import { rulesRoutes } from './routes/rules.js';
import { tournamentScope } from './routes/scope.js';
import { accountRoutes } from './routes/account.js';
import { setupRoutes } from './routes/setup.js';
import { streamRoutes } from './routes/stream.js';
import { teamRoutes } from './routes/teams.js';
import { tournamentListRoutes } from './routes/tournaments.js';
import { userRoutes } from './routes/users.js';
import { paymentRoutes } from './routes/payments.js';
import { paymentMethodRoutes } from './routes/payment-methods.js';
import { registrationRoutes } from './routes/registrations.js';

/** Screens with payments, accounts and emails of the players. */
const PRIVATE_PATH = /^\/admin\/(pagos|jugadores|medios-de-pago|t\/\d+\/inscritos)(\/|$)/;

/** Everything mounted under /admin. */
export function adminApp(deps: Deps) {
  const app = new Hono<AdminEnv>();
  // The backoffice must never be framed (clickjacking); the public site, embedded in Google Sites, may be.
  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Frame-Options', 'DENY');
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    c.res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    // Going back shows how things are now, and nothing at all once signed out. Not for a form answered with its mistakes:
    // the browser could not show that page again without sending the form again.
    if (c.req.method === 'GET' && PRIVATE_PATH.test(c.req.path) && !c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'private, no-store');
  });
  app.use('*', sameOriginGuard({ trustProxy: deps.config.trustProxy }));
  // No admin yet: the only way in is the one-time setup form.
  app.use('*', async (c, next) => {
    if (deps.repo.countAdmins() === 0 && c.req.path !== '/admin/setup') return c.redirect('/admin/setup', 303);
    return next();
  });
  app.route('/', setupRoutes(deps));
  app.route('/', loginRoutes(deps));
  app.use('*', requireAdmin(deps));
  app.route('/', logoutRoutes(deps));
  app.use('/t/:tid/*', tournamentScope(deps));
  // A draft tournament has no teams, fixture or results until its previa is confirmed, nor a bracket until its
  // playoff is seeded (S13): keep direct URLs out too. Seeding ends by switching the format to double elimination;
  // a draft tournament confirmed before S13 already plays its league (it has group matches) and stays open.
  app.use('/t/:tid/*', async (c, next) => {
    const tournament = c.get('tournament');
    if (tournament.format === 'draft_league') {
      const section = c.req.path.split('/')[4] ?? '';
      const hidden = ['equipos', 'fixture', 'resultados', 'playoffs'].includes(section);
      const status = hidden ? deps.repo.getDraftSettings(tournament.id)?.status : undefined;
      if (status === 'open') {
        setFlash(c, 'warn', 'La previa está abierta: los equipos se arman en la ruleta y todavía no hay fixture ni resultados.');
        return c.redirect(`/admin/t/${tournament.id}/previa`, 303);
      }
      if (status === 'confirmed' && deps.repo.listMatches(tournament.id, 'group').length === 0) {
        setFlash(c, 'warn', 'Falta la siembra del playoff: cada equipo recibe su letra antes de generar las llaves.');
        return c.redirect(`/admin/t/${tournament.id}/previa/siembra`, 303);
      }
    }
    return next();
  });
  app.route('/', userRoutes(deps));
  app.route('/', observerRoutes(deps));
  app.route('/', poolRoutes(deps));
  app.route('/', playerRecordRoutes(deps));
  app.route('/', playerMergeRoutes(deps));
  app.route('/', paymentRoutes(deps));
  app.route('/', paymentMethodRoutes(deps));
  app.route('/', captureRoutes(deps));
  app.route('/', accountRoutes(deps));
  app.route('/', tournamentListRoutes(deps));
  for (const routes of [configRoutes, registrationRoutes, streamRoutes, rulesRoutes, bannerRoutes, teamRoutes, fixtureRoutes, resultRoutes, playoffRoutes, dotaRoutes, previaRoutes]) app.route('/t/:tid', routes(deps));
  app.notFound((c) => c.html(errorPage({ status: 404, area: 'admin' }), 404));
  return app;
}

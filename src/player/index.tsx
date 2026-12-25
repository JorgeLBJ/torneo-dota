import { Hono } from 'hono';
import { sameOriginGuard } from '../security.js';
import type { PlayerDeps, PlayerEnv } from './context.js';
import { accessRoutes } from './routes/access.js';
import { panelRoutes } from './routes/panel.js';
import { recordRoutes } from './routes/record.js';
import { registrationRoutes } from './routes/registration.js';
import { requirePlayer } from './session.js';

/** Everything mounted under /cuenta: the players' own area. */
export function playerApp(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  app.use('*', async (c, next) => {
    await next();
    // Personal pages: never framed, never cached, never indexed, and their address (an activation link) never leaks.
    c.res.headers.set('X-Frame-Options', 'DENY');
    c.res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    c.res.headers.set('Referrer-Policy', 'same-origin');
    c.res.headers.set('Cache-Control', 'private, no-store');
  });
  app.use('*', sameOriginGuard({ trustProxy: deps.config.trustProxy }));
  app.route('/', accessRoutes(deps));
  app.use('*', requirePlayer(deps));
  app.route('/', panelRoutes(deps));
  app.route('/', registrationRoutes(deps));
  app.route('/', recordRoutes(deps));
  return app;
}

import { Hono } from 'hono';
import type { AdminEnv, Deps } from '../context.js';
import { renderPage } from '../render.js';
import { PageHead } from '../views/parts.js';

/** Inbox of payments, the review of one and registering by hand: /admin/pagos. */
export function paymentRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  app.get('/pagos', (c) => renderPage(c, deps, { title: 'Pagos', active: 'pagos' }, <PageHead title="Pagos" />));
  return app;
}

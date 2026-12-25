import { Hono } from 'hono';
import type { AdminEnv, Deps } from '../context.js';
import { renderPage } from '../render.js';
import { PageHead } from '../views/parts.js';

/** Accounts where the players pay and their history: /admin/medios-de-pago. */
export function paymentMethodRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  app.get('/medios-de-pago', (c) => renderPage(c, deps, { title: 'Medios de pago', active: 'medios' }, <PageHead title="Medios de pago" />));
  return app;
}

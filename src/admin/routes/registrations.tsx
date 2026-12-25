import { Hono } from 'hono';
import type { AdminEnv, Deps } from '../context.js';
import { renderPage } from '../render.js';
import { PageHead } from '../views/parts.js';

/** Players registered in one tournament: /admin/t/:tid/inscritos. */
export function registrationRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  app.get('/inscritos', (c) => renderPage(c, deps, { title: 'Inscritos', active: 'inscritos', tournament: c.get('tournament') }, <PageHead title="Inscritos" />));
  return app;
}

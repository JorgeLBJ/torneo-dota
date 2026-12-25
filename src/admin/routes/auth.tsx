import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie } from 'hono/cookie';
import { destroySession } from '../../auth/session.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str } from '../form.js';
import { setFlash, takeFlash } from '../flash.js';
import { currentAdmin, SESSION_COOKIE, signInAdmin } from '../session.js';
import { LoginPage, TooManyAttemptsPage } from '../views/auth.js';

export function loginRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();

  app.get('/login', (c) => c.html(<LoginPage flash={takeFlash(c)} />));

  app.post('/login', async (c) => {
    const body = await readBody(c);
    const result = await signInAdmin(c, deps, deps.limiter, str(body, 'username'), typeof body.password === 'string' ? body.password : '');
    if (result === 'wait') return c.html(<TooManyAttemptsPage />, 429);
    if (result === 'wrong') {
      setFlash(c, 'error', 'Usuario o contraseña incorrectos.');
      return c.redirect('/admin/login', 303);
    }
    return c.redirect('/admin', 303);
  });

  return app;
}

/** Middleware: requires a valid session cookie, otherwise redirects to the login. */
export function requireAdmin(deps: Deps) {
  return createMiddleware<AdminEnv>(async (c, next) => {
    const admin = currentAdmin(c, deps);
    if (!admin) return c.redirect('/admin/login', 303);
    c.set('admin', admin);
    return next();
  });
}

export function logoutRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  app.post('/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) destroySession(deps.repo, token);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.redirect('/admin/login', 303);
  });
  return app;
}

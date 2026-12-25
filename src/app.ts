import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { PUBLIC_DIR, assetUrl } from './assets.js';
import { flashFor } from './flash.js';
import { adminApp } from './admin/index.js';
import { LoginRateLimiter } from './auth/rate-limit.js';
import type { AppConfig } from './config.js';
import { clockOf } from './clock.js';
import { createRepository } from './db/repository.js';
import { CODES_PER_EMAIL, CODES_PER_VISITOR } from './domain/accounts.js';
import { errorPage } from './http-errors.js';
import { createEvents } from './events.js';
import { FAVICON_SVG } from './favicon.js';
import { GSI_MAX_BODY_BYTES, gsiRoutes } from './gsi/routes.js';
import { playerApp } from './player/index.js';
import { publicApp } from './public/routes.js';
import { freeRoutes } from './public/free.js';
import { CapturedDotaSource } from './dota/captured.js';
import { OpenDotaSource } from './dota/opendota.js';
import { OpenDotaPlayerSource } from './dota/players.js';
import { CachedDotaSource } from './dota/source.js';
import { LocalImageStore } from './storage/local.js';

export type { AppConfig } from './config.js';

export interface CreateAppOptions {
  db: Database.Database;
  config: AppConfig;
}

/** Largest accepted request body; every form in the app is far smaller. */
export const MAX_BODY_BYTES = 64 * 1024;
/** One save of the Equipos screen: several 5 MB pictures plus the multipart envelope. */
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
/** One banner form: a picture of up to 10 MB plus the multipart envelope. */
export const MAX_BANNER_UPLOAD_BYTES = 11 * 1024 * 1024;
/** One payment picture of up to 8 MB (a screenshot or the organizer's QR) plus the multipart envelope. */
export const MAX_PAYMENT_UPLOAD_BYTES = 9 * 1024 * 1024;
const GSI_PATH = '/gsi'; // Game State Integration payloads from the observers' Dota clients
const IMAGE_UPLOAD_PATH = /^\/admin\/t\/\d+\/equipos\/lote$/; // the Equipos batch save, which may carry cropped images
const BANNER_UPLOAD_PATH = /^\/admin\/t\/\d+\/banners(\/\d+)?$/; // create/update of a banner, which carries its picture
const PAYMENT_UPLOAD_PATH =
  /^\/(cuenta\/torneos\/[^/]+\/inscribirme|cuenta\/inscripciones\/\d+|admin\/medios-de-pago\/yape|admin\/pagos\/manual)$/; // the forms that carry a payment picture

/** Largest unread body worth waiting for; the connection of anything bigger is just cut. */
const MAX_DISCARDED_BYTES = 40 * 1024 * 1024;

/** Reads what nobody read of a request, keeping nothing. */
async function discardBody(request: Request): Promise<void> {
  if (request.bodyUsed || !request.body || request.body.locked || Number(request.headers.get('content-length') ?? Infinity) > MAX_DISCARDED_BYTES) return;
  const reader = request.body.getReader();
  try {
    while (!(await reader.read()).done);
  } catch {
    // The browser went away: there is nobody left to answer.
  }
}

export function createApp({ db, config }: CreateAppOptions) {
  const now = clockOf(config);
  const repo = createRepository(db, now);
  const events = createEvents();
  const limiter = new LoginRateLimiter();
  const accountLimiter = new LoginRateLimiter();
  const uploadLimiter = new LoginRateLimiter({ maxFailures: 30, windowMs: 60_000 });
  const minute = 60_000;
  const limits = {
    login: new LoginRateLimiter(),
    loginEmail: new LoginRateLimiter({ maxFailures: 10, windowMs: 15 * minute }),
    codesPerEmail: new LoginRateLimiter({ maxFailures: CODES_PER_EMAIL / 2, windowMs: 24 * 60 * minute }),
    codesPerVisitor: new LoginRateLimiter({ maxFailures: CODES_PER_VISITOR, windowMs: 24 * 60 * minute }),
    codes: new LoginRateLimiter({ maxFailures: 10, windowMs: 10 * minute }),
    lookup: new LoginRateLimiter({ maxFailures: 20, windowMs: minute }),
    uploads: new LoginRateLimiter({ maxFailures: 10, windowMs: 10 * minute }),
  };
  const mailer = config.mailer ?? null;
  const images = config.imageStore ?? null;
  // Matches our observers captured win; anything else goes to the configured source (cached OpenDota by default).
  const dota = new CapturedDotaSource(repo, config.dotaSource ?? new CachedDotaSource(new OpenDotaSource()));
  const player = config.playerSource ?? new OpenDotaPlayerSource();
  const app = new Hono();

  const smallBodies = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.text('La solicitud es demasiado grande.', 413) });
  const imageBodies = bodyLimit({
    maxSize: MAX_UPLOAD_BYTES,
    onError: (c) => c.json({ error: 'Los cambios son demasiado grandes (máximo 30 MB en total, 5 MB por imagen).' }, 413),
  });
  const bannerBodies = bodyLimit({
    maxSize: MAX_BANNER_UPLOAD_BYTES,
    onError: (c) => c.text('La imagen es demasiado grande: el máximo es 10 MB.', 413),
  });
  const paymentBodies = bodyLimit({
    maxSize: MAX_PAYMENT_UPLOAD_BYTES,
    // These are plain forms: the page they came from explains it, instead of a bare text without a way back.
    onError: (c) => {
      const back = c.req.path === '/admin/medios-de-pago/yape' ? '/admin/medios-de-pago' : c.req.path;
      flashFor(back.startsWith('/admin') ? '/admin' : '/cuenta').setFlash(c, 'error', 'La imagen es demasiado grande: el máximo es 8 MB. Elige otra y vuelve a enviar el formulario.');
      // The path arrives decoded, and a header takes no line breaks.
      return c.redirect(encodeURI(back), 303);
    },
  });
  const gsiBodies = bodyLimit({ maxSize: GSI_MAX_BODY_BYTES, onError: (c) => c.json({ error: 'too_large' }, 413) });
  // Session over, tournament closed, picture too big: these forms are often answered without reading the picture, and a
  // browser still sending it shows a connection error instead of the answer. What is left is read and thrown away first.
  app.use('*', async (c, next) => {
    await next();
    if (c.req.method === 'POST' && PAYMENT_UPLOAD_PATH.test(c.req.path)) await discardBody(c.req.raw);
  });
  // Only the image upload, payment and GSI routes may carry a large body; everything else keeps the small cap.
  app.use('*', (c, next) => {
    if (c.req.path === GSI_PATH) return gsiBodies(c, next);
    if (BANNER_UPLOAD_PATH.test(c.req.path)) return bannerBodies(c, next);
    if (PAYMENT_UPLOAD_PATH.test(c.req.path)) return paymentBodies(c, next);
    return IMAGE_UPLOAD_PATH.test(c.req.path) ? imageBodies(c, next) : smallBodies(c, next);
  });

  // Static files (CSS, JS, self-hosted hero portraits) are served from ./public under /assets.
  // Only URLs carrying the file's current fingerprint (see assetUrl) are immutable; portraits and the
  // hero background keep plain URLs, so they get a day and are revalidated after that.
  app.use('/assets/*', async (c, next) => {
    await next();
    if (!c.res.ok) return;
    const fingerprinted = assetUrl(c.req.path.slice('/assets/'.length)) === `${c.req.path}?v=${c.req.query('v')}`;
    c.res.headers.set('Cache-Control', fingerprinted ? 'public, max-age=31536000, immutable' : 'public, max-age=86400');
  });
  app.use(
    '/assets/*',
    serveStatic({ root: relative(process.cwd(), PUBLIC_DIR) || '.', rewriteRequestPath: (p) => p.replace(/^\/assets/, '') }),
  );
  // Liveness for Docker/monitors: no auth, never cached; 503 when the database does not answer.
  app.get('/healthz', (c) => {
    c.header('Cache-Control', 'no-store');
    try {
      db.prepare('SELECT 1').pluck().get();
      return c.json({ status: 'ok' });
    } catch {
      return c.json({ status: 'error' }, 503);
    }
  });
  // Crawlers: public pages are open, the backoffice is not (see public/robots.txt).
  app.get('/robots.txt', (c) => c.body(readFileSync(`${PUBLIC_DIR}/robots.txt`, 'utf8'), 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }));
  // With the local adapter the app serves the files itself; R2 serves its own.
  if (images instanceof LocalImageStore) {
    app.get('/uploads/*', async (c) => {
      const bytes = await images.read(c.req.path.slice('/uploads/'.length));
      if (!bytes) return c.text('No encontrado.', 404);
      return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' });
    });
  }
  app.get('/favicon.svg', (c) => c.body(FAVICON_SVG, 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' }));
  app.get('/favicon.ico', (c) => c.body(null, 204));
  app.route('/admin', adminApp({ repo, events, config, limiter, accountLimiter, now, images, uploadLimiter, dota, player, mailer }));
  app.route('/cuenta', playerApp({ repo, events, config, now, dota: player, mailer, limits }));
  app.route('/', gsiRoutes({ repo, events }));
  app.route('/', freeRoutes({ repo }));
  app.route('/', publicApp({ repo, events, config, now, images }));
  // Anything under /admin keeps the panel's look; inside a tournament whose previa is still open the second
  // way out is that previa, otherwise the tournament list. The public 404 stays as it was.
  app.notFound((c) => {
    const path = c.req.path;
    if (path !== '/admin' && !path.startsWith('/admin/')) return c.html(errorPage({ status: 404 }), 404);
    const tid = Number(/^\/admin\/t\/(\d+)(?:\/|$)/.exec(path)?.[1] ?? 0);
    const tournament = tid ? repo.getTournamentById(tid) : undefined;
    const draftOpen = tournament?.format === 'draft_league' && repo.getDraftSettings(tid)?.status === 'open';
    const links = draftOpen ? [{ href: `/admin/t/${tid}/previa`, label: 'Ir a la previa' }] : [{ href: '/admin/torneos', label: 'Ver torneos' }];
    return c.html(errorPage({ status: 404, area: 'admin', links }), 404);
  });

  return { app, repo, events };
}

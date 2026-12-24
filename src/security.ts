import type { Context, MiddlewareHandler } from 'hono';
import { errorPage } from './http-errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

/**
 * CSRF defence for state-changing requests: the Origin (or, if absent, the
 * Referer) must point at this same host. Missing both is rejected.
 */
export function sameOriginGuard(options: { trustProxy: boolean }): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const source = hostOf(c.req.header('origin')) ?? hostOf(c.req.header('referer'));
    const allowed = new Set([new URL(c.req.url).host]);
    const forwarded = c.req.header('x-forwarded-host');
    if (options.trustProxy && forwarded) for (const h of forwarded.split(',')) allowed.add(h.trim());
    if (source === null || !allowed.has(source)) {
      // A form post from another site gets a readable page; API-ish clients keep the plain text.
      if ((c.req.header('accept') ?? '').includes('text/html')) {
        // Same refusal, only the page style follows the surface the form came from.
        const area = new URL(c.req.url).pathname.startsWith('/admin') ? 'admin' : 'public';
        return c.html(errorPage({ status: 403, area }), 403);
      }
      return c.text('Solicitud rechazada: origen no permitido.', 403);
    }
    return next();
  };
}

/**
 * Client address used to key the login rate limiter.
 * Behind a trusted proxy the right-most X-Forwarded-For entry is the one the
 * proxy itself appended; anything to its left is client-controlled. This assumes exactly one trusted
 * proxy hop in front of the app (Caddy on the same host): with more hops, the right-most entry would be
 * the inner proxy, not the client.
 */
export function clientKey(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const hops = c.req.header('x-forwarded-for')?.split(',');
    const last = hops?.[hops.length - 1]?.trim();
    if (last) return last;
  }
  return c.env?.incoming?.socket?.remoteAddress ?? 'unknown';
}

/** Host the visitor used to reach the app (the first X-Forwarded-Host behind a trusted proxy). */
export function requestHost(c: Context, trustProxy: boolean): string {
  const forwarded = trustProxy ? c.req.header('x-forwarded-host')?.split(',')[0]?.trim() : undefined;
  return forwarded || c.req.header('host') || new URL(c.req.url).host;
}

/**
 * Origin used in absolute share URLs: PUBLIC_BASE_URL when configured, otherwise the one the visitor used
 * (scheme and host from X-Forwarded-Proto / X-Forwarded-Host only when the proxy is trusted).
 */
export function publicOrigin(c: Context, config: { trustProxy: boolean; publicBaseUrl?: string }): string {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const proto = config.trustProxy ? c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() : undefined;
  const scheme = proto === 'https' || proto === 'http' ? proto : new URL(c.req.url).protocol.replace(':', '');
  return `${scheme}://${requestHost(c, config.trustProxy)}`;
}

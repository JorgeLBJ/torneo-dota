import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { RegistrationRow } from '../../db/repository.js';
import { queueWarning } from '../../domain/payment-review.js';
import { isPayMethod, type RegistrationState } from '../../domain/registrations.js';
import { matchesSearch } from '../../domain/pool.js';
import { unreachable } from '../../services/notices.js';
import { paymentCase, remindedSince } from '../../services/registrations.js';
import type { AdminEnv, Deps } from '../context.js';
import { positiveInt } from '../form.js';
import { renderPage } from '../render.js';
import { FILTER_METHODS, PaymentsView, type InboxFilters } from '../views/payments.js';
import { paymentManualRoutes } from './payment-manual.js';
import { doneFrom, paymentReviewRoutes } from './payment-review.js';

const SSE_RETRY_MS = 3000;
const HEARTBEAT_MS = 25_000;
const STATES: readonly RegistrationState[] = ['revision', 'observado', 'confirmado', 'anulado'];

/** Inbox of payments, the review of one and registering by hand: /admin/pagos. */
export function paymentRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  app.get('/pagos', (c) => {
    const all = repo.listRegistrations();
    const tournaments = repo.listTournaments().filter((t) => t.registration !== 'sin' || all.some((r) => r.tournamentId === t.id));
    // Without a choice the list starts in the active tournament; «0» is every one of them.
    const asked = c.req.query('torneo');
    const tournamentId =
      asked === undefined ? (tournaments.find((t) => t.isActive)?.id ?? 0) : (tournaments.find((t) => t.id === positiveInt(asked))?.id ?? 0);
    const medio = c.req.query('medio') ?? '';
    const filters: InboxFilters = {
      state: STATES.find((state) => state === c.req.query('estado')) ?? 'revision',
      tournamentId,
      q: (c.req.query('q') ?? '').trim().slice(0, 60),
      method: FILTER_METHODS.find((method) => method === medio) ?? '',
    };
    const inTournament = all.filter((r) => tournamentId === 0 || r.tournamentId === tournamentId);
    const rows = inTournament.filter(
      (r) => r.state === filters.state && (!filters.method || r.method === filters.method) && matchesSearch(`${r.playerName} ${r.operation ?? ''}`, filters.q),
    );
    const waiting = inTournament.filter((r) => r.state === 'revision');
    const counts = Object.fromEntries(STATES.map((state) => [state, inTournament.filter((r) => r.state === state).length])) as Record<RegistrationState, number>;
    const selected = filters.state === 'revision' ? (rows.find((r) => r.id === positiveInt(c.req.query('ver') ?? '')) ?? rows[0]) : undefined;
    const zones = new Map(tournaments.map((t) => [t.id, t.timezone]));

    return renderPage(
      c,
      deps,
      { title: 'Pagos', active: 'pagos', assets: ['payments.css', 'payments.js'] },
      <PaymentsView
        filters={filters}
        tournaments={tournaments}
        confirmed={tournamentId ? repo.countRegistrations(tournamentId).confirmado : 0}
        counts={counts}
        rows={rows}
        // One that an admin sent back with «Deshacer» did not just arrive: the open page must not announce it.
        waiting={waiting.filter((r) => repo.listRegistrationEvents(r.id).at(-1)?.kind !== 'reabierto')}
        elsewhere={all.filter((r) => r.state === 'revision').length - waiting.length}
        open={
          selected && {
            review: paymentCase(repo, selected),
            unreachable: unreachable(repo, selected.playerId),
            holder: isPayMethod(selected.method) ? repo.getPaymentMethod(selected.method).holder : null,
          }
        }
        observed={
          filters.state === 'observado'
            ? rows.map((r) => ({ review: paymentCase(repo, r), unreachable: unreachable(repo, r.playerId), reminded: remindedSince(repo, r.id, deps.now()) }))
            : []
        }
        warningOf={(r: RegistrationRow) => queueWarning(paymentCase(repo, r).warnings)}
        now={deps.now()}
        timeZone={(id) => zones.get(id)!}
        done={doneFrom(deps, c)}
      />,
    );
  });

  /**
   * Server-sent events for the inbox: `hello` on connect, `change` whenever a registration changed (the page then
   * re-fetches itself) and `ping` as heartbeat.
   */
  app.get('/pagos/eventos', (c) => {
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let wake: (() => void) | undefined;
      let unsubscribe: (() => void) | undefined;
      const cleanup = () => {
        unsubscribe?.();
        unsubscribe = undefined;
        clearTimeout(timer);
        wake?.();
      };
      stream.onAbort(cleanup);
      try {
        unsubscribe = deps.events.onRegistrationsChanged(() => {
          stream.writeSSE({ event: 'change', data: '{}' }).catch(() => undefined);
        });
        await stream.writeSSE({ event: 'hello', data: '{}', retry: SSE_RETRY_MS });
        while (!stream.aborted) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, deps.config.heartbeatMs ?? HEARTBEAT_MS);
          });
          if (stream.aborted) break;
          await stream.writeSSE({ event: 'ping', data: '{}' });
        }
      } catch {
        // The client went away mid-write; nothing to report.
      } finally {
        cleanup();
      }
    });
  });

  app.route('/', paymentManualRoutes(deps));
  app.route('/', paymentReviewRoutes(deps));
  return app;
}

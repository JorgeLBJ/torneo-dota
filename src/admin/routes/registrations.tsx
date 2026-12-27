import { Hono } from 'hono';
import type { Tournament } from '../../db/repository.js';
import { isUnchecked, medalForMmr, mmrMark, positionShort, unmarked } from '../../domain/pool.js';
import { formatMoney, METHOD_NAMES } from '../../domain/registrations.js';
import { shortDateTime } from '../../format/human.js';
import { publicOrigin } from '../../security.js';
import { NO_USABLE_METHOD, nobodyCanPay } from '../../services/registration-settings.js';
import type { AdminEnv, Deps } from '../context.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { RegistrationsView, type PendingEntry, type RosterEntry } from '../views/registrations.js';
import { isOver } from '../../services/state.js';
import { tournamentCard } from '../../services/tournament-card.js';

/** A cell of the downloaded list: a text that looks like a formula is written so Excel does not run it. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Players registered in one tournament: /admin/t/:tid/inscritos. */
export function registrationRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  /** Confirmed players strongest first; then what waits for review (oldest first) and what waits for the player. */
  function roster(tournament: Tournament) {
    const over = isOver(repo, tournament);
    const players = new Map(repo.listPoolPlayers().map((player) => [player.id, over ? unmarked(player) : player]));
    const entries: RosterEntry[] = repo
      .listRegistrations({ tournamentId: tournament.id })
      .map((registration) => ({ registration, player: players.get(registration.playerId)! }));
    const inState = (state: string) => entries.filter((entry) => entry.registration.state === state);
    const confirmed = inState('confirmado').sort((a, b) => (b.player.mmr ?? 0) - (a.player.mmr ?? 0));
    const observed = inState('observado').sort((a, b) => (a.registration.sentAt ?? '').localeCompare(b.registration.sentAt ?? ''));
    const pending: PendingEntry[] = [...inState('revision'), ...observed].map((entry) => ({ ...entry, warnings: warnings(entry, over) }));
    return { confirmed, pending };
  }

  function warnings({ registration: r, player }: RosterEntry, over: boolean): string[] {
    const found: string[] = [];
    const twin = r.operation ? repo.findConfirmedOperation(r.operation, r.id) : undefined;
    if (twin) found.push(`La operación ${r.operation} ya la usó ${twin.playerName}.`);
    if (r.amount < r.fee) found.push(`Envió ${formatMoney(r.amount, r.currency)} y el costo es ${formatMoney(r.fee, r.currency)}.`);
    if (!over && isUnchecked(player)) found.push(`${player.checkedAt ? 'MMR' : 'ID de Dota y MMR'} por corroborar. No frena su inscripción.`);
    return found;
  }

  app.get('/inscritos', (c) => {
    const tournament = c.get('tournament');
    return renderPage(
      c,
      deps,
      { title: 'Inscritos', active: 'inscritos', tournament, assets: ['registrations.css', 'registrations.js'] },
      <RegistrationsView
        tournament={tournament}
        counts={repo.countRegistrations(tournament.id)}
        {...roster(tournament)}
        cuts={repo.listMedalCuts()}
        tab={c.req.query('ver') === 'pendientes' ? 'pendientes' : 'inscritos'}
        link={`${publicOrigin(c, deps.config)}/t/${tournament.slug}`}
        now={deps.now()}
        card={tournamentCard(repo, tournament, deps.now())}
        refused={c.req.query('falta') === 'medios'}
      />,
    );
  });

  app.get('/inscritos/lista.csv', (c) => {
    const tournament = c.get('tournament');
    const cuts = repo.listMedalCuts();
    const rows = roster(tournament).confirmed.map(({ registration: r, player }) => [
      player.name,
      player.region ?? '',
      player.mmr === null ? '' : String(player.mmr),
      mmrMark(player),
      medalForMmr(player.mmr, cuts)?.label ?? 'Sin medalla',
      player.roles.map(positionShort).join(' '),
      METHOD_NAMES[r.method],
      r.amount > 0 ? formatMoney(r.amount, r.currency) : '',
      r.decidedAt ? shortDateTime(r.decidedAt, tournament.timezone) : '',
    ]);
    const header = ['Jugador', 'Región', 'MMR', 'Nota del MMR', 'Medalla', 'Roles', 'Medio', 'Monto', 'Confirmado'];
    // The BOM makes Excel read the accents, and «;» is the separator it splits by in Spanish.
    const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
    return c.body(csv, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="inscritos-${tournament.slug}.csv"`,
      'cache-control': 'no-store',
    });
  });

  /** Opens or closes from the list; only a tournament that already takes registrations can do either. */
  app.post('/inscritos/:action{abrir|cerrar}', (c) => {
    const tournament = c.get('tournament');
    const open = c.req.param('action') === 'abrir';
    const back = `/admin/t/${tournament.id}/inscritos`;
    const refuse = (message: string, to = back) => {
      setFlash(c, 'error', message);
      return c.redirect(to, 303);
    };
    if (tournament.registration !== (open ? 'cerrada' : 'abierta')) {
      return refuse(open ? 'Las inscripciones no están cerradas.' : 'Las inscripciones no están abiertas.');
    }
    if (open && tournament.registrationClosesAt !== null && tournament.registrationClosesAt <= deps.now().toISOString()) {
      return refuse('La fecha de cierre ya pasó. Cámbiala en Configuración para volver a abrirlas.');
    }
    if (open && nobodyCanPay(repo, tournament)) return refuse(NO_USABLE_METHOD, `${back}?falta=medios`);
    repo.updateTournament(tournament.id, { registration: open ? 'abierta' : 'cerrada' });
    deps.events.tournamentChanged(tournament.id);
    setFlash(c, 'ok', open ? 'Inscripciones abiertas.' : 'Inscripciones cerradas.');
    return c.redirect(back, 303);
  });

  return app;
}

import { Hono } from 'hono';
import type { RegistrationRow } from '../../db/repository.js';
import { medalForMmr } from '../../domain/pool.js';
import { methodsFor } from '../../services/payment-methods.js';
import { checkCanRegister } from '../../services/registrations.js';
import { openTournaments, tournamentCard } from '../../services/tournament-card.js';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { takeFlash } from '../flash.js';
import { PanelHome, PaymentsPage, type Entry } from '../views/panel.js';

/** The home of a signed-in player and the list of their payments. */
export function panelRoutes(deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  const { repo, now } = deps;

  app.get('/', (c) => {
    const player = c.get('player');
    // The newest of each tournament: the live one, or else the last that ended.
    const latest = new Map<number, RegistrationRow>();
    for (const registration of repo.listRegistrations({ playerId: player.id }).sort((a, b) => a.id - b.id)) {
      latest.set(registration.tournamentId, registration);
    }
    const open = openTournaments(repo, now());
    const others = [...latest.keys()]
      .filter((id) => !open.some((card) => card.tournament.id === id))
      .map((id) => repo.getTournamentById(id)!)
      .filter((tournament) => !tournament.archivedAt)
      .map((tournament) => tournamentCard(repo, tournament, now()));
    const entries: Entry[] = [...open, ...others]
      .sort((a, b) => Number(b.tournament.isActive) - Number(a.tournament.isActive))
      .map((card) => {
        const registration = latest.get(card.tournament.id);
        return {
          card,
          registration,
          canRegister: checkCanRegister(repo, card.tournament, player.id, now()).ok,
          refundedAt: registration ? (repo.listRegistrationEvents(registration.id).filter((event) => event.kind === 'devuelto').at(-1)?.createdAt ?? null) : null,
          methods: methodsFor(repo, card.tournament),
        };
      });
    return c.html(<PanelHome player={player} flash={takeFlash(c)} entries={entries} medal={medalForMmr(player.mmr, repo.listMedalCuts())} />);
  });

  app.get('/pagos', (c) => {
    const player = c.get('player');
    const payments = repo
      .listRegistrations({ playerId: player.id })
      // A free or exempt registration paid nothing.
      .filter((registration) => registration.amount > 0)
      .sort((a, b) => b.id - a.id)
      .map((registration) => ({ registration, timeZone: repo.getTournamentById(registration.tournamentId)!.timezone }));
    return c.html(<PaymentsPage player={player} flash={takeFlash(c)} payments={payments} />);
  });

  return app;
}

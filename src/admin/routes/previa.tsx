import { Hono } from 'hono';
import type { DraftState } from '../../domain/draft.js';
import {
  DRAFT_CAP_DEFAULT,
  canConfirmDraft,
  canJoinDraft,
  capCheck,
  checkCaptain,
  checkPick,
  draftFreePlayers,
  draftMissing,
  draftOpenSlots,
  draftTeams,
  nextDraftSlot,
  parseDraftSettings,
  roundAfterPick,
  teamName,
} from '../../domain/draft.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str } from '../form.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { fail, ok, type Checked } from '../validate.js';
import { PreviaView, DraftBoardView, DraftTurnDialog } from '../views/previa.js';
import { regenerateFixture } from '../../services/fixture.js';

const back = (tid: number, rest = '') => `/admin/t/${tid}/previa${rest}`;

function stateOf(deps: Deps, tournamentId: number): DraftState | undefined {
  return deps.repo.getDraftState(tournamentId);
}

function requireDraft(deps: Deps, tournamentId: number): Checked<DraftState> {
  const state = stateOf(deps, tournamentId);
  return state ? ok(state) : fail('La previa de este torneo no existe.');
}

export function previaRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  app.get('/previa', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const quitar = Number(c.req.query('quitar') ?? 0);
    const removing = quitar ? state.participants.find((player) => player.id === quitar) : undefined;
    const removingCaptain = removing ? state.captains.find((captain) => captain.playerId === removing.id) : undefined;
    const removingPick = removing ? state.picks.find((pick) => pick.playerId === removing.id) : undefined;
    const removingWhere = removingCaptain
      ? `capitán de ${teamName(removingCaptain.slot)}`
      : removingPick
        ? `jugador de ${teamName(removingPick.slot)}`
        : undefined;
    return renderPage(
      c,
      deps,
      { title: 'Previa', active: 'previa', tournament },
      <PreviaView
        tournament={tournament}
        state={state}
        available={repo
          .listPoolPlayers()
          .filter((player) => player.mmr !== null && !state.participants.some((p) => p.id === player.id))
          .map((player) => ({ id: player.id, name: player.name, mmr: player.mmr!, region: player.region, roles: player.roles, dotaNick: player.dotaNick }))}
        teams={draftTeams(state)}
        missing={draftMissing(state)}
        capDefault={DRAFT_CAP_DEFAULT}
        removing={removing}
        removingWhere={removingWhere}
      />,
    );
  });

  app.post('/previa', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const settings = parseDraftSettings({ teams: str(body, 'teams'), mmrCap: str(body, 'mmrCap'), wheelMode: str(body, 'wheelMode') });
    if (!settings.ok) {
      setFlash(c, 'error', settings.error);
      return c.redirect(back(tournament.id), 303);
    }
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (settings.value.teams < Math.max(...draftTeams(state).filter((t) => t.players.length > 0).map((t) => t.slot), 0)) {
      setFlash(c, 'error', 'No puedes reducir los equipos por debajo de uno que ya tiene jugadores.');
      return c.redirect(back(tournament.id), 303);
    }
    // Captains come as `captain:<slot>`; they must be participants.
    const captains: { slot: number; playerId: number }[] = [];
    for (let slot = 1; slot <= settings.value.teams; slot += 1) {
      const raw = str(body, `captain:${slot}`);
      const playerId = raw === '' ? null : Number(raw);
      const checked = checkCaptain(state, slot, playerId);
      if (!checked.ok) {
        setFlash(c, 'error', checked.error);
        return c.redirect(back(tournament.id), 303);
      }
      if (checked.value !== null) captains.push({ slot, playerId: checked.value });
    }
    repo.transaction(() => {
      repo.updateDraftSettings(tournament.id, { ...settings.value, teams: settings.value.teams });
      for (let slot = 1; slot <= settings.value.teams; slot += 1) {
        const found = captains.find((captain) => captain.slot === slot);
        repo.setDraftCaptain(tournament.id, slot, found ? found.playerId : null);
      }
    });
    setFlash(c, 'ok', 'Previa guardada.');
    return c.redirect(back(tournament.id), 303);
  });

  app.post('/previa/participantes', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const playerId = Number(str(body, 'playerId'));
    const player = repo.getPoolPlayer(playerId);
    const state = stateOf(deps, tournament.id);
    let addedName: string | null = null;
    if (!player || !state) {
      setFlash(c, 'error', 'Ese jugador no existe en la bolsa.');
    } else if (state.participants.some((p) => p.id === player.id)) {
      setFlash(c, 'error', `${player.name} ya es participante.`);
    } else {
      const checked = canJoinDraft(player);
      if (!checked.ok) setFlash(c, 'error', checked.error);
      else {
        repo.addDraftParticipant(tournament.id, player.id);
        addedName = player.name;
        setFlash(c, 'ok', `${player.name} se añadió a la previa.`);
      }
    }
    if (c.req.query('json') === '1') {
      return addedName === null ? c.json({ ok: false, error: 'No se pudo añadir.' }, 400) : c.json({ ok: true, name: addedName });
    }
    return c.redirect(back(tournament.id), 303);
  });

  app.post('/previa/participantes/:playerId/eliminar', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const playerId = Number(c.req.param('playerId'));
    const state = stateOf(deps, tournament.id);
    const player = state?.participants.find((p) => p.id === playerId);
    if (!state || !player) {
      setFlash(c, 'error', 'Ese jugador no está en la previa.');
      return c.redirect(back(tournament.id), 303);
    }
    const captainOf = state.captains.find((captain) => captain.playerId === playerId);
    const picked = state.picks.find((pick) => pick.playerId === playerId);
    if ((captainOf || picked) && str(body, 'confirmar') !== '1') {
      const where = captainOf ? `capitán de ${teamName(captainOf.slot)}` : `jugador de ${teamName(picked!.slot)}`;
      setFlash(c, 'warn', `${player.name} es ${where}. Si lo quitas, ese equipo queda incompleto: confirma desde la lista.`);
      return c.redirect(`${back(tournament.id)}?quitar=${player.id}`, 303);
    }
    repo.removeDraftParticipant(tournament.id, player.id);
    setFlash(c, 'ok', `${player.name} se quitó de la previa.`);
    return c.redirect(back(tournament.id), 303);
  });

  app.get('/previa/ruleta', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const turnOpen = c.req.query('turno') === '1' || c.req.query('pantalla') === '1';
    const animate = c.req.query('giro') === '1';
    return renderPage(
      c,
      deps,
      { title: 'Ruleta', active: 'previa', tournament },
      <>
        <DraftBoardView
          state={state}
          teams={draftTeams(state)}
          free={draftFreePlayers(state)}
          missing={draftMissing(state)}
          turnOpen={turnOpen}
          tournament={tournament}
        />
        {turnOpen ? (
          <DraftTurnDialog
            state={state}
            teams={draftTeams(state)}
            free={draftFreePlayers(state)}
            tournament={tournament}
            animate={animate}
          />
        ) : null}
      </>,
    );
  });

  app.post('/previa/ruleta/girar', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (state.settings.pendingSlot !== null) {
      setFlash(c, 'warn', `${teamName(state.settings.pendingSlot)} todavía no eligió. Asigna o invalida el giro.`);
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    // Round mode: if every team with room already picked in this round, the wheel starts the next one.
    if (state.settings.wheelMode === 'round') {
      const open = draftOpenSlots(state);
      const everyonePicked = open.length > 0 && open.every((candidate) => state.picks.some((pick) => pick.round === state.settings.round && pick.slot === candidate));
      if (everyonePicked) {
        const round = state.settings.round + 1;
        repo.updateDraftSettings(tournament.id, { round });
        state.settings.round = round;
      }
    }
    const slot = nextDraftSlot(state);
    if (slot === null) {
      setFlash(c, 'error', 'Todos los equipos están completos: confirma la previa.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    repo.updateDraftSettings(tournament.id, { pendingSlot: slot });
    if (c.req.query('json') === '1') return c.json({ slot, round: state.settings.round });
    return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1&giro=1`, 303);
  });

  app.post('/previa/ruleta/asignar', async (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const body = await readBody(c);
    const slot = state.settings.pendingSlot;
    const playerId = Number(str(body, 'playerId'));
    if (slot === null) {
      setFlash(c, 'error', 'Primero gira la ruleta.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    const checked = checkPick(state, slot, playerId);
    if (!checked.ok) {
      setFlash(c, 'error', checked.error);
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    const cap = capCheck(state, slot, checked.value);
    if (cap.over && str(body, 'confirmarSobreTope') !== '1') {
      setFlash(c, 'warn', `${teamName(slot)} pasaría el tope por ${(cap.excess).toLocaleString('es-PE')}. Confirma la elección para continuar.`);
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    repo.transaction(() => {
      repo.addDraftPick(tournament.id, slot, playerId, state.settings.round);
      const nextRound = roundAfterPick({ ...state, picks: [...state.picks, { slot, playerId, round: state.settings.round, pickNumber: state.picks.length + 1 }] });
      repo.updateDraftSettings(tournament.id, { pendingSlot: null, round: nextRound });
    });
    setFlash(c, 'ok', `${checked.value.name} se asignó a ${teamName(slot)}.`);
    // Stay in the full-screen wheel: the next spin is one click away.
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  app.post('/previa/ruleta/invalidar', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    if (str(body, 'confirmar').toUpperCase() !== 'INVALIDAR') {
      setFlash(c, 'error', 'Escribe INVALIDAR para invalidar el giro.');
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    repo.updateDraftSettings(tournament.id, { pendingSlot: null });
    setFlash(c, 'warn', 'Giro invalidado: la ruleta vuelve a girar.');
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  app.post('/previa/ruleta/deshacer', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (state.settings.status !== 'open') {
      setFlash(c, 'error', 'La previa está confirmada: reábrela para corregir una elección.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    if (state.settings.pendingSlot !== null) {
      setFlash(c, 'warn', 'Hay un giro pendiente: asígnalo o invalídalo antes de deshacer.');
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    const removed = repo.undoLastDraftPick(tournament.id);
    if (!removed) {
      setFlash(c, 'error', 'No hay elecciones que deshacer.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    // In round mode, undoing the only pick of the current round steps the round back.
    const remaining = repo.countDraftPicksInRound(tournament.id, state.settings.round);
    const round = state.settings.wheelMode === 'round' && remaining === 0 && state.settings.round > 1
      ? state.settings.round - 1
      : state.settings.round;
    repo.updateDraftSettings(tournament.id, { round });
    setFlash(c, 'ok', 'Última elección deshecha: el jugador vuelve a la lista de libres.');
    return c.redirect(back(tournament.id, '/ruleta'), 303);
  });

  app.post('/previa/reabrir', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (state.settings.status !== 'confirmed') {
      setFlash(c, 'error', 'La previa todavía está abierta.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    const played = ['group', 'semifinal', 'final'].some((phase) =>
      repo.listMatches(tournament.id, phase as 'group' | 'semifinal' | 'final').some((match) => match.winnerId !== null),
    );
    if (played) {
      setFlash(c, 'error', 'Ya hay resultados cargados: no se puede reabrir sin borrarlos antes.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    repo.transaction(() => {
      repo.replaceGroupMatches(tournament.id, [], { clearPlayoffs: true });
      for (const team of repo.listTeams(tournament.id)) repo.deleteTeam(team.id);
      repo.updateDraftSettings(tournament.id, { status: 'open', confirmedAt: null });
    });
    setFlash(c, 'warn', 'Previa reabierta: se quitaron los equipos y el fixture. Puedes corregir las elecciones.');
    return c.redirect(back(tournament.id), 303);
  });

  app.post('/previa/confirmar', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const checked = canConfirmDraft(state);
    if (!checked.ok) {
      setFlash(c, 'error', checked.error);
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    repo.transaction(() => {
      for (const team of draftTeams(state)) {
        repo.createTeam(tournament.id, {
          code: String.fromCharCode(64 + team.slot),
          name: team.name,
          captain: team.players[0]?.name ?? '',
        });
      }
      repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: deps.now().toISOString() });
    });
    try {
      regenerateFixture(repo, tournament);
    } catch (error) {
      setFlash(c, 'warn', 'Equipos creados. El fixture no se pudo generar: ' + (error as Error).message);
      return c.redirect(`/admin/t/${tournament.id}/fixture`, 303);
    }
    setFlash(c, 'ok', 'Previa confirmada: equipos creados y fixture generado.');
    return c.redirect(`/admin/t/${tournament.id}/resultados`, 303);
  });

  return app;
}

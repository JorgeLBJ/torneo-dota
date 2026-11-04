import { Hono } from 'hono';
import type { DraftState } from '../../domain/draft.js';
import {
  DRAFT_CAP_DEFAULT,
  canConfirmDraft,
  canJoinDraft,
  canSpin,
  capCheck,
  checkCaptainSet,
  checkConfirmReview,
  checkDraftOpen,
  checkPick,
  checkSkip,
  directSlot,
  directTurn,
  draftFreePlayers,
  draftMissing,
  draftOverCap,
  draftRound,
  draftTeams,
  liveSkips,
  nextDraftSlot,
  parseDraftSettings,
  pendingAfterChange,
  teamName,
} from '../../domain/draft.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str, strList } from '../form.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { fail, ok, type Checked } from '../validate.js';
import { PreviaView, DraftBoardView, DraftConfirmView, DraftTurnDialog } from '../views/previa.js';
import { regenerateFixture } from '../../services/fixture.js';

const back = (tid: number, rest = '') => `/admin/t/${tid}/previa${rest}`;

function stateOf(deps: Deps, tournamentId: number): DraftState | undefined {
  return deps.repo.getDraftState(tournamentId);
}

function requireDraft(deps: Deps, tournamentId: number): Checked<DraftState> {
  const state = stateOf(deps, tournamentId);
  return state ? ok(state) : fail('La previa de este torneo no existe.');
}

/** The team card the in-place wheel shows for a turn (JSON answers of girar and saltar). */
function turnTeam(state: DraftState, slot: number) {
  const team = draftTeams(state).find((candidate) => candidate.slot === slot)!;
  const captain = state.participants.find((player) => player.id === team.captainId)?.name ?? null;
  return { slot, name: team.name, captain, mmr: team.mmr };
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
    const pool = repo.listPoolPlayers();
    const inPrevia = new Set(state.participants.map((p) => p.id));
    return renderPage(
      c,
      deps,
      { title: 'Previa', active: 'previa', tournament },
      <PreviaView
        tournament={tournament}
        state={state}
        available={pool
          .filter((player) => player.mmr !== null && !inPrevia.has(player.id))
          .map((player) => ({
            id: player.id,
            name: player.name,
            mmr: player.mmr!,
            region: player.region,
            roles: player.roles,
            dotaNick: player.dotaNick,
            accountId: player.accountId,
            status: player.status,
          }))}
        // Shown disabled in the add dialog, so the organizer sees who is missing an MMR instead of wondering.
        withoutMmr={pool
          .filter((player) => player.mmr === null && !inPrevia.has(player.id))
          .map((player) => ({ id: player.id, name: player.name, region: player.region, dotaNick: player.dotaNick, accountId: player.accountId, status: player.status }))}
        // The draft state carries no pool status; the participants list filters by it (S12), so it is read here.
        participantStatus={Object.fromEntries(pool.filter((player) => inPrevia.has(player.id)).map((player) => [player.id, player.status]))}
        medalCuts={repo.listMedalCuts()}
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
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    // `?json=1` is the autosave of the config screen (S11): same rules, but the answer is JSON and no flash.
    const json = c.req.query('json') === '1';
    const refuse = (error: string) => {
      if (json) return c.json({ ok: false, error }, 400);
      setFlash(c, 'error', error);
      return c.redirect(back(tournament.id), 303);
    };
    const open = checkDraftOpen(state);
    if (!open.ok) return refuse(open.error);
    const settings = parseDraftSettings({ teams: str(body, 'teams'), mmrCap: str(body, 'mmrCap') });
    if (!settings.ok) return refuse(settings.error);
    if (settings.value.teams < Math.max(...draftTeams(state).filter((t) => t.players.length > 0).map((t) => t.slot), 0)) {
      return refuse('No puedes reducir los equipos por debajo de uno que ya tiene jugadores.');
    }
    // Captains come as `captain:<slot>`; the form is validated as a whole so a swap A<->B is legal.
    const entries = Array.from({ length: settings.value.teams }, (_, index) => {
      const raw = str(body, `captain:${index + 1}`);
      return { slot: index + 1, playerId: raw === '' ? null : Number(raw) };
    });
    const captains = checkCaptainSet(state, entries);
    if (!captains.ok) return refuse(captains.error);
    const pendingSlot = pendingAfterChange(state, { teams: settings.value.teams, captains: captains.value });
    repo.transaction(() => {
      repo.updateDraftSettings(tournament.id, { ...settings.value, pendingSlot });
      // Clear, then insert: the save replaces the captains, so no intermediate state can collide on the
      // one-team-per-captain index while two captains swap.
      for (const captain of state.captains) repo.setDraftCaptain(tournament.id, captain.slot, null);
      for (const captain of captains.value) repo.setDraftCaptain(tournament.id, captain.slot, captain.playerId);
    });
    if (json) return c.json({ ok: true, savedAt: deps.now().toISOString() });
    setFlash(c, 'ok', 'Previa guardada.');
    return c.redirect(back(tournament.id), 303);
  });

  app.post('/previa/participantes', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const playerId = Number(str(body, 'playerId'));
    const player = repo.getPoolPlayer(playerId);
    const state = stateOf(deps, tournament.id);
    const open = state ? checkDraftOpen(state) : ok(true as const);
    if (!open.ok) {
      if (c.req.query('json') === '1') return c.json({ ok: false, error: open.error }, 400);
      setFlash(c, 'error', open.error);
      return c.redirect(back(tournament.id), 303);
    }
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

  // Bulk add (S12): the form repeats `playerId` once per player. Every id gets the same checks as the single add,
  // inside one transaction that skips the invalid ones instead of aborting; `?json=1` answers
  // { ok, added: [{ id, name }], failed: [{ id, name?, error }] }, the form gets a flash summary.
  app.post('/previa/participantes/lote', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const json = c.req.query('json') === '1';
    const refuse = (error: string) => {
      if (json) return c.json({ ok: false, error }, 400);
      setFlash(c, 'error', error);
      return c.redirect(back(tournament.id), 303);
    };
    // Repeated ids are one request for one player: the duplicate would only report «ya es participante».
    const requested = [...new Set(strList(body, 'playerId').map((raw) => raw.trim()).filter((raw) => raw !== ''))];
    if (requested.length === 0) return refuse('Elige al menos un jugador para añadir.');
    type Failed = { id: number | null; name?: string; error: string };
    const outcome = repo.transaction(() => {
      const state = stateOf(deps, tournament.id);
      if (!state) return null;
      const open = checkDraftOpen(state);
      if (!open.ok) return open;
      const inPrevia = new Set(state.participants.map((p) => p.id));
      const added: { id: number; name: string }[] = [];
      const failed: Failed[] = [];
      for (const raw of requested) {
        const id = /^\d{1,9}$/.test(raw) ? Number(raw) : null;
        const player = id === null ? undefined : repo.getPoolPlayer(id);
        if (!player) {
          failed.push({ id, error: 'Ese jugador no existe en la bolsa.' });
          continue;
        }
        if (inPrevia.has(player.id)) {
          failed.push({ id: player.id, name: player.name, error: `${player.name} ya es participante.` });
          continue;
        }
        const checked = canJoinDraft(player);
        if (!checked.ok) {
          failed.push({ id: player.id, name: player.name, error: checked.error });
          continue;
        }
        repo.addDraftParticipant(tournament.id, player.id);
        inPrevia.add(player.id);
        added.push({ id: player.id, name: player.name });
      }
      return ok({ added, failed });
    });
    if (outcome === null) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (!outcome.ok) return refuse(outcome.error);
    const { added, failed } = outcome.value;
    if (json) return c.json({ ok: true, added, failed });
    const parts: string[] = [];
    if (added.length > 0) {
      parts.push(added.length === 1 ? 'Se añadió 1 jugador a la previa.' : `Se añadieron ${added.length} jugadores a la previa.`);
    }
    if (failed.length > 0) {
      const list = failed.map((item) => `${item.name ?? `#${item.id ?? '?'}`} (${item.error})`).join(' · ');
      parts.push(`No se pudo añadir ${failed.length}: ${list}`);
    }
    setFlash(c, failed.length === 0 ? 'ok' : added.length === 0 ? 'error' : 'warn', parts.join(' '));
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
    const open = checkDraftOpen(state);
    if (!open.ok) {
      setFlash(c, 'error', open.error);
      return c.redirect(back(tournament.id), 303);
    }
    const captainOf = state.captains.find((captain) => captain.playerId === playerId);
    const picked = state.picks.find((pick) => pick.playerId === playerId);
    if ((captainOf || picked) && str(body, 'confirmar') !== '1') {
      const where = captainOf ? `capitán de ${teamName(captainOf.slot)}` : `jugador de ${teamName(picked!.slot)}`;
      setFlash(c, 'warn', `${player.name} es ${where}. Si lo quitas, ese equipo queda incompleto: confirma desde la lista.`);
      return c.redirect(`${back(tournament.id)}?quitar=${player.id}`, 303);
    }
    // Removing the pending team's captain leaves nobody to make that pick: the turn is dropped. A removed pick
    // can also step the draft back a round, so moves of later rounds are forgotten and the turn recomputed.
    const removedState: DraftState = {
      ...state,
      captains: state.captains.filter((captain) => captain.playerId !== player.id),
      picks: state.picks.filter((pick) => pick.playerId !== player.id),
    };
    const skips = liveSkips(removedState);
    const pendingSlot = pendingAfterChange(state, {
      teams: state.settings.teams,
      captains: removedState.captains,
      picks: removedState.picks,
      skips,
    });
    repo.transaction(() => {
      repo.removeDraftParticipant(tournament.id, player.id);
      repo.deleteDraftSkipsAfter(tournament.id, draftRound(removedState).number);
      if (pendingSlot !== state.settings.pendingSlot) repo.updateDraftSettings(tournament.id, { pendingSlot });
    });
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
          medalCuts={repo.listMedalCuts()}
          />
        {turnOpen ? (
          <DraftTurnDialog
            state={state}
            teams={draftTeams(state)}
            free={draftFreePlayers(state)}
            tournament={tournament}
            animate={animate}
            medalCuts={repo.listMedalCuts()}
          />
        ) : null}
      </>,
    );
  });

  app.post('/previa/ruleta/girar', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    // The JSON caller (the in-place spin) falls back to a normal submit on any error, so it gets no flash:
    // the fallback request sets it.
    const refuse = (kind: 'error' | 'warn', message: string, to: string) => {
      if (c.req.query('json') === '1') return c.json({ ok: false, error: message }, 400);
      setFlash(c, kind, message);
      return c.redirect(to, 303);
    };
    const spinnable = canSpin(state);
    if (!spinnable.ok) {
      return refuse('error', spinnable.error, state.settings.status === 'open' ? back(tournament.id) : back(tournament.id, '/ruleta'));
    }
    if (state.settings.pendingSlot !== null) {
      return refuse(
        'warn',
        `${teamName(state.settings.pendingSlot)} todavía no eligió. Asigna o invalida el giro.`,
        `${back(tournament.id, '/ruleta')}?turno=1`,
      );
    }
    // No randomness for a direct turn (S5): the head of a reverse round's queue, or the last team of a wheel
    // round. Otherwise the wheel draws among the teams that have not picked in this round.
    const direct = directSlot(state);
    const slot = direct ?? nextDraftSlot(state);
    if (slot === null) {
      return refuse('error', 'Todos los equipos están completos: confirma la previa.', back(tournament.id, '/ruleta'));
    }
    repo.updateDraftSettings(tournament.id, { pendingSlot: slot });
    if (c.req.query('json') === '1') {
      return c.json({ slot, team: turnTeam(state, slot), direct: direct !== null, kind: draftRound(state).kind });
    }
    // A direct turn has no spin to animate: the full screen opens straight on the assignment.
    return c.redirect(direct !== null ? `${back(tournament.id, '/ruleta')}?pantalla=1` : `${back(tournament.id, '/ruleta')}?turno=1&giro=1`, 303);
  });

  app.post('/previa/ruleta/asignar', async (c) => {
    const tournament = c.get('tournament');
    // Body first: the state is read, checked and written in one transaction after the only await, so two
    // overlapping submits for the same turn cannot both pass the checks (better-sqlite3 runs it synchronously).
    const body = await readBody(c);
    const playerId = Number(str(body, 'playerId'));
    type Outcome =
      | { kind: 'missing' }
      | { kind: 'refused'; flash: 'error' | 'warn'; message: string; to: string }
      | { kind: 'assigned'; slot: number; name: string };
    const outcome = repo.transaction((): Outcome => {
      const state = stateOf(deps, tournament.id);
      if (!state) return { kind: 'missing' };
      const open = checkDraftOpen(state);
      if (!open.ok) return { kind: 'refused', flash: 'error', message: open.error, to: back(tournament.id, '/ruleta') };
      const slot = state.settings.pendingSlot;
      if (slot === null) return { kind: 'refused', flash: 'error', message: 'Primero gira la ruleta.', to: back(tournament.id, '/ruleta') };
      const checked = checkPick(state, slot, playerId);
      if (!checked.ok) return { kind: 'refused', flash: 'error', message: checked.error, to: `${back(tournament.id, '/ruleta')}?turno=1` };
      const cap = capCheck(state, slot, checked.value);
      if (cap.over && str(body, 'confirmarSobreTope') !== '1') {
        return {
          kind: 'refused',
          flash: 'warn',
          message: `${teamName(slot)} pasaría el tope por ${(cap.excess).toLocaleString('es-PE')}. Confirma la elección para continuar.`,
          to: `${back(tournament.id, '/ruleta')}?turno=1`,
        };
      }
      // The next turn without spinning (S5): the queue head of a reverse round, the last team of a wheel round.
      const after: DraftState = { ...state, picks: [...state.picks, { slot, playerId, pickNumber: Number.MAX_SAFE_INTEGER }] };
      repo.addDraftPick(tournament.id, slot, playerId);
      repo.updateDraftSettings(tournament.id, { pendingSlot: directTurn(after) });
      return { kind: 'assigned', slot, name: checked.value.name };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      setFlash(c, outcome.flash, outcome.message);
      return c.redirect(outcome.to, 303);
    }
    setFlash(c, 'ok', `${outcome.name} se asignó a ${teamName(outcome.slot)}.`);
    // Stay in the full-screen wheel: the next spin is one click away.
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  app.post('/previa/ruleta/invalidar', async (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const open = checkDraftOpen(state);
    if (!open.ok) {
      setFlash(c, 'error', open.error);
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    if (state.settings.pendingSlot === null) {
      setFlash(c, 'error', 'No hay un giro pendiente.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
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
    const open = checkDraftOpen(state);
    if (!open.ok) {
      setFlash(c, 'error', open.error);
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    // A spin result must be assigned or invalidated first; a direct turn (S5) is no spin, so undo is free.
    const pending = state.settings.pendingSlot;
    if (pending !== null && pending !== directSlot(state)) {
      setFlash(c, 'warn', 'Hay un giro pendiente: asígnalo o invalídalo antes de deshacer.');
      return c.redirect(`${back(tournament.id, '/ruleta')}?turno=1`, 303);
    }
    const removed = repo.transaction(() => {
      const last = repo.undoLastDraftPick(tournament.id);
      if (!last) return null;
      // Undo can step back into the previous round: the moves of any later round no longer apply.
      const undone: DraftState = { ...state, picks: state.picks.filter((pick) => pick.pickNumber !== last.pickNumber) };
      const after: DraftState = { ...undone, skips: liveSkips(undone) };
      repo.deleteDraftSkipsAfter(tournament.id, draftRound(undone).number);
      repo.updateDraftSettings(tournament.id, { pendingSlot: directTurn(after) });
      return last;
    });
    if (!removed) {
      setFlash(c, 'error', 'No hay elecciones que deshacer.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    setFlash(c, 'ok', 'Última elección deshecha: el jugador vuelve a la lista de libres.');
    return c.redirect(back(tournament.id, pending !== null ? '/ruleta?pantalla=1' : '/ruleta'), 303);
  });

  // SALTAR (S5): the contingency of a reverse round sends the current team to the end of that round's queue;
  // it keeps its pick. `?json=1` answers { ok, slot, team, direct: true, kind: 'reverse', moved } or
  // { ok: false, error } with 400.
  app.post('/previa/ruleta/saltar', async (c) => {
    const tournament = c.get('tournament');
    // Body first, then read-check-write in one transaction: a double submit cannot move two teams.
    const body = await readBody(c);
    const json = c.req.query('json') === '1';
    type Outcome = { kind: 'missing' } | { kind: 'refused'; message: string } | { kind: 'moved'; moved: number; slot: number | null; state: DraftState };
    const outcome = repo.transaction((): Outcome => {
      const state = stateOf(deps, tournament.id);
      if (!state) return { kind: 'missing' };
      const checked = checkSkip(state, str(body, 'confirmar'));
      if (!checked.ok) return { kind: 'refused', message: checked.error };
      repo.addDraftSkip(tournament.id, checked.value.round, checked.value.slot);
      const after: DraftState = { ...state, skips: [...state.skips, checked.value] };
      const slot = directTurn(after);
      repo.updateDraftSettings(tournament.id, { pendingSlot: slot });
      return { kind: 'moved', moved: checked.value.slot, slot, state: after };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      if (json) return c.json({ ok: false, error: outcome.message }, 400);
      setFlash(c, 'error', outcome.message);
      return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
    }
    if (json) {
      const { slot, state, moved } = outcome;
      return c.json({ ok: true, slot, team: slot === null ? null : turnTeam(state, slot), direct: true, kind: 'reverse', moved });
    }
    setFlash(c, 'warn', `${teamName(outcome.moved)} pasó al final de la ronda.`);
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  app.post('/previa/reabrir', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (state.settings.status !== 'confirmed') {
      setFlash(c, 'error', 'La previa todavía está abierta.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    // Any stored game counts, not only a decided series: reopening deletes the matches and their games cascade.
    const played =
      repo.listTournamentGames(tournament.id).length > 0 ||
      ['group', 'semifinal', 'final'].some((phase) =>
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

  // Review before confirming (S7, S11): every team, its total against the cap and the over-cap acknowledgement.
  app.get('/previa/confirmar', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (state.settings.status !== 'open') return c.redirect(back(tournament.id, '/ruleta'), 303);
    return renderPage(
      c,
      deps,
      { title: 'Confirmar equipos', active: 'previa', tournament },
      <DraftConfirmView
        tournament={tournament}
        state={state}
        teams={draftTeams(state)}
        missing={draftMissing(state)}
        overCap={draftOverCap(state)}
        medalCuts={repo.listMedalCuts()}
          />,
    );
  });

  app.post('/previa/confirmar', async (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const body = await readBody(c);
    const complete = canConfirmDraft(state);
    if (!complete.ok) {
      setFlash(c, 'error', complete.error);
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    const checked = checkConfirmReview(state, str(body, 'revisado') === '1');
    if (!checked.ok) {
      setFlash(c, 'error', checked.error);
      return c.redirect(back(tournament.id, '/confirmar'), 303);
    }
    // Re-read inside the transaction: a double-submitted confirm already created the teams, and the
    // second request must get a flash instead of a 500 on the unique team code.
    const created = repo.transaction(() => {
      const fresh = stateOf(deps, tournament.id);
      if (!fresh || !checkDraftOpen(fresh).ok) return false;
      for (const team of draftTeams(fresh)) {
        repo.createTeam(tournament.id, {
          code: String.fromCharCode(64 + team.slot),
          name: team.name,
          captain: team.players[0]?.name ?? '',
        });
      }
      repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: deps.now().toISOString() });
      return true;
    });
    if (!created) {
      setFlash(c, 'error', 'La previa ya está confirmada.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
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

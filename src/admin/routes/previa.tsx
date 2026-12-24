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
  checkInvalidateRound,
  checkPick,
  checkRoundKind,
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
  roundPicks,
  staleRoundKinds,
  TEAM_UNKNOWN,
  teamLabel,
} from '../../domain/draft.js';
import {
  checkSeedingConfirm,
  checkSeedingStage,
  clearSeed,
  drawSeed,
  letterFateText,
  nextFreeLetter,
  placeSeed,
  seedingComplete,
  type Seed,
  type SeedingState,
} from '../../domain/seeding.js';
import type { Tournament } from '../../db/repository.js';
import { assignPositions } from '../../services/double-elimination.js';
import type { AdminEnv, Deps } from '../context.js';
import { readBody, str, strList } from '../form.js';
import { setFlash } from '../flash.js';
import { renderPage } from '../render.js';
import { fail, ok, type Checked } from '../validate.js';
import { PreviaView, DraftBoardView, DraftConfirmView, DraftTurnDialog } from '../views/previa.js';
import { SeedingView } from '../views/seeding.js';

/** A refusal found after the seeding writes began: thrown so the transaction rolls back. */
class SeedingRefused extends Error {}

const back = (tid: number, rest = '') => `/admin/t/${tid}/previa${rest}`;

function stateOf(deps: Deps, tournamentId: number): DraftState | undefined {
  return deps.repo.getDraftState(tournamentId);
}

function requireDraft(deps: Deps, tournamentId: number): Checked<DraftState> {
  const state = stateOf(deps, tournamentId);
  return state ? ok(state) : fail('La previa de este torneo no existe.');
}

/**
 * The team card the in-place wheel shows for a turn (JSON answers of girar, saltar and modo). `name` is what the
 * previa calls the team: its captain, or «Team ?» (L42: the letters are reserved for the playoff).
 */
function turnTeam(state: DraftState, slot: number) {
  const team = draftTeams(state).find((candidate) => candidate.slot === slot)!;
  return { slot, name: team.label, captain: team.captain, mmr: team.mmr, average: team.average };
}

/** «P4, P5 y P6» for the flash messages. */
const listNames = (names: string[]) => names.join(', ').replace(/, ([^,]+)$/, ' y $1');

/**
 * Drops the stored kinds of rounds left without picks (undo, removal, invalidated round) and returns the state
 * without them. The SALTAR moves of those rounds go too: they only ordered a round that now starts over.
 */
function dropStaleKinds(deps: Deps, tournamentId: number, state: DraftState): DraftState {
  const stale = staleRoundKinds(state);
  if (stale.length === 0) return state;
  for (const round of stale) deps.repo.deleteDraftRoundKind(tournamentId, round);
  // Rounds without picks are the current one and the ones after it, so «from the first stale round on» is exact.
  const from = Math.min(...stale);
  deps.repo.deleteDraftSkipsAfter(tournamentId, from - 1);
  return {
    ...state,
    roundKinds: state.roundKinds.filter((entry) => !stale.includes(entry.round)),
    skips: state.skips.filter((skip) => skip.round < from),
  };
}

export function previaRoutes(deps: Deps) {
  const app = new Hono<AdminEnv>();
  const { repo } = deps;

  // The public Previa tab follows the draft live: after every previa change (any POST that did not fail),
  // tell the public site so its open pages refresh. A refused POST answers a redirect too, which only
  // re-renders the same data.
  app.use('*', async (c, next) => {
    await next();
    if (c.req.method === 'POST' && c.res.status < 400) deps.events.tournamentChanged(c.get('tournament').id);
  });

  app.get('/previa', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    const quitar = Number(c.req.query('quitar') ?? 0);
    const removing = quitar ? state.participants.find((player) => player.id === quitar) : undefined;
    const removingCaptain = removing ? state.captains.find((captain) => captain.playerId === removing.id) : undefined;
    const removingPick = removing ? state.picks.find((pick) => pick.playerId === removing.id) : undefined;
    const removingWhere = removingCaptain
      ? 'capitán de su equipo'
      : removingPick
        ? `jugador del equipo de ${teamLabel(state, removingPick.slot)}`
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
      const where = captainOf ? 'capitán de su equipo' : `jugador del equipo de ${teamLabel(state, picked!.slot)}`;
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
    repo.transaction(() => {
      repo.removeDraftParticipant(tournament.id, player.id);
      repo.deleteDraftSkipsAfter(tournament.id, draftRound(removedState).number);
      // A removed pick can empty a round: its chosen kind goes too, so that round is asked again (L42).
      const kept = picked ? dropStaleKinds(deps, tournament.id, removedState) : removedState;
      const pendingSlot = pendingAfterChange(state, {
        teams: state.settings.teams,
        captains: removedState.captains,
        picks: removedState.picks,
        skips,
        roundKinds: kept.roundKinds,
      });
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
    // `nuevo` replays the pick moment (T28) only for the pick just made: a stale, undone or foreign number is
    // ignored, so a shared or reloaded URL never celebrates an old pick.
    const latest = state.picks.reduce<number | null>((max, pick) => (max === null || pick.pickNumber > max ? pick.pickNumber : max), null);
    const fresh = turnOpen && latest !== null && c.req.query('nuevo') === String(latest) ? latest : null;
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
            fresh={fresh}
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
        `${teamLabel(state, state.settings.pendingSlot)} todavía no eligió. Asigna o invalida el giro.`,
        `${back(tournament.id, '/ruleta')}?turno=1`,
      );
    }
    // From round 2 on nobody has a turn until the organizer chooses how the round is played (L42).
    const current = draftRound(state);
    if (current.kind === null && current.remaining.length > 0) {
      return refuse('error', `Elige el modo de la ronda ${current.number}: ruleta o inversa.`, `${back(tournament.id, '/ruleta')}?pantalla=1`);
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
      | { kind: 'assigned'; slot: number; name: string; team: string; pickNumber: number | null };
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
          message: `${teamLabel(state, slot)} pasaría el tope por ${(cap.excess).toLocaleString('es-PE')}. Confirma la elección para continuar.`,
          to: `${back(tournament.id, '/ruleta')}?turno=1`,
        };
      }
      // The next turn without spinning (S5): the queue head of a reverse round, the last team of a wheel round.
      const after: DraftState = { ...state, picks: [...state.picks, { slot, playerId, pickNumber: Number.MAX_SAFE_INTEGER }] };
      repo.addDraftPick(tournament.id, slot, playerId);
      repo.updateDraftSettings(tournament.id, { pendingSlot: directTurn(after) });
      // The stored number (the repository assigns it) lets the next screen mark this exact pick (T28).
      const stored = stateOf(deps, tournament.id)?.picks.find((pick) => pick.playerId === playerId && pick.slot === slot);
      return { kind: 'assigned', slot, name: checked.value.name, team: teamLabel(state, slot), pickNumber: stored?.pickNumber ?? null };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      setFlash(c, outcome.flash, outcome.message);
      return c.redirect(outcome.to, 303);
    }
    setFlash(c, 'ok', `${outcome.team} eligió a ${outcome.name}.`);
    // Stay in the full-screen wheel: the next spin is one click away. `nuevo` plays the pick moment once (T28).
    const marked = outcome.pickNumber !== null ? `&nuevo=${outcome.pickNumber}` : '';
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1${marked}`, 303);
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
      // Undo can step back into the previous round: the moves of any later round no longer apply, and a round
      // left without picks forgets its chosen kind (round 1 is never stored), so it is asked again.
      const undone = dropStaleKinds(deps, tournament.id, { ...state, picks: state.picks.filter((pick) => pick.pickNumber !== last.pickNumber) });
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
    setFlash(c, 'warn', `${teamLabel(outcome.state, outcome.moved)} pasó al final de la ronda.`);
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  // L42: before any pick of round 2, 3… the organizer chooses «ruleta» or «inversa» for it, and can change it while
  // the round has no picks. `?json=1` answers { ok, round, kind, pending, team } or 400 { ok: false, error }.
  app.post('/previa/ruleta/modo', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const json = c.req.query('json') === '1';
    type Outcome =
      | { kind: 'missing' }
      | { kind: 'refused'; message: string }
      | { kind: 'chosen'; round: number; chosen: 'wheel' | 'reverse'; slot: number | null; state: DraftState };
    // Read-check-write in one transaction after the only await, like the other turn mutations.
    const outcome = repo.transaction((): Outcome => {
      const state = stateOf(deps, tournament.id);
      if (!state) return { kind: 'missing' };
      const checked = checkRoundKind(state, str(body, 'modo'));
      if (!checked.ok) return { kind: 'refused', message: checked.error };
      const { round, kind } = checked.value;
      repo.setDraftRoundKind(tournament.id, round, kind);
      // The round has no picks, so a SALTAR move made under the previous choice only reordered nothing yet:
      // a new choice starts the round clean.
      repo.deleteDraftSkipsAfter(tournament.id, round - 1);
      const after: DraftState = {
        ...state,
        roundKinds: [...state.roundKinds.filter((entry) => entry.round !== round), { round, kind }],
        skips: state.skips.filter((skip) => skip.round < round),
      };
      // Inversa: the queue head picks at once. Ruleta: no turn until the spin (unless one team alone is left).
      // A spin result of this round is dropped too: the round has no picks, so nothing else changes.
      const slot = directTurn(after);
      repo.updateDraftSettings(tournament.id, { pendingSlot: slot });
      return { kind: 'chosen', round, chosen: kind, slot, state: after };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      if (json) return c.json({ ok: false, error: outcome.message }, 400);
      setFlash(c, 'error', outcome.message);
      return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
    }
    const { round, chosen, slot, state } = outcome;
    if (json) return c.json({ ok: true, round, kind: chosen, pending: slot, team: slot === null ? null : turnTeam(state, slot) });
    const who = slot === null ? '' : ` Ahora elige ${teamLabel(state, slot)}.`;
    setFlash(c, 'ok', `Ronda ${round} ${chosen === 'wheel' ? 'con ruleta' : 'inversa'}.${who}`);
    return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
  });

  // L42: invalidating a whole round, only the most recent one with picks. Its picks go back to the free list and
  // its SALTAR moves and chosen kind are forgotten, all in one transaction. `?json=1` answers
  // { ok, round, freed: [names] } or 400 { ok: false, error }.
  app.post('/previa/ruleta/invalidar-ronda', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const json = c.req.query('json') === '1';
    type Outcome = { kind: 'missing' } | { kind: 'refused'; message: string } | { kind: 'done'; round: number; freed: string[] };
    const outcome = repo.transaction((): Outcome => {
      const state = stateOf(deps, tournament.id);
      if (!state) return { kind: 'missing' };
      const checked = checkInvalidateRound(state, str(body, 'confirmar'));
      if (!checked.ok) return { kind: 'refused', message: checked.error };
      const { round, pickNumbers } = checked.value;
      const freed = roundPicks(state, round).map((entry) => entry.player.name);
      repo.deleteDraftPicks(tournament.id, pickNumbers);
      repo.deleteDraftSkipsAfter(tournament.id, round - 1);
      const cleared = dropStaleKinds(deps, tournament.id, {
        ...state,
        picks: state.picks.filter((pick) => !pickNumbers.includes(pick.pickNumber)),
        skips: state.skips.filter((skip) => skip.round < round),
      });
      // Any pending turn belonged to the invalidated round or the one after it: it is cleared (a direct turn
      // only survives in the degenerate case of a single team with room).
      repo.updateDraftSettings(tournament.id, { pendingSlot: directTurn(cleared) });
      return { kind: 'done', round, freed };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      if (json) return c.json({ ok: false, error: outcome.message }, 400);
      setFlash(c, 'error', outcome.message);
      return c.redirect(`${back(tournament.id, '/ruleta')}?pantalla=1`, 303);
    }
    if (json) return c.json({ ok: true, round: outcome.round, freed: outcome.freed });
    const { round, freed } = outcome;
    setFlash(
      c,
      'warn',
      `Ronda ${round} invalidada: ${listNames(freed)} ${freed.length === 1 ? 'vuelve' : 'vuelven'} a la lista de libres.`,
    );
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
    // Once seeded the teams carry their letters and the bracket exists (S13): the previa is history from there.
    if (tournament.format === 'double_elimination') {
      setFlash(c, 'error', 'La siembra ya está confirmada: la previa ya no se puede reabrir.');
      return c.redirect(`/admin/t/${tournament.id}/playoffs`, 303);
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
      // Matches go first (a legacy draft tournament may have a league fixture); the seeds point at draft slots, so
      // they would describe teams that no longer exist.
      repo.replaceGroupMatches(tournament.id, [], { clearPlayoffs: true });
      repo.clearDraftSeeds(tournament.id);
      for (const team of repo.listTeams(tournament.id)) repo.deleteTeam(team.id);
      repo.updateDraftSettings(tournament.id, { status: 'open', confirmedAt: null });
    });
    setFlash(c, 'warn', 'Previa reabierta: se quitaron los equipos y la siembra. Puedes corregir las elecciones.');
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
      // S13: the letters belong to the playoff seeding, so the teams start as «Team ?». The code must be unique and
      // tie the team to its draft slot until the seeding renames it: the slot number does both, and a digit never
      // collides with the letter codes A…P given when the seeding is confirmed.
      for (const team of draftTeams(fresh)) {
        repo.createTeam(tournament.id, { code: String(team.slot), name: TEAM_UNKNOWN, captain: team.captain ?? team.players[0]?.name ?? '' });
      }
      repo.updateDraftSettings(tournament.id, { status: 'confirmed', confirmedAt: deps.now().toISOString() });
      return true;
    });
    if (!created) {
      setFlash(c, 'error', 'La previa ya está confirmada.');
      return c.redirect(back(tournament.id, '/ruleta'), 303);
    }
    setFlash(c, 'ok', 'Previa confirmada: equipos creados. Ahora sortea las letras de la llave.');
    return c.redirect(back(tournament.id, '/siembra'), 303);
  });

  // ---------------------------------------------------------------------------------------------------------
  // Seeding of the playoff (S13, S14, design/siembra-playoff 01/03/04): every team of the confirmed previa gets one
  // letter A…(N-th) of the double elimination of its size, by wheel (drawn here, only animated in the browser) or
  // by hand.

  /** The seeding as stored: the draft slots of the confirmed previa and the letters given so far. */
  const seedingOf = (tournamentId: number, state: DraftState): SeedingState => ({
    slots: Array.from({ length: state.settings.teams }, (_, index) => index + 1),
    seeds: repo.listDraftSeeds(tournamentId),
  });

  /**
   * Seeding exists between the previa confirmation and the bracket. A legacy draft tournament that already plays
   * its league (confirmed before S13, with a fixture) has nothing to seed.
   */
  const seedingStage = (tournament: Tournament, state: DraftState): Checked<true> => {
    const stage = checkSeedingStage({ draftStatus: state.settings.status, format: tournament.format });
    if (!stage.ok) return stage;
    if (repo.listMatches(tournament.id, 'group').length > 0) return fail('Este torneo ya juega la liga: no tiene siembra.');
    return ok(true);
  };

  const seedBack = (tid: number) => back(tid, '/siembra');
  const captainOf = (state: DraftState, slot: number) => draftTeams(state).find((team) => team.slot === slot)?.captain ?? TEAM_UNKNOWN;
  const placedText = (state: DraftState, placed: Seed[]) => {
    const [first, auto] = placed;
    const text = `${captainOf(state, first!.slot)} → lugar ${first!.letter} · ${letterFateText(first!.letter, state.settings.teams)}.`;
    return auto ? `${text} Solo quedaba ${captainOf(state, auto.slot)}: entró solo en ${auto.letter}, sin girar.` : text;
  };

  app.get('/previa/siembra', (c) => {
    const tournament = c.get('tournament');
    const state = stateOf(deps, tournament.id);
    if (!state) return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (tournament.format === 'double_elimination') return c.redirect(`/admin/t/${tournament.id}/playoffs`, 303);
    const stage = seedingStage(tournament, state);
    if (!stage.ok) {
      setFlash(c, 'warn', stage.error);
      return c.redirect(back(tournament.id), 303);
    }
    // `?lugar=C` opens the stage of that letter (artboard 04) without JavaScript; the script opens it in place.
    const lugar = (c.req.query('lugar') ?? '').trim().toUpperCase();
    return renderPage(
      c,
      deps,
      { title: 'Siembra del playoff', active: 'previa', tournament },
      <SeedingView tournament={tournament} state={state} teams={draftTeams(state)} seeding={seedingOf(tournament.id, state)} open={lugar} />,
    );
  });

  /**
   * One placement (wheel or by hand), read-checked-written in one transaction after the only await, so two
   * overlapping requests for the same letter cannot both pass. `?json=1` answers what the in-place reveal needs:
   * { ok, letter, slot, captain, fate, auto: { letter, slot, captain } | null, complete, next }.
   */
  const placeRoute = (kind: 'girar' | 'asignar') =>
    app.post(`/previa/siembra/${kind}`, async (c) => {
      const tournament = c.get('tournament');
      const body = await readBody(c);
      const json = c.req.query('json') === '1';
      type Outcome =
        | { kind: 'missing' }
        | { kind: 'refused'; message: string }
        | { kind: 'placed'; placed: Seed[]; state: DraftState; after: SeedingState };
      const outcome = repo.transaction((): Outcome => {
        const state = stateOf(deps, tournament.id);
        const fresh = repo.getTournamentById(tournament.id);
        if (!state || !fresh) return { kind: 'missing' };
        const stage = seedingStage(fresh, state);
        if (!stage.ok) return { kind: 'refused', message: stage.error };
        const seeding = seedingOf(tournament.id, state);
        const checked =
          kind === 'girar' ? drawSeed(seeding, str(body, 'letra')) : placeSeed(seeding, str(body, 'letra'), Number(str(body, 'slot')));
        if (!checked.ok) return { kind: 'refused', message: checked.error };
        for (const seed of checked.value) repo.addDraftSeed(tournament.id, seed.letter, seed.slot);
        return { kind: 'placed', placed: checked.value, state, after: { ...seeding, seeds: [...seeding.seeds, ...checked.value] } };
      });
      if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
      if (outcome.kind === 'refused') {
        if (json) return c.json({ ok: false, error: outcome.message }, 400);
        setFlash(c, 'error', outcome.message);
        return c.redirect(seedBack(tournament.id), 303);
      }
      const { placed, state, after } = outcome;
      const [first, auto] = placed;
      if (json) {
        return c.json({
          ok: true,
          letter: first!.letter,
          slot: first!.slot,
          captain: captainOf(state, first!.slot),
          fate: letterFateText(first!.letter, state.settings.teams),
          auto: auto ? { letter: auto.letter, slot: auto.slot, captain: captainOf(state, auto.slot) } : null,
          complete: seedingComplete(after),
          next: nextFreeLetter(after),
        });
      }
      setFlash(c, 'ok', placedText(state, placed));
      return c.redirect(seedBack(tournament.id), 303);
    });
  placeRoute('girar');
  placeRoute('asignar');

  app.post('/previa/siembra/quitar', async (c) => {
    const tournament = c.get('tournament');
    const body = await readBody(c);
    const json = c.req.query('json') === '1';
    type Outcome = { kind: 'missing' } | { kind: 'refused'; message: string } | { kind: 'cleared'; seed: Seed; state: DraftState };
    const outcome = repo.transaction((): Outcome => {
      const state = stateOf(deps, tournament.id);
      const fresh = repo.getTournamentById(tournament.id);
      if (!state || !fresh) return { kind: 'missing' };
      const stage = seedingStage(fresh, state);
      if (!stage.ok) return { kind: 'refused', message: stage.error };
      const checked = clearSeed(seedingOf(tournament.id, state), str(body, 'letra'));
      if (!checked.ok) return { kind: 'refused', message: checked.error };
      repo.deleteDraftSeed(tournament.id, checked.value.letter);
      return { kind: 'cleared', seed: checked.value, state };
    });
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      if (json) return c.json({ ok: false, error: outcome.message }, 400);
      setFlash(c, 'error', outcome.message);
      return c.redirect(seedBack(tournament.id), 303);
    }
    const { seed, state } = outcome;
    const message = `${captainOf(state, seed.slot)} vuelve a «Sin lugar»; ${seed.letter} quedó libre.`;
    if (json) return c.json({ ok: true, letter: seed.letter, slot: seed.slot, message });
    setFlash(c, 'ok', message);
    return c.redirect(seedBack(tournament.id), 303);
  });

  // Confirming the seeding (rule 4): in one transaction the teams take their letter (code and «Team X»), the
  // tournament stores its bracket size and becomes a double elimination (so the existing Llaves screens and the
  // public playoffs work as they are) and the teams are placed in A…(N-th) with the service the Llaves form uses.
  app.post('/previa/siembra/confirmar', (c) => {
    const tournament = c.get('tournament');
    type Outcome = { kind: 'missing' } | { kind: 'refused'; message: string } | { kind: 'done' };
    let outcome: Outcome;
    try {
      outcome = repo.transaction((): Outcome => {
        const state = stateOf(deps, tournament.id);
        const fresh = repo.getTournamentById(tournament.id);
        if (!state || !fresh) return { kind: 'missing' };
        const stage = seedingStage(fresh, state);
        if (!stage.ok) return { kind: 'refused', message: stage.error };
        const checked = checkSeedingConfirm(seedingOf(tournament.id, state));
        if (!checked.ok) return { kind: 'refused', message: checked.error };
        const byCode = new Map(repo.listTeams(tournament.id).map((team) => [team.code, team]));
        const ids: number[] = [];
        for (const seed of checked.value) {
          const team = byCode.get(String(seed.slot));
          if (!team) return { kind: 'refused', message: 'Los equipos no coinciden con la previa: reábrela y vuelve a confirmarla.' };
          ids.push(team.id);
        }
        // Digit codes before, letters after: renaming one by one never collides on the unique team code.
        checked.value.forEach((seed, index) => repo.updateTeam(ids[index]!, { code: seed.letter, name: `Team ${seed.letter}` }));
        // The size first: it decides which series the bracket creates and what each one means (S14).
        repo.setBracketTeams(tournament.id, checked.value.length);
        const switched = repo.setTournamentFormat(tournament.id, 'double_elimination');
        const placed = assignPositions(repo, switched, ids);
        // Throwing rolls the whole transaction back: no half-renamed teams after a refusal.
        if (!placed.ok) throw new SeedingRefused(placed.error);
        return { kind: 'done' };
      });
    } catch (error) {
      if (!(error instanceof SeedingRefused)) throw error;
      outcome = { kind: 'refused', message: error.message };
    }
    if (outcome.kind === 'missing') return c.redirect(`/admin/t/${tournament.id}/config`, 303);
    if (outcome.kind === 'refused') {
      setFlash(c, 'error', outcome.message);
      // A second submit of an already confirmed seeding lands on the bracket, not on a seeding that is gone.
      const seeded = repo.getTournamentById(tournament.id)?.format === 'double_elimination';
      return c.redirect(seeded ? `/admin/t/${tournament.id}/playoffs` : seedBack(tournament.id), 303);
    }
    const last = repo.listDraftSeeds(tournament.id).map((seed) => seed.letter).sort().at(-1) ?? 'A';
    setFlash(c, 'ok', `Siembra confirmada: los equipos son Team A … Team ${last} y las llaves están generadas.`);
    return c.redirect(`/admin/t/${tournament.id}/playoffs`, 303);
  });

  return app;
}
